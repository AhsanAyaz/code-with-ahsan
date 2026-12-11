import { NextRequest, NextResponse } from "next/server";
import { requireAdminAccess, logAdminAction } from "@/lib/adminAccess/server";
import { db } from "@/lib/firebaseAdmin";
import { CommunityEventStatusSchema, CreateEventSchema } from "@/types/communityEvents";
import {
  COMMUNITY_EVENTS_COLLECTION,
  isSlugTaken,
  normalizeNullableString,
  parseJsonBody,
  revalidateEventPaths,
  serializeCommunityEvent,
  toFirestoreTimestamp,
  validationErrorResponse,
} from "./shared";

/**
 * GET /api/admin/events?status=...
 * Lists community events ordered by `startAt` descending, optionally filtered by status.
 */
export async function GET(request: NextRequest) {
  const access = await requireAdminAccess(request, "events.read");
  if (!access.ok) return access.response;

  const rawStatus = request.nextUrl.searchParams.get("status")?.trim();
  let statusFilter: string | null = null;
  if (rawStatus && rawStatus !== "all") {
    const parsedStatus = CommunityEventStatusSchema.safeParse(rawStatus);
    if (!parsedStatus.success) {
      return NextResponse.json({ error: "Invalid status filter" }, { status: 400 });
    }
    statusFilter = parsedStatus.data;
  }

  try {
    const snap = await db.collection(COMMUNITY_EVENTS_COLLECTION).orderBy("startAt", "desc").get();

    const allEvents = snap.docs.map((doc) =>
      serializeCommunityEvent(doc.id, (doc.data() ?? {}) as Record<string, unknown>)
    );
    const events = statusFilter
      ? allEvents.filter((event) => event.status === statusFilter)
      : allEvents;

    return NextResponse.json({ events });
  } catch (error) {
    console.error("[admin/events] GET failed:", error);
    return NextResponse.json({ error: "Failed to fetch events" }, { status: 500 });
  }
}

/**
 * POST /api/admin/events
 * Creates a new community event/webinar document. Rejects duplicate Firestore or MDX slugs with 409.
 */
export async function POST(request: NextRequest) {
  const access = await requireAdminAccess(request, "events.create");
  if (!access.ok) return access.response;

  const bodyResult = await parseJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = CreateEventSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  const data = parsed.data;
  const startAtDate = new Date(data.startAt);
  const endAtDate = data.endAt
    ? new Date(data.endAt)
    : new Date(startAtDate.getTime() + data.durationMinutes * 60_000);

  if (endAtDate.getTime() <= startAtDate.getTime()) {
    return NextResponse.json({ error: "endAt must be after startAt" }, { status: 400 });
  }

  try {
    if (await isSlugTaken(data.slug)) {
      return NextResponse.json(
        { error: "An event with this slug already exists" },
        { status: 409 }
      );
    }

    const eventRef = db.collection(COMMUNITY_EVENTS_COLLECTION).doc();
    const nowTs = toFirestoreTimestamp(new Date());

    const docPayload: Record<string, unknown> = {
      id: eventRef.id,
      slug: data.slug,
      title: data.title,
      description: data.description,
      type: data.type,
      status: data.status,
      isVisible: data.isVisible,
      visibilityOrder: data.visibilityOrder,
      startAt: toFirestoreTimestamp(startAtDate),
      endAt: toFirestoreTimestamp(endAtDate),
      timezone: data.timezone,
      durationMinutes: data.durationMinutes,
      location: normalizeNullableString(data.location),
      speaker: normalizeNullableString(data.speaker),
      speakers: data.speakers,
      speakerEmails: data.speakerEmails,
      calendarInvitedEmails: [],
      speakerProposalId: null,
      bannerImageUrl: normalizeNullableString(data.bannerImageUrl),
      bannerStoragePath: normalizeNullableString(data.bannerStoragePath),
      bodyMarkdown: data.bodyMarkdown,
      recapSummaryMarkdown: normalizeNullableString(data.recapSummaryMarkdown),
      screenshots: data.screenshots,
      recordingUrls: data.recordingUrls,
      meetLink: normalizeNullableString(data.meetLink),
      googleCalendarEventId: null,
      hostCalendarEmail: null,
      registrationEnabled: data.registrationEnabled,
      registrationClosedAt: null,
      capacity: data.capacity,
      registrationCount: 0,
      confirmedCount: 0,
      declinedCount: 0,
      attendedCount: 0,
      formSchema: null,
      audienceMeterPin: normalizeNullableString(data.audienceMeterPin),
      audienceMeterUrl: normalizeNullableString(data.audienceMeterUrl),
      remindersEnabled: data.remindersEnabled,
      remindersSent: {},
      createdBy: access.actor.uid,
      updatedBy: access.actor.uid,
      createdAt: nowTs,
      updatedAt: nowTs,
    };

    await eventRef.set(docPayload);

    await logAdminAction(
      access.actor,
      "events.create",
      {
        type: "community_event",
        id: eventRef.id,
        label: data.title,
      },
      { slug: data.slug, status: data.status }
    );

    revalidateEventPaths(data.slug);

    return NextResponse.json(
      { event: serializeCommunityEvent(eventRef.id, docPayload) },
      { status: 201 }
    );
  } catch (error) {
    console.error("[admin/events] POST failed:", error);
    return NextResponse.json({ error: "Failed to create event" }, { status: 500 });
  }
}
