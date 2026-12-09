import { randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { logAdminAction, requireAdminAccess } from "@/lib/adminAccess/server";
import { sendEventConfirmationEmail } from "@/lib/events/email";
import { db } from "@/lib/firebaseAdmin";
import {
  AdminImportRegistrationsSchema,
  escapeCsvCell,
  normalizeEmail,
  registrationDocId,
  RsvpStatusSchema,
  timestampToIso,
  type CommunityEventDoc,
  type EventFunnelStats,
  type EventRegistrationDoc,
  type RsvpStatus,
} from "@/types/communityEvents";
import {
  getEventDocOr404,
  parseJsonBody,
  REGISTRATIONS_COLLECTION,
  revalidateEventPaths,
  serializeAdminRegistration,
  toFirestoreTimestamp,
  validationErrorResponse,
  type AdminEventRegistration,
} from "../../shared";

type RouteContext = { params: Promise<{ eventId: string }> };

// Allow up to 60s for paced confirmation email delivery during batch imports on Vercel.
export const maxDuration = 60;

const CONFIRMATION_EMAIL_PACE_MS = 550;

class ImportRouteError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function generateToken(): string {
  return randomBytes(24).toString("base64url");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeFunnelStats(registrations: AdminEventRegistration[]): EventFunnelStats {
  const totalRegistered = registrations.length;
  let confirmed = 0;
  let declined = 0;
  let pendingRsvp = 0;
  let attended = 0;

  for (const reg of registrations) {
    if (reg.rsvpStatus === "confirmed") confirmed += 1;
    else if (reg.rsvpStatus === "declined") declined += 1;
    else pendingRsvp += 1;

    if (reg.attended) attended += 1;
  }

  const activeCount = Math.max(0, totalRegistered - declined);
  const showUpRatePercent = activeCount > 0 ? Math.round((attended / activeCount) * 1000) / 10 : 0;

  return {
    totalRegistered,
    confirmed,
    declined,
    pendingRsvp,
    attended,
    showUpRatePercent,
  };
}

function buildRegistrationsCsv(registrations: AdminEventRegistration[]): string {
  const headers = [
    "Name",
    "Email",
    "RSVP Status",
    "Attended",
    "First Joined At",
    "Last Joined At",
    "Join Clicks",
    "Speaker Question",
    "Registered At",
  ];

  const rows = registrations.map((reg) =>
    [
      escapeCsvCell(reg.name),
      escapeCsvCell(reg.email),
      escapeCsvCell(reg.rsvpStatus),
      escapeCsvCell(reg.attended ? "Yes" : "No"),
      escapeCsvCell(timestampToIso(reg.firstJoinedAt) ?? ""),
      escapeCsvCell(timestampToIso(reg.lastJoinedAt) ?? ""),
      escapeCsvCell(reg.joinClickCount ?? 0),
      escapeCsvCell(
        typeof reg.answers?.speakerQuestion === "string" ? reg.answers.speakerQuestion : ""
      ),
      escapeCsvCell(timestampToIso(reg.registeredAt) ?? ""),
    ].join(",")
  );

  return [headers.join(","), ...rows].join("\r\n");
}

/**
 * GET /api/admin/events/[eventId]/registrations?status=...&attended=...&q=...&format=csv
 * Returns filtered event registrations + full funnel stats as JSON, or a formula-safe CSV attachment.
 */
export async function GET(request: NextRequest, { params }: RouteContext) {
  const access = await requireAdminAccess(request, "events.registrations.read");
  if (!access.ok) return access.response;

  const { eventId } = await params;
  const loaded = await getEventDocOr404(eventId);
  if (!loaded.ok) return loaded.response;

  const searchParams = request.nextUrl.searchParams;
  const rawStatus = searchParams.get("status")?.trim();
  const rawAttended = searchParams.get("attended")?.trim();
  const rawQuery = searchParams.get("q")?.trim().toLowerCase() || "";
  const format = searchParams.get("format")?.trim().toLowerCase();

  let statusFilter: RsvpStatus | null = null;
  if (rawStatus && rawStatus !== "all") {
    const parsedStatus = RsvpStatusSchema.safeParse(rawStatus);
    if (!parsedStatus.success) {
      return NextResponse.json({ error: "Invalid status filter" }, { status: 400 });
    }
    statusFilter = parsedStatus.data;
  }

  let attendedFilter: boolean | null = null;
  if (rawAttended && rawAttended !== "all") {
    if (rawAttended === "true") attendedFilter = true;
    else if (rawAttended === "false") attendedFilter = false;
    else {
      return NextResponse.json({ error: "Invalid attended filter" }, { status: 400 });
    }
  }

  try {
    // Composite index: event_registrations (eventId ASC, registeredAt DESC)
    const snap = await db
      .collection(REGISTRATIONS_COLLECTION)
      .where("eventId", "==", eventId)
      .orderBy("registeredAt", "desc")
      .get();

    const allRegistrations = snap.docs.map((doc) =>
      serializeAdminRegistration(doc.id, (doc.data() ?? {}) as Record<string, unknown>)
    );

    const stats = computeFunnelStats(allRegistrations);

    const registrations = allRegistrations.filter((reg) => {
      if (statusFilter && reg.rsvpStatus !== statusFilter) return false;
      if (attendedFilter !== null && reg.attended !== attendedFilter) return false;
      if (rawQuery) {
        const question =
          typeof reg.answers?.speakerQuestion === "string"
            ? reg.answers.speakerQuestion.toLowerCase()
            : "";
        const matches =
          reg.name.toLowerCase().includes(rawQuery) ||
          reg.email.toLowerCase().includes(rawQuery) ||
          question.includes(rawQuery);
        if (!matches) return false;
      }
      return true;
    });

    if (format === "csv") {
      const safeSlug = (loaded.event.slug || eventId).replace(/[^a-zA-Z0-9_-]/g, "-");
      const csv = buildRegistrationsCsv(registrations);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeSlug}-registrations.csv"`,
          "Cache-Control": "private, no-store",
        },
      });
    }

    return NextResponse.json({ registrations, stats });
  } catch (error) {
    console.error("[admin/events/registrations] GET failed:", error);
    return NextResponse.json({ error: "Failed to fetch registrations" }, { status: 500 });
  }
}

/**
 * POST /api/admin/events/[eventId]/registrations
 * Manually adds or bulk-imports attendees into an event (idempotent by normalized email),
 * atomically increments `registrationCount`, and optionally sends confirmation emails
 * with personalized `.ics` calendar invites, 1-click RSVP links, and tracked Meet join links.
 */
export async function POST(request: NextRequest, { params }: RouteContext) {
  const access = await requireAdminAccess(request, "events.registrations.import");
  if (!access.ok) return access.response;

  const bodyResult = await parseJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = AdminImportRegistrationsSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  const { eventId } = await params;
  const loaded = await getEventDocOr404(eventId);
  if (!loaded.ok) return loaded.response;

  const { attendees, sendConfirmationEmail, bypassCapacity } = parsed.data;

  // Deduplicate within the incoming payload by normalized email (preserving first occurrence).
  const deduped: Array<{ name: string; email: string }> = [];
  const seenEmails = new Set<string>();
  let intraBatchDuplicates = 0;

  for (const row of attendees) {
    const email = normalizeEmail(row.email);
    if (seenEmails.has(email)) {
      intraBatchDuplicates += 1;
      continue;
    }
    seenEmails.add(email);
    deduped.push({ name: row.name.trim(), email });
  }

  try {
    const nowTs = toFirestoreTimestamp(new Date());

    const txResult = await db.runTransaction(async (tx) => {
      const eventSnap = await tx.get(loaded.ref);
      if (!eventSnap.exists) {
        throw new ImportRouteError(404, "Event not found");
      }

      const eventData = {
        ...(eventSnap.data() as Omit<CommunityEventDoc, "id">),
        id: eventSnap.id,
      } as CommunityEventDoc;

      if (eventData.status === "cancelled") {
        throw new ImportRouteError(400, "Cannot add attendees to a cancelled event");
      }

      const targets = deduped.map((entry) => {
        const regId = registrationDocId(eventData.id, entry.email);
        const regRef = db.collection(REGISTRATIONS_COLLECTION).doc(regId);
        return { ...entry, regId, regRef };
      });

      // Firestore requires all reads before any writes in a transaction.
      const existingSnaps = await Promise.all(targets.map((t) => tx.get(t.regRef)));

      const capacity = eventData.capacity ?? null;
      const currentRegistrationCount = eventData.registrationCount ?? 0;
      const declinedCount = eventData.declinedCount ?? 0;
      let activeSeats = Math.max(0, currentRegistrationCount - declinedCount);

      let added = 0;
      let existingDuplicates = 0;
      let capacityExceeded = 0;
      const emailQueue: Array<{
        regRef: FirebaseFirestore.DocumentReference;
        registrationDoc: EventRegistrationDoc;
      }> = [];

      for (let i = 0; i < targets.length; i += 1) {
        const target = targets[i];
        const snap = existingSnaps[i];

        if (snap.exists) {
          existingDuplicates += 1;
          // Self-heal interrupted imports: if the registrant exists, hasn't declined,
          // and never had confirmationAt stamped, queue them for confirmation email now.
          if (sendConfirmationEmail) {
            const existingRaw = (snap.data() ?? {}) as Omit<EventRegistrationDoc, "id"> & {
              id?: string;
            };
            const existingDoc: EventRegistrationDoc = {
              ...existingRaw,
              id: snap.id || existingRaw.id || target.regId,
            };
            if (existingDoc.rsvpStatus !== "declined" && !existingDoc.emailsSent?.confirmationAt) {
              emailQueue.push({ regRef: target.regRef, registrationDoc: existingDoc });
            }
          }
          continue;
        }

        if (!bypassCapacity && capacity !== null && activeSeats >= capacity) {
          capacityExceeded += 1;
          continue;
        }

        const registrationDoc: EventRegistrationDoc = {
          id: target.regId,
          eventId: eventData.id,
          eventSlug: eventData.slug,
          name: target.name,
          email: target.email,
          uid: null,
          answers: {},
          rsvpStatus: "registered",
          rsvpUpdatedAt: null,
          rsvpToken: generateToken(),
          joinToken: generateToken(),
          attended: false,
          firstJoinedAt: null,
          lastJoinedAt: null,
          joinClickCount: 0,
          emailsSent: {},
          registeredAt: nowTs,
          updatedAt: nowTs,
        };

        tx.set(target.regRef, registrationDoc as unknown as Record<string, unknown>);
        emailQueue.push({ regRef: target.regRef, registrationDoc });
        added += 1;
        activeSeats += 1;
      }

      const nextRegistrationCount = currentRegistrationCount + added;
      if (added > 0) {
        tx.update(loaded.ref, {
          registrationCount: nextRegistrationCount,
          updatedAt: nowTs,
        });
      }

      return {
        eventDoc: eventData,
        emailQueue,
        added,
        skippedDuplicates: intraBatchDuplicates + existingDuplicates,
        capacityExceeded,
        registrationCount: nextRegistrationCount,
      };
    });

    let emailsSent = 0;
    let emailsFailed = 0;
    const emailFailures: Array<{ email: string; reason: string }> = [];

    if (sendConfirmationEmail && txResult.emailQueue.length > 0) {
      const shouldPace =
        process.env.NODE_ENV !== "test" && process.env.DISABLE_EMAILS !== "true";

      for (let i = 0; i < txResult.emailQueue.length; i += 1) {
        if (shouldPace && i > 0) {
          await sleep(CONFIRMATION_EMAIL_PACE_MS);
        }

        const item = txResult.emailQueue[i];
        let sent = false;
        let failureReason = "Email provider rejected the message";

        try {
          sent = await sendEventConfirmationEmail(txResult.eventDoc, item.registrationDoc);
        } catch (emailErr) {
          failureReason = emailErr instanceof Error ? emailErr.message : String(emailErr);
          console.warn("[admin/events/registrations] Confirmation email failed:", {
            eventId,
            registrationId: item.registrationDoc.id,
            error: failureReason,
          });
        }

        if (sent) {
          emailsSent += 1;
          const sentAtTs = toFirestoreTimestamp(new Date());
          try {
            await item.regRef.update({
              "emailsSent.confirmationAt": sentAtTs,
              updatedAt: sentAtTs,
            });
          } catch (stampErr) {
            console.warn(
              "[admin/events/registrations] Failed to stamp emailsSent.confirmationAt:",
              stampErr
            );
          }
        } else {
          emailsFailed += 1;
          emailFailures.push({
            email: item.registrationDoc.email,
            reason: failureReason,
          });
        }
      }
    }

    if (txResult.added > 0) {
      revalidateEventPaths(txResult.eventDoc.slug);
    }

    await logAdminAction(
      access.actor,
      "events.registrations.import",
      {
        type: "community_event",
        id: eventId,
        label: txResult.eventDoc.title,
      },
      {
        added: txResult.added,
        skippedDuplicates: txResult.skippedDuplicates,
        capacityExceeded: txResult.capacityExceeded,
        emailsSent,
        emailsFailed,
        sendConfirmationEmail,
        bypassCapacity,
      }
    );

    return NextResponse.json({
      ok: true,
      added: txResult.added,
      skippedDuplicates: txResult.skippedDuplicates,
      capacityExceeded: txResult.capacityExceeded,
      emailsSent,
      emailsFailed,
      emailFailures,
      registrationCount: txResult.registrationCount,
    });
  } catch (error) {
    if (error instanceof ImportRouteError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[admin/events/registrations] POST failed:", error);
    return NextResponse.json({ error: "Failed to import registrations" }, { status: 500 });
  }
}
