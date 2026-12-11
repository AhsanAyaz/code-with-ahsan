import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminAccess, logAdminAction } from "@/lib/adminAccess/server";
import { createWebinarCalendarEvent, updateWebinarCalendarEvent } from "@/lib/google-calendar";
import { collectSpeakerInviteEmails, timestampToDate } from "@/types/communityEvents";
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
    let invitedSpeakerEmails = existing.calendarInvitedEmails ?? [];

    const structuredSpeakerEmailSet = new Set(
      collectSpeakerInviteEmails({ speakers: existing.speakers })
    );

    if (action === "create") {
      if (!calendarEventId) {
        const allSpeakerEmails = collectSpeakerInviteEmails({
          speakers: existing.speakers,
          speakerEmails: existing.speakerEmails,
          extraEmails: speakerEmails,
        });

        const created = await createWebinarCalendarEvent({
          eventId,
          title: existing.title,
          description: existing.description || existing.title,
          startAt,
          endAt,
          timezone: existing.timezone || "UTC",
          speakerEmails: allSpeakerEmails,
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
        invitedSpeakerEmails = collectSpeakerInviteEmails({
          extraEmails: allSpeakerEmails,
          excludeEmail: created.hostCalendarEmail,
        });

        const mergedAdditionalSpeakerEmails =
          speakerEmails !== undefined
            ? collectSpeakerInviteEmails({
                speakerEmails: existing.speakerEmails,
                extraEmails: speakerEmails,
              }).filter((email) => !structuredSpeakerEmailSet.has(email))
            : undefined;

        await eventRef.update({
          googleCalendarEventId: calendarEventId,
          meetLink,
          hostCalendarEmail: created.hostCalendarEmail,
          calendarInvitedEmails: invitedSpeakerEmails,
          ...(mergedAdditionalSpeakerEmails !== undefined
            ? { speakerEmails: mergedAdditionalSpeakerEmails }
            : {}),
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

      const effectiveExtraEmails =
        speakerEmails !== undefined ? speakerEmails : (existing.speakerEmails ?? []);
      const resolvedSpeakerEmails = collectSpeakerInviteEmails({
        speakers: existing.speakers,
        speakerEmails: effectiveExtraEmails,
        excludeEmail: existing.hostCalendarEmail,
      });
      const hadInvitedSpeakers = (existing.calendarInvitedEmails ?? []).length > 0;
      const notifyAttendees = resolvedSpeakerEmails.length > 0 || hadInvitedSpeakers;

      const synced = await updateWebinarCalendarEvent(
        calendarEventId,
        {
          title: existing.title,
          description: existing.description || existing.title,
          startAt,
          endAt,
          timezone: existing.timezone || "UTC",
          speakerEmails: resolvedSpeakerEmails,
          notifyAttendees,
        },
        existing.hostCalendarEmail || undefined
      );

      if (!synced) {
        return NextResponse.json(
          { error: "Failed to sync changes to host Google Calendar" },
          { status: 502 }
        );
      }

      invitedSpeakerEmails = resolvedSpeakerEmails;

      const persistedAdditionalEmails =
        speakerEmails !== undefined
          ? collectSpeakerInviteEmails({ extraEmails: speakerEmails }).filter(
              (email) => !structuredSpeakerEmailSet.has(email)
            )
          : undefined;

      await eventRef.update({
        calendarInvitedEmails: invitedSpeakerEmails,
        ...(persistedAdditionalEmails !== undefined
          ? { speakerEmails: persistedAdditionalEmails }
          : {}),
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
      {
        meetAction: action,
        calendarEventId,
        invitedSpeakerCount: invitedSpeakerEmails.length,
      }
    );

    revalidateEventPaths(existing.slug);

    return NextResponse.json({
      event: updatedEvent,
      calendarEventId,
      meetLink,
      invitedSpeakerEmails,
    });
  } catch (error) {
    console.error("[admin/events/meet] POST failed:", error);
    return NextResponse.json({ error: "Failed to process Meet action" }, { status: 500 });
  }
}
