import { randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import { revalidatePath } from "next/cache";
import { verifyAuth } from "@/lib/auth";
import { db } from "@/lib/firebaseAdmin";
import { sendEventConfirmationEmail } from "@/lib/events/email";
import { buildGoogleCalendarUrl } from "@/lib/events/ics";
import { checkRateLimit, getClientIp } from "@/lib/events/rateLimit";
import {
  RegisterPayloadSchema,
  normalizeEmail,
  registrationDocId,
  timestampToDate,
  type CommunityEventDoc,
  type EventRegistrationDoc,
} from "@/types/communityEvents";

const COMMUNITY_EVENTS_COLLECTION = "community_events";
const REGISTRATIONS_COLLECTION = "event_registrations";
const RESEND_THROTTLE_MS = 5 * 60 * 1000;

class RouteError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function getSiteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://www.codewithahsan.dev").replace(
    /\/+$/,
    ""
  );
}

function generateToken(): string {
  return randomBytes(24).toString("base64url");
}

function resolveEventDates(event: CommunityEventDoc): { startAt: Date; endAt: Date } {
  const startAt = timestampToDate(event.startAt) ?? new Date();
  const durationMs = Math.max(5, event.durationMinutes || 60) * 60_000;
  const endAt = timestampToDate(event.endAt) ?? new Date(startAt.getTime() + durationMs);
  return { startAt, endAt };
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const trimmedSlug = slug?.trim();
  if (!trimmedSlug) {
    return NextResponse.json({ error: "Event not found" }, { status: 404 });
  }

  const clientIp = getClientIp(request);
  const rate = checkRateLimit(`register:${clientIp}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many registration attempts. Please try again later." },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSeconds) },
      }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
  }

  const parsed = RegisterPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  // Silently accept honeypot submissions without touching Firestore or Resend.
  if (parsed.data.website && parsed.data.website.length > 0) {
    return NextResponse.json({ ok: true }, { status: 200 });
  }

  const authContext = await verifyAuth(request);
  const normalizedEmail = normalizeEmail(parsed.data.email);
  const matchingAuthUid =
    authContext?.uid &&
    authContext.email &&
    normalizeEmail(authContext.email) === normalizedEmail
      ? authContext.uid
      : null;

  try {
    const eventQuerySnap = await db
      .collection(COMMUNITY_EVENTS_COLLECTION)
      .where("slug", "==", trimmedSlug)
      .limit(5)
      .get();

    if (eventQuerySnap.empty) {
      return NextResponse.json({ error: "Event not found" }, { status: 404 });
    }

    const preferredDoc =
      eventQuerySnap.docs.find((doc) => doc.data()?.status === "published") ??
      eventQuerySnap.docs[0];
    const eventRef = preferredDoc.ref;
    const now = new Date();
    const nowTs = Timestamp.fromDate(now);
    const speakerQuestion = parsed.data.answers?.speakerQuestion?.trim();

    const txResult = await db.runTransaction(async (tx) => {
      const eventSnap = await tx.get(eventRef);
      if (!eventSnap.exists) {
        throw new RouteError(404, "Event not found");
      }

      const eventData = {
        ...(eventSnap.data() as Omit<CommunityEventDoc, "id">),
        id: eventSnap.id,
      } as CommunityEventDoc;

      if (eventData.status !== "published" || !eventData.registrationEnabled) {
        throw new RouteError(404, "Registration is not available for this event");
      }

      const endAt = timestampToDate(eventData.endAt);
      if (!endAt || now.getTime() > endAt.getTime()) {
        throw new RouteError(404, "This event has already ended");
      }

      const closedAt = timestampToDate(eventData.registrationClosedAt);
      if (closedAt && now.getTime() >= closedAt.getTime()) {
        throw new RouteError(404, "Registration is closed for this event");
      }

      const regId = registrationDocId(eventData.id, normalizedEmail);
      const regRef = db.collection(REGISTRATIONS_COLLECTION).doc(regId);
      const existingRegSnap = await tx.get(regRef);

      const capacity = eventData.capacity ?? null;
      const registrationCount = eventData.registrationCount ?? 0;
      const declinedCount = eventData.declinedCount ?? 0;
      const activeSeats = Math.max(0, registrationCount - declinedCount);

      if (!existingRegSnap.exists) {
        if (capacity !== null && activeSeats >= capacity) {
          throw new RouteError(409, "Registration is full");
        }

        const registrationDoc: EventRegistrationDoc = {
          id: regId,
          eventId: eventData.id,
          eventSlug: eventData.slug,
          name: parsed.data.name,
          email: normalizedEmail,
          uid: matchingAuthUid,
          answers: speakerQuestion ? { speakerQuestion } : {},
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

        tx.set(regRef, registrationDoc as unknown as Record<string, unknown>);
        tx.update(eventRef, {
          registrationCount: registrationCount + 1,
          updatedAt: nowTs,
        });

        return {
          regRef,
          eventDoc: eventData,
          registrationDoc,
          alreadyRegistered: false,
          shouldSendEmail: true,
          seatChanged: true,
        };
      }

      const existing = {
        ...(existingRegSnap.data() as Omit<EventRegistrationDoc, "id">),
        id: existingRegSnap.id,
      } as EventRegistrationDoc;

      if (existing.rsvpStatus === "declined") {
        if (capacity !== null && activeSeats >= capacity) {
          throw new RouteError(409, "Registration is full");
        }

        const nextEmailsSent = {
          ...(existing.emailsSent ?? {}),
          confirmationAt: null,
        };
        const nextUid = existing.uid ?? matchingAuthUid;
        const nextAnswers = speakerQuestion
          ? { ...(existing.answers ?? {}), speakerQuestion }
          : existing.answers ?? {};
        const updatedReg: EventRegistrationDoc = {
          ...existing,
          name: parsed.data.name,
          uid: nextUid,
          answers: nextAnswers,
          rsvpStatus: "registered",
          rsvpUpdatedAt: nowTs,
          emailsSent: nextEmailsSent,
          updatedAt: nowTs,
        };

        tx.update(regRef, {
          name: parsed.data.name,
          uid: nextUid,
          answers: nextAnswers,
          rsvpStatus: "registered",
          rsvpUpdatedAt: nowTs,
          "emailsSent.confirmationAt": null,
          updatedAt: nowTs,
        });
        tx.update(eventRef, {
          declinedCount: Math.max(0, declinedCount - 1),
          updatedAt: nowTs,
        });

        return {
          regRef,
          eventDoc: eventData,
          registrationDoc: updatedReg,
          alreadyRegistered: false,
          shouldSendEmail: true,
          seatChanged: true,
        };
      }

      const lastSentAt = timestampToDate(existing.emailsSent?.confirmationAt);
      const shouldSendEmail =
        !lastSentAt || now.getTime() - lastSentAt.getTime() >= RESEND_THROTTLE_MS;
      const shouldLinkUid = !existing.uid && matchingAuthUid !== null;

      if (shouldLinkUid) {
        tx.update(regRef, {
          uid: matchingAuthUid,
          updatedAt: nowTs,
        });
      }

      const registrationForEmail: EventRegistrationDoc = {
        ...existing,
        uid: existing.uid ?? matchingAuthUid,
      };

      return {
        regRef,
        eventDoc: eventData,
        registrationDoc: registrationForEmail,
        alreadyRegistered: true,
        shouldSendEmail,
        seatChanged: false,
      };
    });

    if (txResult.shouldSendEmail) {
      let sent = false;
      try {
        sent = await sendEventConfirmationEmail(txResult.eventDoc, txResult.registrationDoc);
        if (!sent) {
          console.warn("[events/register] Confirmation email returned false", {
            eventId: txResult.eventDoc.id,
            registrationId: txResult.registrationDoc.id,
          });
        }
      } catch (emailErr) {
        console.warn("[events/register] Confirmation email failed (best-effort):", emailErr);
      }

      if (sent) {
        const sentAtTs = Timestamp.fromDate(new Date());
        try {
          await txResult.regRef.update({
            "emailsSent.confirmationAt": sentAtTs,
            updatedAt: sentAtTs,
          });
        } catch (stampErr) {
          console.warn("[events/register] Failed to stamp emailsSent.confirmationAt:", stampErr);
        }
      }
    }

    if (txResult.seatChanged) {
      try {
        revalidatePath("/events");
        revalidatePath(`/events/${txResult.eventDoc.slug}`);
      } catch {
        // Ignore outside Next.js request lifecycle (e.g., unit tests)
      }
    }

    const siteUrl = getSiteUrl();
    const publicEventUrl = `${siteUrl}/events/${encodeURIComponent(txResult.eventDoc.slug)}`;
    const { startAt, endAt } = resolveEventDates(txResult.eventDoc);
    const calendarDescription = [
      txResult.eventDoc.description?.trim(),
      `Event details: ${publicEventUrl}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const googleCalendarUrl = buildGoogleCalendarUrl({
      title: txResult.eventDoc.title,
      description: calendarDescription,
      startAt,
      endAt,
      locationUrl: publicEventUrl,
    });
    const icsUrl = `/api/events/${encodeURIComponent(txResult.eventDoc.slug)}/ics`;

    return NextResponse.json(
      {
        ok: true,
        alreadyRegistered: txResult.alreadyRegistered,
        googleCalendarUrl,
        icsUrl,
      },
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof RouteError) {
      return NextResponse.json(
        { error: error.message, ...(error.code ? { code: error.code } : {}) },
        { status: error.status }
      );
    }
    console.error("[events/register] Unexpected error:", error);
    return NextResponse.json({ error: "Failed to complete registration" }, { status: 500 });
  }
}
