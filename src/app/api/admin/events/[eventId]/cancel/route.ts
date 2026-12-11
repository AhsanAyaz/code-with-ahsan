import { NextRequest, NextResponse } from "next/server";
import { requireAdminAccess, logAdminAction } from "@/lib/adminAccess/server";
import { sendEventEmailCampaign, type SendEventEmailCampaignResult } from "@/lib/events/reminders";
import { deleteWebinarCalendarEvent } from "@/lib/google-calendar";
import { CancelEventSchema } from "@/types/communityEvents";
import {
  getEventDocOr404,
  parseJsonBody,
  revalidateEventPaths,
  serializeCommunityEvent,
  toFirestoreTimestamp,
  validationErrorResponse,
} from "../../shared";

type RouteContext = { params: Promise<{ eventId: string }> };

/**
 * POST /api/admin/events/[eventId]/cancel
 * Admin-only cancellation flow: marks the event `cancelled`, closes registration,
 * optionally deletes the linked Google Calendar event, and optionally sends
 * cancellation emails to non-declined registrants.
 */
export async function POST(request: NextRequest, { params }: RouteContext) {
  const access = await requireAdminAccess(request, "events.cancel");
  if (!access.ok) return access.response;

  const bodyResult = await parseJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = CancelEventSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  const { eventId } = await params;
  const loaded = await getEventDocOr404(eventId);
  if (!loaded.ok) return loaded.response;

  const { ref: eventRef, event: existing } = loaded;
  const { deleteCalendarEvent, sendCancellationEmail, reason } = parsed.data;
  const nowTs = toFirestoreTimestamp(new Date());

  try {
    let calendarDeleted = false;
    if (deleteCalendarEvent && existing.googleCalendarEventId) {
      const hasInvitedSpeakers = (existing.calendarInvitedEmails ?? []).length > 0;
      calendarDeleted = hasInvitedSpeakers
        ? await deleteWebinarCalendarEvent(
            existing.googleCalendarEventId,
            existing.hostCalendarEmail || undefined,
            { notifyAttendees: true }
          )
        : await deleteWebinarCalendarEvent(
            existing.googleCalendarEventId,
            existing.hostCalendarEmail || undefined
          );
    }

    await eventRef.update({
      status: "cancelled",
      registrationEnabled: false,
      ...(calendarDeleted ? { googleCalendarEventId: null, calendarInvitedEmails: [] } : {}),
      updatedBy: access.actor.uid,
      updatedAt: nowTs,
    });

    let emailResult: SendEventEmailCampaignResult | null = null;
    if (sendCancellationEmail) {
      emailResult = await sendEventEmailCampaign(eventId, "cancellation", {
        reason: reason?.trim() || undefined,
      });
    }

    const refreshedSnap = await eventRef.get();
    const updatedEvent = serializeCommunityEvent(
      refreshedSnap.id,
      (refreshedSnap.data() ?? {}) as Record<string, unknown>
    );

    await logAdminAction(
      access.actor,
      "events.cancel",
      {
        type: "community_event",
        id: eventId,
        label: existing.title,
      },
      {
        deleteCalendarEvent,
        calendarDeleted,
        sendCancellationEmail,
        reason: reason?.trim() || null,
        emailResult,
      }
    );

    revalidateEventPaths(existing.slug);

    return NextResponse.json({
      event: updatedEvent,
      calendarDeleted,
      emailResult,
    });
  } catch (error) {
    console.error("[admin/events/cancel] POST failed:", error);
    return NextResponse.json({ error: "Failed to cancel event" }, { status: 500 });
  }
}
