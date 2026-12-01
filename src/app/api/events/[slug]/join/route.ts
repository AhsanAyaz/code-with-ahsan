import { NextRequest, NextResponse } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import { isSafePublicUrl } from "@/components/events/eventUtils";
import { db } from "@/lib/firebaseAdmin";
import {
  JoinPayloadSchema,
  timestampToDate,
  type CommunityEventDoc,
  type EventRegistrationDoc,
} from "@/types/communityEvents";

const COMMUNITY_EVENTS_COLLECTION = "community_events";
const REGISTRATIONS_COLLECTION = "event_registrations";
const JOIN_OPEN_BEFORE_MS = 30 * 60 * 1000;
const JOIN_CLOSE_AFTER_MS = 120 * 60 * 1000;

class RouteError extends Error {
  status: number;
  code?: string;
  extra?: Record<string, unknown>;

  constructor(
    status: number,
    message: string,
    code?: string,
    extra?: Record<string, unknown>
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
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

  const parsed = JoinPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const regQuerySnap = await db
      .collection(REGISTRATIONS_COLLECTION)
      .where("joinToken", "==", parsed.data.token)
      .limit(1)
      .get();

    if (regQuerySnap.empty) {
      return NextResponse.json({ error: "Invalid join link" }, { status: 404 });
    }

    const regCandidate = regQuerySnap.docs[0];
    const candidateData = regCandidate.data() as EventRegistrationDoc;
    if (candidateData.eventSlug !== trimmedSlug) {
      return NextResponse.json({ error: "Invalid join link" }, { status: 404 });
    }

    const regRef = regCandidate.ref;
    const now = new Date();
    const nowTs = Timestamp.fromDate(now);

    const meetLink = await db.runTransaction(async (tx) => {
      const regSnap = await tx.get(regRef);
      if (!regSnap.exists) {
        throw new RouteError(404, "Invalid join link");
      }

      const regData = regSnap.data() as EventRegistrationDoc;
      if (regData.eventSlug !== trimmedSlug) {
        throw new RouteError(404, "Invalid join link");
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
        throw new RouteError(410, "This webinar was cancelled.", "CANCELLED");
      }

      const startAt = timestampToDate(eventData.startAt);
      const endAt = timestampToDate(eventData.endAt);
      if (!startAt || !endAt) {
        throw new RouteError(404, "Event schedule unavailable");
      }

      const windowOpenMs = startAt.getTime() - JOIN_OPEN_BEFORE_MS;
      const windowCloseMs = endAt.getTime() + JOIN_CLOSE_AFTER_MS;

      if (now.getTime() > windowCloseMs) {
        throw new RouteError(410, "This webinar has ended.", "ENDED");
      }

      if (now.getTime() < windowOpenMs) {
        throw new RouteError(
          403,
          "This join link opens 30 minutes before the webinar starts.",
          "TOO_EARLY",
          { opensAt: new Date(windowOpenMs).toISOString() }
        );
      }

      const rawMeetLink = eventData.meetLink?.trim() ?? "";
      if (!rawMeetLink || !isSafePublicUrl(rawMeetLink)) {
        throw new RouteError(
          404,
          "The meeting link hasn't been posted yet—check back closer to start time.",
          "MISSING_MEET_LINK"
        );
      }

      const wasAttended = Boolean(regData.attended);
      const firstJoinedAt = regData.firstJoinedAt ?? nowTs;
      const joinClickCount = (regData.joinClickCount ?? 0) + 1;

      tx.update(regRef, {
        attended: true,
        firstJoinedAt,
        lastJoinedAt: nowTs,
        joinClickCount,
        updatedAt: nowTs,
      });

      if (!wasAttended) {
        tx.update(eventRef, {
          attendedCount: (eventData.attendedCount ?? 0) + 1,
          updatedAt: nowTs,
        });
      }

      return rawMeetLink;
    });

    return NextResponse.json({ ok: true, meetLink }, { status: 200 });
  } catch (error) {
    if (error instanceof RouteError) {
      return NextResponse.json(
        {
          error: error.message,
          ...(error.code ? { code: error.code } : {}),
          ...(error.extra ?? {}),
        },
        { status: error.status }
      );
    }
    console.error("[events/join] Unexpected error:", error);
    return NextResponse.json({ error: "Failed to join webinar" }, { status: 500 });
  }
}
