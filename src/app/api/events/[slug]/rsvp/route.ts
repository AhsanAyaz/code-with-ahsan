import { NextRequest, NextResponse } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/firebaseAdmin";
import { buildGoogleCalendarUrl } from "@/lib/events/ics";
import {
  RsvpPayloadSchema,
  timestampToDate,
  type CommunityEventDoc,
  type EventRegistrationDoc,
  type RsvpStatus,
} from "@/types/communityEvents";

const COMMUNITY_EVENTS_COLLECTION = "community_events";
const REGISTRATIONS_COLLECTION = "event_registrations";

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

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const trimmedSlug = slug?.trim();
  if (!trimmedSlug) {
    return NextResponse.json({ error: "Event not found" }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
  }

  const parsed = RsvpPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const regQuerySnap = await db
      .collection(REGISTRATIONS_COLLECTION)
      .where("rsvpToken", "==", parsed.data.token)
      .limit(1)
      .get();

    if (regQuerySnap.empty) {
      return NextResponse.json({ error: "Invalid RSVP link" }, { status: 404 });
    }

    const regCandidate = regQuerySnap.docs[0];
    const candidateData = regCandidate.data() as EventRegistrationDoc;
    if (candidateData.eventSlug !== trimmedSlug) {
      return NextResponse.json({ error: "Invalid RSVP link" }, { status: 404 });
    }

    const regRef = regCandidate.ref;
    const now = new Date();
    const nowTs = Timestamp.fromDate(now);
    const nextChoice = parsed.data.choice;

    const txResult = await db.runTransaction(async (tx) => {
      const regSnap = await tx.get(regRef);
      if (!regSnap.exists) {
        throw new RouteError(404, "Invalid RSVP link");
      }

      const regData = regSnap.data() as EventRegistrationDoc;
      if (regData.eventSlug !== trimmedSlug) {
        throw new RouteError(404, "Invalid RSVP link");
      }

      const eventRef = db.collection(COMMUNITY_EVENTS_COLLECTION).doc(regData.eventId);
      const eventSnap = await tx.get(eventRef);
      if (!eventSnap.exists) {
        throw new RouteError(404, "Event not found");
      }

      const eventData = {
        ...(eventSnap.data() as Omit<CommunityEventDoc, "id">),
        id: eventSnap.id,
      } as CommunityEventDoc;

      if (eventData.status === "draft") {
        throw new RouteError(404, "Event not found");
      }
      if (eventData.status === "cancelled") {
        throw new RouteError(410, "This event has been cancelled.", "CANCELLED");
      }

      const endAt = timestampToDate(eventData.endAt);
      if (
        eventData.status === "completed" ||
        (endAt !== null && now.getTime() > endAt.getTime())
      ) {
        throw new RouteError(410, "This event has already ended.", "ENDED");
      }

      const prevStatus: RsvpStatus = regData.rsvpStatus;
      let confirmedCount = eventData.confirmedCount ?? 0;
      let declinedCount = eventData.declinedCount ?? 0;
      const changed = prevStatus !== nextChoice;

      if (changed) {
        if (prevStatus === "confirmed") {
          confirmedCount = Math.max(0, confirmedCount - 1);
        } else if (prevStatus === "declined") {
          declinedCount = Math.max(0, declinedCount - 1);
        }

        if (nextChoice === "confirmed") {
          confirmedCount += 1;
        } else {
          declinedCount += 1;
        }

        tx.update(regRef, {
          rsvpStatus: nextChoice,
          rsvpUpdatedAt: nowTs,
          updatedAt: nowTs,
        });
        tx.update(eventRef, {
          confirmedCount,
          declinedCount,
          updatedAt: nowTs,
        });
      }

      return {
        eventDoc: eventData,
        rsvpStatus: nextChoice,
        declinedToggled: changed && (prevStatus === "declined" || nextChoice === "declined"),
      };
    });

    if (txResult.declinedToggled) {
      try {
        revalidatePath("/events");
        revalidatePath(`/events/${txResult.eventDoc.slug}`);
      } catch {
        // Ignore outside Next.js request lifecycle
      }
    }

    const startAt = timestampToDate(txResult.eventDoc.startAt) ?? new Date();
    const durationMs = Math.max(5, txResult.eventDoc.durationMinutes || 60) * 60_000;
    const endAt =
      timestampToDate(txResult.eventDoc.endAt) ?? new Date(startAt.getTime() + durationMs);
    const siteUrl = getSiteUrl();
    const publicEventUrl = `${siteUrl}/events/${encodeURIComponent(txResult.eventDoc.slug)}`;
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

    return NextResponse.json(
      {
        ok: true,
        rsvpStatus: txResult.rsvpStatus,
        eventTitle: txResult.eventDoc.title,
        startAt: startAt.toISOString(),
        timezone: txResult.eventDoc.timezone || "UTC",
        googleCalendarUrl,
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
    console.error("[events/rsvp] Unexpected error:", error);
    return NextResponse.json({ error: "Failed to update RSVP" }, { status: 500 });
  }
}
