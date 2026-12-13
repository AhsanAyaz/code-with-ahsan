import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/firebaseAdmin";
import { requireAdminAccess, logAdminAction } from "@/lib/adminAccess/server";
import { sendEmail } from "@/lib/email";
import {
  CERTIFICATES_COLLECTION,
  buildCertificateEmail,
  certificateId,
  certificateUrls,
  eventDateLabel,
  type CertificateDoc,
} from "@/lib/certificates";
import { renderCertificatePng } from "@/lib/certificates/render";
import {
  REGISTRATIONS_COLLECTION,
  getEventDocOr404,
  parseJsonBody,
  validationErrorResponse,
} from "../../shared";

export const runtime = "nodejs";
export const maxDuration = 300;

type RouteContext = { params: Promise<{ eventId: string }> };

export interface CertificateRecipient {
  id: string;
  role: "participant" | "speaker";
  name: string;
  email: string | null;
  attended: boolean;
  issued: { name: string; issuedAt: string; emailedAt: string | null } | null;
}

/** GET: participants (registrations) + speakers, merged with any certificates already issued. */
export async function GET(request: NextRequest, { params }: RouteContext) {
  const access = await requireAdminAccess(request, "events.registrations.read");
  if (!access.ok) return access.response;

  const { eventId } = await params;
  const loaded = await getEventDocOr404(eventId);
  if (!loaded.ok) return loaded.response;
  const { event } = loaded;

  const [regSnap, certSnap] = await Promise.all([
    // Same query (and composite index) as the registrations route.
    db
      .collection(REGISTRATIONS_COLLECTION)
      .where("eventId", "==", eventId)
      .orderBy("registeredAt", "desc")
      .get(),
    db.collection(CERTIFICATES_COLLECTION).where("eventId", "==", eventId).get(),
  ]);

  const issued = new Map(certSnap.docs.map((d) => [d.id, d.data() as CertificateDoc]));
  const toIssued = (id: string) => {
    const c = issued.get(id);
    return c ? { name: c.name, issuedAt: c.issuedAt, emailedAt: c.emailedAt } : null;
  };

  const speakers: CertificateRecipient[] = (event.speakers ?? [])
    .filter((s) => s.name?.trim())
    .map((s) => {
      const email = s.email?.trim() || null;
      const id = certificateId(eventId, "speaker", email ?? s.name);
      return {
        id,
        role: "speaker",
        name: s.name.trim(),
        email,
        attended: true,
        issued: toIssued(id),
      };
    });

  const participants: CertificateRecipient[] = regSnap.docs.map((d) => {
    const r = d.data() as { name?: string; email?: string; attended?: boolean };
    const email = (r.email ?? "").trim().toLowerCase();
    const id = certificateId(eventId, "participant", email);
    return {
      id,
      role: "participant",
      name: (r.name ?? "").trim(),
      email,
      attended: r.attended === true,
      issued: toIssued(id),
    };
  });

  return NextResponse.json({ recipients: [...speakers, ...participants] });
}

const RoleSchema = z.enum(["participant", "speaker"]);
const NameSchema = z.string().trim().min(1).max(80);

const BodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), role: RoleSchema, name: NameSchema }),
  z.object({
    action: z.literal("issue"),
    sendEmail: z.boolean(),
    recipients: z
      .array(
        z.object({
          role: RoleSchema,
          name: NameSchema,
          email: z.string().trim().toLowerCase().email().nullable(),
        })
      )
      .min(1)
      .max(10),
  }),
]);

/**
 * POST { action: "preview" } returns the PNG for a sample name without saving anything.
 * POST { action: "issue" } saves certificates and, with sendEmail, emails each one
 * (public link + PNG attachment). The client sends recipients in small chunks.
 */
export async function POST(request: NextRequest, { params }: RouteContext) {
  const bodyResult = await parseJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;
  const parsed = BodySchema.safeParse(bodyResult.data);
  if (!parsed.success) return validationErrorResponse(parsed.error);
  const body = parsed.data;

  const access = await requireAdminAccess(
    request,
    body.action === "preview" ? "events.registrations.read" : "events.emails.send"
  );
  if (!access.ok) return access.response;

  const { eventId } = await params;
  const loaded = await getEventDocOr404(eventId);
  if (!loaded.ok) return loaded.response;
  const { event } = loaded;
  const dateLabel = eventDateLabel(event);

  if (body.action === "preview") {
    const id = certificateId(eventId, body.role, body.name);
    const png = await renderCertificatePng({
      id,
      role: body.role,
      name: body.name,
      eventTitle: event.title,
      eventDateLabel: dateLabel,
      verifyUrl: certificateUrls(id).page,
    });
    return new NextResponse(new Uint8Array(png), {
      headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
    });
  }

  const results: Array<{ id: string; email: string | null; ok: boolean; error?: string }> = [];
  for (const r of body.recipients) {
    const id = certificateId(eventId, r.role, r.email ?? r.name);
    const ref = db.collection(CERTIFICATES_COLLECTION).doc(id);
    try {
      const prev = (await ref.get()).data() as CertificateDoc | undefined;
      const cert: CertificateDoc = {
        id,
        eventId,
        eventSlug: event.slug,
        eventTitle: event.title,
        eventDateLabel: dateLabel,
        role: r.role,
        name: r.name,
        email: r.email,
        issuedAt: prev?.issuedAt ?? new Date().toISOString(),
        issuedBy: access.actor.uid,
        emailedAt: prev?.emailedAt ?? null,
      };
      await ref.set(cert);

      if (body.sendEmail) {
        if (!r.email) throw new Error("No email address");
        const png = await renderCertificatePng({
          ...cert,
          verifyUrl: certificateUrls(id).page,
        });
        const { subject, html } = buildCertificateEmail(cert);
        const filename = `${r.name.replace(/[^\w.-]+/g, "_")}_certificate.png`;
        const sent = await sendEmail(r.email, subject, html, undefined, [
          { filename, content: png.toString("base64") },
        ]);
        if (!sent) throw new Error("Email send failed");
        await ref.update({ emailedAt: new Date().toISOString() });
      }
      results.push({ id, email: r.email, ok: true });
    } catch (err) {
      results.push({
        id,
        email: r.email,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  await logAdminAction(
    access.actor,
    "events.emails.send",
    { type: "community_event", id: eventId, label: event.title },
    {
      certificates: true,
      sendEmail: body.sendEmail,
      ok: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
    }
  );

  return NextResponse.json({ results });
}
