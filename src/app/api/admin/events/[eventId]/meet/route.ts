import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminAccess, logAdminAction } from "@/lib/adminAccess/server";
import { createWebinarCalendarEvent, updateWebinarCalendarEvent } from "@/lib/google-calendar";
import { timestampToDate } from "@/types/communityEvents";
import {
  getEventDocOr404,
  parseJsonBody,
  revalidateEventPaths,
  serializeCommunityEvent,
  toFirestoreTimestamp,
  validationErrorResponse,
} from "../../shared";

const MeetActionSchema = z.object({
  action: z.enum(["create", "sync"]),
  speakerEmails: z.array(z.string().trim().email()).max(20).optional(),
});

type RouteContext = { params: Promise<{ eventId: string }> };

/**
 * POST /api/admin/events/[eventId]/meet
 * Creates or syncs the canonical host Google Calendar event and Google Meet link.
 */
export async function POST(request: NextRequest, { params }: RouteContext) {
  const access = await requireAdminAccess(request, "events.update");
  if (!access.ok) return access.response;

  const bodyResult = await parseJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = MeetActionSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  const { eventId } = await params;
  const loaded = await getEventDocOr404(eventId);
  if (!loaded.ok) return loaded.response;

  const { ref: eventRef, event: existing } = loaded;
  const startAt = timestampToDate(existing.startAt);
  const endAt =
    timestampToDate(existing.endAt) ??
    (startAt ? new Date(startAt.getTime() + (existing.durationMinutes || 60) * 60_000) : null);

  if (!startAt || !endAt) {
    return NextResponse.json(
      { error: "Event start and end timestamps are required" },
      { status: 400 }
    );
  }

  const { action, speakerEmails } = parsed.data;
  const nowTs = toFirestoreTimestamp(new Date());

  try {
    let calendarEventId = existing.googleCalendarEventId;
    let meetLink = existing.meetLink;

    if (action === "create") {
      if (!calendarEventId) {
        const created = await createWebinarCalendarEvent({
          eventId,
          title: existing.title,
          description: existing.description || existing.title,
          startAt,
          endAt,
          timezone: existing.timezone || "UTC",
          speakerEmails,
        });

        if (!created.calendarEventId) {
          return NextResponse.json(
            {
              error:
                "Host Google Calendar is not connected or could not create the event. Enter a Meet link manually instead.",
            },
            { status: 503 }
          );
        }

        calendarEventId = created.calendarEventId;
        meetLink = created.meetLink ?? existing.meetLink;

        await eventRef.update({
          googleCalendarEventId: calendarEventId,
          meetLink,
          hostCalendarEmail: created.hostCalendarEmail,
          updatedBy: access.actor.uid,
          updatedAt: nowTs,
        });
      }
    } else {
      if (!calendarEventId) {
        return NextResponse.json(
          { error: "No Google Calendar event linked to this webinar yet" },
          { status: 400 }
        );
      }

      const synced = await updateWebinarCalendarEvent(
        calendarEventId,
        {
          title: existing.title,
          description: existing.description || existing.title,
          startAt,
          endAt,
          timezone: existing.timezone || "UTC",
        },
        existing.hostCalendarEmail || undefined
      );

      if (!synced) {
        return NextResponse.json(
          { error: "Failed to sync changes to host Google Calendar" },
          { status: 502 }
        );
      }

      await eventRef.update({
        updatedBy: access.actor.uid,
        updatedAt: nowTs,
      });
    }

    const refreshedSnap = await eventRef.get();
    const updatedEvent = serializeCommunityEvent(
      refreshedSnap.id,
      (refreshedSnap.data() ?? {}) as Record<string, unknown>
    );

    await logAdminAction(
      access.actor,
      "events.update",
      {
        type: "community_event",
        id: eventId,
        label: existing.title,
      },
      { meetAction: action, calendarEventId }
    );

    revalidateEventPaths(existing.slug);

    return NextResponse.json({
      event: updatedEvent,
      calendarEventId,
      meetLink,
    });
  } catch (error) {
    console.error("[admin/events/meet] POST failed:", error);
    return NextResponse.json({ error: "Failed to process Meet action" }, { status: 500 });
  }
}
