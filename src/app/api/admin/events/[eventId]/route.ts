import { NextRequest, NextResponse } from "next/server";
import { requireAdminAccess, logAdminAction } from "@/lib/adminAccess/server";
import { db } from "@/lib/firebaseAdmin";
import { deleteWebinarCalendarEvent, updateWebinarCalendarEvent } from "@/lib/google-calendar";
import {
  collectSpeakerInviteEmails,
  timestampToDate,
  UpdateEventSchema,
} from "@/types/communityEvents";
import {
  commitBatchDeletes,
  commitBatchUpdates,
  deleteEventStorageFolderBestEffort,
  getEventDocOr404,
  isSlugTaken,
  normalizeNullableString,
  parseJsonBody,
  REGISTRATIONS_COLLECTION,
  RESCHEDULE_RESET_THRESHOLD_MS,
  revalidateEventPaths,
  serializeCommunityEvent,
  toFirestoreTimestamp,
  validationErrorResponse,
} from "../shared";

type RouteContext = { params: Promise<{ eventId: string }> };

function buildPatchFields(
  data: ReturnType<typeof UpdateEventSchema.parse>,
  existing: ReturnType<typeof serializeCommunityEvent>
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};

  if (data.title !== undefined) patch.title = data.title;
  if (data.slug !== undefined) patch.slug = data.slug;
  if (data.description !== undefined) patch.description = data.description;
  if (data.type !== undefined) patch.type = data.type;
  if (data.status !== undefined) patch.status = data.status;
  if (data.isVisible !== undefined) patch.isVisible = data.isVisible;
  if (data.visibilityOrder !== undefined) patch.visibilityOrder = data.visibilityOrder;
  if (data.timezone !== undefined) patch.timezone = data.timezone;
  if (data.durationMinutes !== undefined) patch.durationMinutes = data.durationMinutes;
  if (data.location !== undefined) patch.location = normalizeNullableString(data.location);
  if (data.speaker !== undefined) patch.speaker = normalizeNullableString(data.speaker);
  if (data.speakers !== undefined) patch.speakers = data.speakers;
  if (data.speakerEmails !== undefined) patch.speakerEmails = data.speakerEmails;
  if (data.bannerImageUrl !== undefined) {
    patch.bannerImageUrl = normalizeNullableString(data.bannerImageUrl);
  }
  if (data.bannerStoragePath !== undefined) {
    patch.bannerStoragePath = normalizeNullableString(data.bannerStoragePath);
  }
  if (data.bodyMarkdown !== undefined) patch.bodyMarkdown = data.bodyMarkdown;
  if (data.recapSummaryMarkdown !== undefined) {
    patch.recapSummaryMarkdown = normalizeNullableString(data.recapSummaryMarkdown);
  }
  if (data.screenshots !== undefined) patch.screenshots = data.screenshots;
  if (data.recordingUrls !== undefined) patch.recordingUrls = data.recordingUrls;
  if (data.meetLink !== undefined) patch.meetLink = normalizeNullableString(data.meetLink);
  if (data.registrationEnabled !== undefined) patch.registrationEnabled = data.registrationEnabled;
  if (data.registrationClosedAt !== undefined) {
    patch.registrationClosedAt = data.registrationClosedAt
      ? toFirestoreTimestamp(new Date(data.registrationClosedAt))
      : null;
  }
  if (data.capacity !== undefined) patch.capacity = data.capacity;
  if (data.audienceMeterPin !== undefined) {
    patch.audienceMeterPin = normalizeNullableString(data.audienceMeterPin);
  }
  if (data.audienceMeterUrl !== undefined) {
    patch.audienceMeterUrl = normalizeNullableString(data.audienceMeterUrl);
  }
  if (data.remindersEnabled !== undefined) {
    patch.remindersEnabled = {
      h24: data.remindersEnabled.h24 ?? existing.remindersEnabled.h24,
      h1: data.remindersEnabled.h1 ?? existing.remindersEnabled.h1,
      postEvent: data.remindersEnabled.postEvent ?? existing.remindersEnabled.postEvent,
    };
  }

  return patch;
}

/**
 * GET /api/admin/events/[eventId]
 * Retrieves full admin event details (including private Meet/Calendar metadata).
 */
export async function GET(request: NextRequest, { params }: RouteContext) {
  const access = await requireAdminAccess(request, "events.read");
  if (!access.ok) return access.response;

  const { eventId } = await params;
  const loaded = await getEventDocOr404(eventId);
  if (!loaded.ok) return loaded.response;

  return NextResponse.json({ event: loaded.event });
}

/**
 * PATCH /api/admin/events/[eventId]
 * Partially updates event details. Guards against setting `status: "cancelled"`
 * directly (must use `/cancel`) and clears stale `h24At`/`h1At` checkpoints when
 * a published event's `startAt` shifts by more than 60 minutes.
 */
export async function PATCH(request: NextRequest, { params }: RouteContext) {
  const access = await requireAdminAccess(request, "events.update");
  if (!access.ok) return access.response;

  const bodyResult = await parseJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = UpdateEventSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  const { eventId } = await params;
  const loaded = await getEventDocOr404(eventId);
  if (!loaded.ok) return loaded.response;

  const { ref: eventRef, event: existing } = loaded;
  const data = parsed.data;

  if (data.status === "cancelled" && existing.status !== "cancelled") {
    return NextResponse.json(
      {
        error:
          existing.status === "published"
            ? "Published events must be cancelled via POST /api/admin/events/[eventId]/cancel"
            : "Use POST /api/admin/events/[eventId]/cancel to cancel an event",
      },
      { status: 400 }
    );
  }

  try {
    if (data.slug !== undefined && data.slug !== existing.slug) {
      if (await isSlugTaken(data.slug, eventId)) {
        return NextResponse.json(
          { error: "An event with this slug already exists" },
          { status: 409 }
        );
      }
    }

    const existingStart = timestampToDate(existing.startAt);
    const existingEnd = timestampToDate(existing.endAt);
    const nextStart = data.startAt !== undefined ? new Date(data.startAt) : existingStart;
    const nextDuration = data.durationMinutes ?? existing.durationMinutes ?? 60;

    let nextEnd = existingEnd;
    if (data.endAt !== undefined) {
      nextEnd = new Date(data.endAt);
    } else if ((data.startAt !== undefined || data.durationMinutes !== undefined) && nextStart) {
      nextEnd = new Date(nextStart.getTime() + nextDuration * 60_000);
    }

    if (nextStart && nextEnd && nextEnd.getTime() <= nextStart.getTime()) {
      return NextResponse.json({ error: "endAt must be after startAt" }, { status: 400 });
    }

    const effectiveStatus = data.status ?? existing.status;
    const remindersReset =
      existing.status === "published" &&
      effectiveStatus === "published" &&
      existingStart !== null &&
      nextStart !== null &&
      Math.abs(nextStart.getTime() - existingStart.getTime()) > RESCHEDULE_RESET_THRESHOLD_MS;

    const nowTs = toFirestoreTimestamp(new Date());
    const patch = buildPatchFields(data, existing);
    if (data.startAt !== undefined && nextStart) {
      patch.startAt = toFirestoreTimestamp(nextStart);
    }
    if (
      (data.endAt !== undefined ||
        data.startAt !== undefined ||
        data.durationMinutes !== undefined) &&
      nextEnd
    ) {
      patch.endAt = toFirestoreTimestamp(nextEnd);
    }
    if (remindersReset) {
      patch["remindersSent.h24At"] = null;
      patch["remindersSent.h1At"] = null;
    }
    patch.updatedBy = access.actor.uid;
    patch.updatedAt = nowTs;

    const slugChanged = data.slug !== undefined && data.slug !== existing.slug;
    if (remindersReset || slugChanged) {
      const regSnap = await db
        .collection(REGISTRATIONS_COLLECTION)
        .where("eventId", "==", eventId)
        .get();

      if (!regSnap.empty) {
        const regPatch: Record<string, unknown> = {
          updatedAt: nowTs,
        };
        if (remindersReset) {
          regPatch["emailsSent.h24At"] = null;
          regPatch["emailsSent.h1At"] = null;
        }
        if (slugChanged && data.slug !== undefined) {
          regPatch.eventSlug = data.slug;
        }
        const regUpdates = regSnap.docs.map((doc) => ({
          ref: doc.ref,
          data: regPatch,
        }));
        await commitBatchUpdates(regUpdates);
      }
    }

    await eventRef.update(patch);

    const nextTitle = data.title ?? existing.title;
    const nextDescription = data.description ?? existing.description;
    const nextTimezone = data.timezone ?? existing.timezone;
    const nextSlug = data.slug ?? existing.slug;
    const nextSpeakers = data.speakers ?? existing.speakers;
    const nextSpeakerEmails = data.speakerEmails ?? existing.speakerEmails ?? [];

    let calendarSynced = false;
    if (data.syncCalendar === true && existing.googleCalendarEventId && nextStart && nextEnd) {
      const resolvedSpeakerEmails = collectSpeakerInviteEmails({
        speakers: nextSpeakers,
        speakerEmails: nextSpeakerEmails,
        excludeEmail: existing.hostCalendarEmail,
      });
      const hadInvitedSpeakers = (existing.calendarInvitedEmails ?? []).length > 0;
      const notifyAttendees = resolvedSpeakerEmails.length > 0 || hadInvitedSpeakers;

      calendarSynced = await updateWebinarCalendarEvent(
        existing.googleCalendarEventId,
        {
          title: nextTitle,
          description: nextDescription || nextTitle,
          startAt: nextStart,
          endAt: nextEnd,
          timezone: nextTimezone || "UTC",
          speakerEmails: resolvedSpeakerEmails,
          notifyAttendees,
        },
        existing.hostCalendarEmail || undefined
      );

      if (calendarSynced) {
        await eventRef.update({
          calendarInvitedEmails: resolvedSpeakerEmails,
        });
      }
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
        label: nextTitle,
      },
      { fields: Object.keys(data), remindersReset, calendarSynced }
    );

    revalidateEventPaths(nextSlug, existing.slug !== nextSlug ? existing.slug : undefined);

    return NextResponse.json({ event: updatedEvent, remindersReset, calendarSynced });
  } catch (error) {
    console.error("[admin/events/id] PATCH failed:", error);
    return NextResponse.json({ error: "Failed to update event" }, { status: 500 });
  }
}

/**
 * DELETE /api/admin/events/[eventId]
 * Admin-only permanent delete: cascades registrations, Storage objects, and
 * optional Google Calendar deletion (default true unless `?deleteCalendarEvent=false`).
 */
export async function DELETE(request: NextRequest, { params }: RouteContext) {
  const access = await requireAdminAccess(request, "events.delete");
  if (!access.ok) return access.response;

  const { eventId } = await params;
  const loaded = await getEventDocOr404(eventId);
  if (!loaded.ok) return loaded.response;

  const { ref: eventRef, event: existing } = loaded;
  const skipCalendarDelete = request.nextUrl.searchParams.get("deleteCalendarEvent") === "false";

  try {
    const regSnap = await db
      .collection(REGISTRATIONS_COLLECTION)
      .where("eventId", "==", eventId)
      .get();

    if (!regSnap.empty) {
      await commitBatchDeletes(regSnap.docs.map((doc) => doc.ref));
    }

    const knownPaths = [
      existing.bannerStoragePath,
      ...existing.screenshots.map((shot) => shot.storagePath),
    ];
    await deleteEventStorageFolderBestEffort(eventId, knownPaths);

    if (!skipCalendarDelete && existing.googleCalendarEventId) {
      const hasInvitedSpeakers = (existing.calendarInvitedEmails ?? []).length > 0;
      if (hasInvitedSpeakers) {
        await deleteWebinarCalendarEvent(
          existing.googleCalendarEventId,
          existing.hostCalendarEmail || undefined,
          { notifyAttendees: true }
        );
      } else {
        await deleteWebinarCalendarEvent(
          existing.googleCalendarEventId,
          existing.hostCalendarEmail || undefined
        );
      }
    }

    await eventRef.delete();

    await logAdminAction(
      access.actor,
      "events.delete",
      {
        type: "community_event",
        id: eventId,
        label: existing.title,
      },
      { slug: existing.slug, deletedRegistrations: regSnap.size }
    );

    revalidateEventPaths(existing.slug);

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[admin/events/id] DELETE failed:", error);
    return NextResponse.json({ error: "Failed to delete event" }, { status: 500 });
  }
}
