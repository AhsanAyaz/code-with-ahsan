"use client";

import dynamic from "next/dynamic";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import {
  AlertTriangle,
  CalendarPlus,
  Check,
  Copy,
  ExternalLink,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Video,
} from "lucide-react";
import AdminActionButton from "@/components/admin/AdminActionButton";
import { isSafePublicUrl } from "@/components/events/eventUtils";
import { adminFetch, useAdminAccess } from "@/lib/adminAccess/client";
import { useToast } from "@/contexts/ToastContext";
import {
  collectSpeakerInviteEmails,
  EVENT_SLUG_REGEX,
  isValidIanaTimezone,
  resolveAudienceMeterUrl,
  slugifyTitle,
  timestampToDate,
  type CommunityEventDoc,
  type CommunityEventStatus,
  type EventRecording,
  type EventScreenshot,
  type EventSpeaker,
} from "@/types/communityEvents";
import type { EventType } from "@/types/content";
import EventMediaUploader from "./EventMediaUploader";
import {
  COMMON_TIMEZONES,
  EVENT_TYPE_OPTIONS,
  extractAdminApiError,
  getAllIanaTimezones,
  getDefaultTimezone,
  haveSameEmailSet,
  isBasicValidEmail,
  mergeSyncedScreenshots,
  parseSpeakerEmailsInput,
} from "./eventAdminUtils";

const MDEditor = dynamic(() => import("@uiw/react-md-editor"), { ssr: false });

interface EventEditorFormProps {
  mode: "create" | "edit";
  event?: CommunityEventDoc;
  onEventUpdated?: (event: CommunityEventDoc) => void;
}

interface InitialSchedule {
  startDate: string;
  startTime: string;
  timezone: string;
}

function getInitialSchedule(event?: CommunityEventDoc): InitialSchedule {
  const tz =
    event?.timezone && isValidIanaTimezone(event.timezone) ? event.timezone : getDefaultTimezone();

  const existingDate = timestampToDate(event?.startAt);
  if (existingDate) {
    try {
      return {
        startDate: formatInTimeZone(existingDate, tz, "yyyy-MM-dd"),
        startTime: formatInTimeZone(existingDate, tz, "HH:mm"),
        timezone: tz,
      };
    } catch {
      // Fallback below
    }
  }

  // Default to tomorrow at 18:00 in the detected timezone for new events
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return {
    startDate: formatInTimeZone(tomorrow, tz, "yyyy-MM-dd"),
    startTime: "18:00",
    timezone: tz,
  };
}

function parseStartDateTime(startDate: string, startTime: string, timezone: string): Date | null {
  if (!startDate || !startTime || !isValidIanaTimezone(timezone)) return null;
  const parsed = fromZonedTime(`${startDate}T${startTime}:00`, timezone);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function createDefaultEventRecording(): EventRecording {
  return { label: "", url: "", isPublic: false };
}

export default function EventEditorForm({ mode, event, onEventUpdated }: EventEditorFormProps) {
  const router = useRouter();
  const toast = useToast();
  const { can } = useAdminAccess();
  const canSave = mode === "create" ? can("events.create") : can("events.update");

  const initialSchedule = useMemo(() => getInitialSchedule(event), [event]);
  const allTimezones = useMemo(() => getAllIanaTimezones(), []);

  // Core details
  const [title, setTitle] = useState(event?.title ?? "");
  const [slug, setSlug] = useState(event?.slug ?? "");
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(mode === "edit");
  const [type, setType] = useState<EventType>(event?.type ?? "webinar");
  const [status, setStatus] = useState<CommunityEventStatus>(event?.status ?? "draft");
  const [isVisible, setIsVisible] = useState(event?.isVisible ?? true);
  const [description, setDescription] = useState(event?.description ?? "");

  // Schedule & location
  const [startDate, setStartDate] = useState(initialSchedule.startDate);
  const [startTime, setStartTime] = useState(initialSchedule.startTime);
  const [timezone, setTimezone] = useState(initialSchedule.timezone);
  const [durationMinutes, setDurationMinutes] = useState<number>(event?.durationMinutes ?? 60);
  const [location, setLocation] = useState(event?.location ?? "Online — Google Meet");

  // Speakers & capacity
  const [speaker, setSpeaker] = useState(event?.speaker ?? "");
  const [speakers, setSpeakers] = useState<EventSpeaker[]>(event?.speakers ?? []);
  const [registrationEnabled, setRegistrationEnabled] = useState(
    event?.registrationEnabled ?? true
  );
  const [unlimitedCapacity, setUnlimitedCapacity] = useState(
    event ? event.capacity === null : false
  );
  const [capacity, setCapacity] = useState<number>(event?.capacity ?? 100);

  // Meet & AudienceMeter
  const [meetLink, setMeetLink] = useState(event?.meetLink ?? "");
  const [speakerEmailsText, setSpeakerEmailsText] = useState(
    (event?.speakerEmails ?? []).join(", ")
  );
  const [audienceMeterPin, setAudienceMeterPin] = useState(event?.audienceMeterPin ?? "");
  const [audienceMeterUrl, setAudienceMeterUrl] = useState(event?.audienceMeterUrl ?? "");

  // Media, Markdown & Recordings
  const [bannerImageUrl, setBannerImageUrl] = useState<string | null>(
    event?.bannerImageUrl ?? null
  );
  const [screenshots, setScreenshots] = useState<EventScreenshot[]>(event?.screenshots ?? []);
  const lastSyncedScreenshotsRef = useRef<EventScreenshot[]>(event?.screenshots ?? []);
  const [bodyMarkdown, setBodyMarkdown] = useState(event?.bodyMarkdown ?? "");
  const [recapSummaryMarkdown, setRecapSummaryMarkdown] = useState(
    event?.recapSummaryMarkdown ?? ""
  );
  const [recordingUrls, setRecordingUrls] = useState<EventRecording[]>(event?.recordingUrls ?? []);

  // UI state
  const [saving, setSaving] = useState(false);
  const [meetLoading, setMeetLoading] = useState(false);
  const [meetError, setMeetError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<"meet" | "audiencemeter" | null>(null);

  // Danger Zone modal states
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelDeleteCalendar, setCancelDeleteCalendar] = useState(
    Boolean(event?.googleCalendarEventId)
  );
  const [cancelSendEmails, setCancelSendEmails] = useState(true);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);

  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteCalendarOnDelete, setDeleteCalendarOnDelete] = useState(true);
  const [deleting, setDeleting] = useState(false);

  const computedStartDate = useMemo(
    () => parseStartDateTime(startDate, startTime, timezone),
    [startDate, startTime, timezone]
  );

  const computedEndDate = useMemo(() => {
    if (!computedStartDate || !Number.isFinite(durationMinutes) || durationMinutes < 5) {
      return null;
    }
    return new Date(computedStartDate.getTime() + durationMinutes * 60_000);
  }, [computedStartDate, durationMinutes]);

  const resolvedAudienceMeter = useMemo(
    () => resolveAudienceMeterUrl(audienceMeterPin, audienceMeterUrl),
    [audienceMeterPin, audienceMeterUrl]
  );
  const safeAudienceMeterUrl = isSafePublicUrl(resolvedAudienceMeter)
    ? resolvedAudienceMeter
    : null;

  const parsedAdditionalSpeakerEmails = useMemo(
    () => parseSpeakerEmailsInput(speakerEmailsText),
    [speakerEmailsText]
  );

  const structuredSpeakerEmails = useMemo(
    () => collectSpeakerInviteEmails({ speakers }),
    [speakers]
  );

  const desiredSpeakerInviteEmails = useMemo(
    () =>
      collectSpeakerInviteEmails({
        speakers,
        speakerEmails: parsedAdditionalSpeakerEmails.valid,
        excludeEmail: event?.hostCalendarEmail,
      }),
    [speakers, parsedAdditionalSpeakerEmails.valid, event?.hostCalendarEmail]
  );

  const calendarInvitedEmails = useMemo(
    () => event?.calendarInvitedEmails ?? [],
    [event?.calendarInvitedEmails]
  );

  const hasUnsyncedSpeakerInvites = useMemo(
    () =>
      Boolean(event?.googleCalendarEventId) &&
      !haveSameEmailSet(desiredSpeakerInviteEmails, calendarInvitedEmails),
    [event?.googleCalendarEventId, desiredSpeakerInviteEmails, calendarInvitedEmails]
  );

  const scheduleWillResetReminders = useMemo(() => {
    if (mode !== "edit" || !event || event.status !== "published" || !computedStartDate) {
      return false;
    }
    const prevStart = timestampToDate(event.startAt);
    if (!prevStart) return false;
    return Math.abs(computedStartDate.getTime() - prevStart.getTime()) > 60 * 60 * 1000;
  }, [mode, event, computedStartDate]);

  const handleTitleChange = (nextTitle: string) => {
    setTitle(nextTitle);
    if (mode === "create" && !slugManuallyEdited) {
      setSlug(slugifyTitle(nextTitle));
    }
  };

  const handleCopyText = async (value: string, key: "meet" | "audiencemeter") => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast.success("Copied to clipboard");
      setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 2000);
    } catch {
      toast.error("Failed to copy to clipboard");
    }
  };

  const handleEventSynced = (updated: CommunityEventDoc) => {
    const prevServerScreenshots = lastSyncedScreenshotsRef.current;
    const nextServerScreenshots = updated.screenshots ?? [];
    lastSyncedScreenshotsRef.current = nextServerScreenshots;

    setBannerImageUrl(updated.bannerImageUrl ?? null);
    setScreenshots((prev) =>
      mergeSyncedScreenshots(prev, prevServerScreenshots, nextServerScreenshots)
    );
    setMeetLink(updated.meetLink ?? "");
    setStatus(updated.status);
    setRegistrationEnabled(updated.registrationEnabled);
    onEventUpdated?.(updated);
  };

  const handleInsertIntoRecap = (snippet: string) => {
    setRecapSummaryMarkdown((prev) => {
      const trimmed = prev.trimEnd();
      return trimmed ? `${trimmed}\n\n${snippet}\n` : `${snippet}\n`;
    });
  };

  const validateAndBuildPayload = (): Record<string, unknown> | null => {
    const trimmedTitle = title.trim();
    const trimmedSlug = slug.trim();

    if (!trimmedTitle) {
      toast.error("Title is required.");
      return null;
    }
    if (!EVENT_SLUG_REGEX.test(trimmedSlug)) {
      toast.error("Slug must use lowercase letters, numbers, and single hyphens only.");
      return null;
    }
    if (!isValidIanaTimezone(timezone)) {
      toast.error("Please select a valid IANA timezone.");
      return null;
    }
    if (!computedStartDate || !computedEndDate) {
      toast.error("Please enter a valid start date, start time, and duration (at least 5 min).");
      return null;
    }
    if (!unlimitedCapacity && (!Number.isInteger(capacity) || capacity < 1 || capacity > 100000)) {
      toast.error("Capacity must be between 1 and 100,000 (or enable Unlimited).");
      return null;
    }

    const sanitizedSpeakers: EventSpeaker[] = [];
    for (let i = 0; i < speakers.length; i++) {
      const item = speakers[i];
      const name = item.name.trim();
      if (!name) {
        toast.error(`Speaker #${i + 1} needs a name (or remove the empty row).`);
        return null;
      }
      const trimmedEmail = item.email?.trim() ?? "";
      if (trimmedEmail && !isBasicValidEmail(trimmedEmail)) {
        toast.error(`Speaker #${i + 1} has an invalid email address: ${trimmedEmail}`);
        return null;
      }
      sanitizedSpeakers.push({
        name,
        ...(item.role?.trim() ? { role: item.role.trim() } : {}),
        ...(trimmedEmail ? { email: trimmedEmail.toLowerCase() } : {}),
        ...(item.avatarUrl?.trim() ? { avatarUrl: item.avatarUrl.trim() } : {}),
        ...(item.profileUrl?.trim() ? { profileUrl: item.profileUrl.trim() } : {}),
      });
    }

    if (parsedAdditionalSpeakerEmails.invalid.length > 0) {
      toast.error(
        `Invalid speaker calendar invite email: ${parsedAdditionalSpeakerEmails.invalid[0]}`
      );
      return null;
    }

    const sanitizedRecordings: EventRecording[] = [];
    for (let i = 0; i < recordingUrls.length; i++) {
      const item = recordingUrls[i];
      const label = item.label.trim();
      const url = item.url.trim();
      if (!label || !url) {
        toast.error(`Recording #${i + 1} needs both a label and URL (or remove the empty row).`);
        return null;
      }
      sanitizedRecordings.push({ label, url, isPublic: item.isPublic !== false });
    }

    const payload: Record<string, unknown> = {
      title: trimmedTitle,
      slug: trimmedSlug,
      description: description.trim(),
      type,
      isVisible,
      startAt: computedStartDate.toISOString(),
      endAt: computedEndDate.toISOString(),
      timezone,
      durationMinutes,
      location: location.trim() || null,
      speaker: speaker.trim() || null,
      speakers: sanitizedSpeakers,
      speakerEmails: parsedAdditionalSpeakerEmails.valid,
      bodyMarkdown,
      recapSummaryMarkdown: recapSummaryMarkdown.trim() ? recapSummaryMarkdown : null,
      recordingUrls: sanitizedRecordings,
      meetLink: meetLink.trim() || null,
      registrationEnabled,
      capacity: unlimitedCapacity ? null : capacity,
      audienceMeterPin: audienceMeterPin.trim() || null,
      audienceMeterUrl: audienceMeterUrl.trim() || null,
    };

    if (mode === "create") {
      payload.status = status === "cancelled" ? "draft" : status;
    } else if (!(status === "cancelled" && event?.status !== "cancelled")) {
      payload.status = status;
    }

    if (mode === "edit") {
      payload.screenshots = screenshots.map((shot) => ({
        ...shot,
        ...(shot.caption?.trim() ? { caption: shot.caption.trim() } : { caption: undefined }),
      }));
    }

    return payload;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;

    const payload = validateAndBuildPayload();
    if (!payload) return;

    setSaving(true);
    try {
      if (mode === "create") {
        const res = await adminFetch("/api/admin/events", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          toast.error(await extractAdminApiError(res, "Failed to create event"));
          return;
        }
        const data = (await res.json()) as { event: CommunityEventDoc };
        toast.success("Event created!");
        router.push(`/admin/events/manage/${data.event.id}`);
        return;
      }

      if (!event) return;
      const res = await adminFetch(`/api/admin/events/${event.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        toast.error(await extractAdminApiError(res, "Failed to save event changes"));
        return;
      }

      const data = (await res.json()) as {
        event: CommunityEventDoc;
        remindersReset?: boolean;
      };
      handleEventSynced(data.event);
      const nextDesired = collectSpeakerInviteEmails({
        speakers: data.event.speakers,
        speakerEmails: data.event.speakerEmails,
        excludeEmail: data.event.hostCalendarEmail,
      });
      const pendingSpeakerSync =
        Boolean(data.event.googleCalendarEventId) &&
        !haveSameEmailSet(nextDesired, data.event.calendarInvitedEmails ?? []);

      if (data.remindersReset) {
        toast.success("Event updated! 24h & 1h reminder checkpoints reset for the new schedule.");
      } else if (pendingSpeakerSync) {
        toast.success(
          "Event saved! Click 'Sync changes to Calendar & Send Speaker Invites' to send invites to updated speakers."
        );
      } else {
        toast.success("Event saved!");
      }
    } catch {
      toast.error("Network error saving event.");
    } finally {
      setSaving(false);
    }
  };

  const handleMeetAction = async (action: "create" | "sync") => {
    if (!event || !can("events.update")) return;

    const payload = validateAndBuildPayload();
    if (!payload) return;

    setMeetLoading(true);
    setMeetError(null);

    try {
      // Save latest form details first so Calendar receives the current title/time/timezone
      const patchRes = await adminFetch(`/api/admin/events/${event.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!patchRes.ok) {
        toast.error(
          await extractAdminApiError(patchRes, "Failed to save details before Calendar sync")
        );
        return;
      }
      const patchData = (await patchRes.json()) as { event: CommunityEventDoc };
      handleEventSynced(patchData.event);

      const meetRes = await adminFetch(`/api/admin/events/${event.id}/meet`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });

      if (!meetRes.ok) {
        const message = await extractAdminApiError(
          meetRes,
          "Could not process Google Meet / Calendar action"
        );
        setMeetError(message);
        toast.error(message);
        return;
      }

      const meetData = (await meetRes.json()) as {
        event: CommunityEventDoc;
        calendarEventId: string | null;
        meetLink: string | null;
        invitedSpeakerEmails?: string[];
      };
      const prevInvitedCount = (event.calendarInvitedEmails ?? []).length;
      const invitedCount = (
        meetData.invitedSpeakerEmails ??
        meetData.event.calendarInvitedEmails ??
        []
      ).length;
      handleEventSynced(meetData.event);
      if (action === "create") {
        toast.success(
          invitedCount > 0
            ? `Google Meet & Calendar event created! Calendar invite sent to ${invitedCount} speaker${invitedCount === 1 ? "" : "s"}.`
            : "Google Meet & Calendar event created!"
        );
      } else if (invitedCount > 0) {
        toast.success(
          `Changes synced to Google Calendar and invite updated for ${invitedCount} speaker${invitedCount === 1 ? "" : "s"}!`
        );
      } else if (prevInvitedCount > 0) {
        toast.success("Changes synced to Google Calendar and speaker invites updated!");
      } else {
        toast.success("Changes synced to Google Calendar!");
      }
    } catch {
      setMeetError("Network error communicating with Google Calendar endpoint.");
      toast.error("Network error processing Meet action.");
    } finally {
      setMeetLoading(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!event || !can("events.cancel")) return;
    setCancelling(true);
    try {
      const res = await adminFetch(`/api/admin/events/${event.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deleteCalendarEvent: cancelDeleteCalendar,
          sendCancellationEmail: cancelSendEmails,
          ...(cancelReason.trim() ? { reason: cancelReason.trim() } : {}),
        }),
      });
      if (!res.ok) {
        toast.error(await extractAdminApiError(res, "Failed to cancel event"));
        return;
      }

      const data = (await res.json()) as {
        event: CommunityEventDoc;
        calendarDeleted: boolean;
        emailResult: { sent: number; failed: number } | null;
      };
      handleEventSynced(data.event);
      setShowCancelModal(false);
      const emailSummary = data.emailResult
        ? ` Sent ${data.emailResult.sent} cancellation email${data.emailResult.sent === 1 ? "" : "s"}.`
        : "";
      toast.success(`Event cancelled.${emailSummary}`);
    } catch {
      toast.error("Network error cancelling event.");
    } finally {
      setCancelling(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!event || !can("events.delete")) return;
    setDeleting(true);
    try {
      const query = deleteCalendarOnDelete ? "" : "?deleteCalendarEvent=false";
      const res = await adminFetch(`/api/admin/events/${event.id}${query}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        toast.error(await extractAdminApiError(res, "Failed to delete event"));
        return;
      }
      setShowDeleteModal(false);
      toast.success("Event permanently deleted");
      router.push("/admin/events");
    } catch {
      toast.error("Network error deleting event.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {event?.status === "cancelled" && (
        <div role="alert" className="alert alert-error">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <span>
            This event is cancelled. Registration is closed and automated reminders are disabled.
          </span>
        </div>
      )}

      {/* Core Details */}
      <div className="card bg-base-200 border border-base-300">
        <div className="card-body space-y-4">
          <h3 className="card-title text-base">Event Details</h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="form-control">
              <label className="label pb-1" htmlFor="event-title">
                <span className="label-text font-medium">
                  Title <span className="text-error">*</span>
                </span>
              </label>
              <input
                id="event-title"
                type="text"
                required
                maxLength={200}
                className="input input-bordered w-full"
                placeholder="Building Production AI Agents with ADK"
                value={title}
                onChange={(e) => handleTitleChange(e.target.value)}
              />
            </div>

            <div className="form-control">
              <label className="label pb-1" htmlFor="event-slug">
                <span className="label-text font-medium">
                  URL Slug <span className="text-error">*</span>
                </span>
                {mode === "create" && slugManuallyEdited && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => {
                      setSlugManuallyEdited(false);
                      setSlug(slugifyTitle(title));
                    }}
                  >
                    Auto from title
                  </button>
                )}
              </label>
              <input
                id="event-slug"
                type="text"
                required
                maxLength={120}
                className="input input-bordered font-mono text-sm w-full"
                placeholder="building-ai-agents-with-adk"
                value={slug}
                onChange={(e) => {
                  setSlugManuallyEdited(true);
                  setSlug(e.target.value.toLowerCase());
                }}
              />
              <span className="text-xs text-base-content/50 mt-1 font-mono">
                Public path: /events/{slug || "..."}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="form-control">
              <label className="label pb-1" htmlFor="event-type">
                <span className="label-text font-medium">Event Type</span>
              </label>
              <select
                id="event-type"
                className="select select-bordered w-full"
                value={type}
                onChange={(e) => setType(e.target.value as EventType)}
              >
                {EVENT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-control">
              <label className="label pb-1" htmlFor="event-status">
                <span className="label-text font-medium">Status</span>
              </label>
              <select
                id="event-status"
                className="select select-bordered w-full"
                value={status}
                onChange={(e) => setStatus(e.target.value as CommunityEventStatus)}
              >
                <option value="draft">Draft (hidden from public)</option>
                <option value="published">Published</option>
                <option value="completed">Completed (shows recap)</option>
                {event?.status === "cancelled" && <option value="cancelled">Cancelled</option>}
              </select>
              {mode === "edit" && event?.status !== "cancelled" && (
                <span className="text-[11px] text-base-content/50 mt-1">
                  To cancel an event, use the Danger Zone below.
                </span>
              )}
            </div>

            <div className="form-control justify-center pt-4">
              <label className="label cursor-pointer justify-start gap-3">
                <input
                  type="checkbox"
                  className="toggle toggle-primary"
                  checked={isVisible}
                  onChange={(e) => setIsVisible(e.target.checked)}
                />
                <div>
                  <span className="label-text font-medium block">Visible in Directory</span>
                  <span className="text-xs text-base-content/50">
                    Show on public /events page when published
                  </span>
                </div>
              </label>
            </div>
          </div>

          <div className="form-control">
            <label className="label pb-1" htmlFor="event-description">
              <span className="label-text font-medium">Short Summary</span>
              <span className="label-text-alt text-base-content/50">{description.length}/1000</span>
            </label>
            <textarea
              id="event-description"
              rows={3}
              maxLength={1000}
              className="textarea textarea-bordered w-full"
              placeholder="Concise summary shown on event cards, calendar invites, and SEO previews..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* Schedule & Location */}
      <div className="card bg-base-200 border border-base-300">
        <div className="card-body space-y-4">
          <h3 className="card-title text-base">Schedule &amp; Timezone</h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="form-control">
              <label className="label pb-1" htmlFor="event-start-date">
                <span className="label-text font-medium">Start Date</span>
              </label>
              <input
                id="event-start-date"
                type="date"
                required
                className="input input-bordered w-full"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>

            <div className="form-control">
              <label className="label pb-1" htmlFor="event-start-time">
                <span className="label-text font-medium">Start Time</span>
              </label>
              <input
                id="event-start-time"
                type="time"
                required
                className="input input-bordered w-full"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </div>

            <div className="form-control">
              <label className="label pb-1" htmlFor="event-duration">
                <span className="label-text font-medium">Duration (minutes)</span>
              </label>
              <input
                id="event-duration"
                type="number"
                required
                min={5}
                max={1440}
                className="input input-bordered w-full"
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value) || 60)}
              />
              <div className="flex gap-1 mt-1.5">
                {[30, 45, 60, 90].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`btn btn-xs ${
                      durationMinutes === preset ? "btn-primary" : "btn-ghost"
                    }`}
                    onClick={() => setDurationMinutes(preset)}
                  >
                    {preset}m
                  </button>
                ))}
              </div>
            </div>

            <div className="form-control">
              <label className="label pb-1" htmlFor="event-timezone">
                <span className="label-text font-medium">IANA Timezone</span>
              </label>
              <select
                id="event-timezone"
                className="select select-bordered w-full"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
              >
                <optgroup label="Common Timezones">
                  {COMMON_TIMEZONES.map((tz) => (
                    <option key={`common-${tz}`} value={tz}>
                      {tz}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="All IANA Timezones">
                  {allTimezones.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>
          </div>

          {computedStartDate && computedEndDate && (
            <div className="text-xs text-base-content/70 bg-base-100/60 border border-base-300 rounded-lg px-3 py-2 flex flex-wrap gap-x-4 gap-y-1">
              <span>
                <strong>Event time:</strong>{" "}
                {formatInTimeZone(computedStartDate, timezone, "EEE, MMM d, yyyy h:mm a")} –{" "}
                {formatInTimeZone(computedEndDate, timezone, "h:mm a zzz")}
              </span>
              <span>
                <strong>UTC:</strong>{" "}
                {formatInTimeZone(computedStartDate, "UTC", "yyyy-MM-dd HH:mm")} UTC
              </span>
            </div>
          )}

          {scheduleWillResetReminders && (
            <div className="alert alert-warning py-2 text-xs">
              <span>
                Start time changed by more than 60 minutes. Saving will reset 24h &amp; 1h reminder
                checkpoints so registrants get updated reminders.
              </span>
            </div>
          )}

          <div className="form-control">
            <label className="label pb-1" htmlFor="event-location">
              <span className="label-text font-medium">Location Display</span>
            </label>
            <input
              id="event-location"
              type="text"
              maxLength={300}
              className="input input-bordered w-full"
              placeholder="Online — Google Meet"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* Speakers & Registration */}
      <div className="card bg-base-200 border border-base-300">
        <div className="card-body space-y-5">
          <h3 className="card-title text-base">Speakers &amp; Registration</h3>

          <div className="form-control">
            <label className="label pb-1" htmlFor="event-speaker-display">
              <span className="label-text font-medium">Speaker Display String</span>
              <span className="label-text-alt text-base-content/50">
                Shown on cards &amp; emails
              </span>
            </label>
            <input
              id="event-speaker-display"
              type="text"
              maxLength={200}
              className="input input-bordered w-full"
              placeholder="Muhammad Ahsan Ayaz"
              value={speaker}
              onChange={(e) => setSpeaker(e.target.value)}
            />
          </div>

          {/* Structured Speakers */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="text-sm font-medium block">
                  Structured Speakers ({speakers.length})
                </span>
                <span className="text-xs text-base-content/50">
                  Speaker emails stay private (never shown publicly) and are automatically invited
                  on Google Calendar.
                </span>
              </div>
              <button
                type="button"
                className="btn btn-outline btn-xs gap-1 shrink-0"
                onClick={() => setSpeakers((prev) => [...prev, { name: "", role: "", email: "" }])}
              >
                <Plus className="w-3.5 h-3.5" />
                Add Speaker
              </button>
            </div>

            {speakers.map((item, idx) => (
              <div
                key={idx}
                className="space-y-2 p-3 rounded-lg bg-base-100 border border-base-300"
              >
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-start">
                  <input
                    type="text"
                    className="input input-bordered input-sm md:col-span-4"
                    placeholder="Speaker name *"
                    value={item.name}
                    onChange={(e) =>
                      setSpeakers((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s))
                      )
                    }
                  />
                  <input
                    type="text"
                    className="input input-bordered input-sm md:col-span-3"
                    placeholder="Role / Title"
                    value={item.role ?? ""}
                    onChange={(e) =>
                      setSpeakers((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, role: e.target.value } : s))
                      )
                    }
                  />
                  <input
                    type="email"
                    className="input input-bordered input-sm md:col-span-4"
                    placeholder="Email (private, for Calendar invite)"
                    aria-label={`Speaker #${idx + 1} email`}
                    value={item.email ?? ""}
                    onChange={(e) =>
                      setSpeakers((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, email: e.target.value } : s))
                      )
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm text-error md:col-span-1"
                    aria-label="Remove speaker"
                    onClick={() => setSpeakers((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <input
                    type="url"
                    className="input input-bordered input-sm"
                    placeholder="Profile URL (optional)"
                    value={item.profileUrl ?? ""}
                    onChange={(e) =>
                      setSpeakers((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, profileUrl: e.target.value } : s))
                      )
                    }
                  />
                  <input
                    type="url"
                    className="input input-bordered input-sm"
                    placeholder="Avatar URL (optional)"
                    value={item.avatarUrl ?? ""}
                    onChange={(e) =>
                      setSpeakers((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, avatarUrl: e.target.value } : s))
                      )
                    }
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="divider my-0" />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
            <div className="space-y-1.5">
              <label className="label cursor-pointer justify-start gap-3">
                <input
                  type="checkbox"
                  className="toggle toggle-primary"
                  checked={registrationEnabled}
                  onChange={(e) => setRegistrationEnabled(e.target.checked)}
                />
                <span className="label-text font-medium">Registration Open</span>
              </label>
              <p className="text-xs text-base-content/60 pl-1">
                v1 webinars are online-only: registration is open to everyone without sign-in and
                tracks RSVP status and Meet attendance.
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-4">
                <label className="text-sm font-medium" htmlFor="event-capacity">
                  Capacity
                </label>
                <label className="label cursor-pointer gap-2 py-0">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm checkbox-primary"
                    checked={unlimitedCapacity}
                    onChange={(e) => setUnlimitedCapacity(e.target.checked)}
                  />
                  <span className="label-text text-xs">Unlimited capacity</span>
                </label>
              </div>
              <input
                id="event-capacity"
                type="number"
                min={1}
                max={100000}
                disabled={unlimitedCapacity}
                className="input input-bordered w-full"
                value={unlimitedCapacity ? "" : capacity}
                placeholder={unlimitedCapacity ? "Unlimited" : "100"}
                onChange={(e) => setCapacity(Number(e.target.value) || 1)}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Google Meet & AudienceMeter Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Google Meet Panel */}
        <div className="card bg-base-200 border border-base-300">
          <div className="card-body space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="card-title text-base gap-2">
                <Video className="w-4 h-4 text-primary" />
                Google Meet &amp; Calendar
              </h3>
              {mode === "edit" && (
                <span
                  className={`badge badge-sm ${
                    event?.googleCalendarEventId ? "badge-success" : "badge-ghost"
                  }`}
                >
                  {event?.googleCalendarEventId ? "Calendar Linked" : "Not Linked"}
                </span>
              )}
            </div>

            {meetError && (
              <div role="alert" className="alert alert-warning text-xs py-2">
                <span>{meetError}</span>
              </div>
            )}

            <div className="form-control">
              <label className="label pb-1" htmlFor="event-meet-link">
                <span className="label-text font-medium">Meet Link</span>
              </label>
              <div className="flex gap-2">
                <input
                  id="event-meet-link"
                  type="url"
                  className="input input-bordered input-sm font-mono flex-1"
                  placeholder="https://meet.google.com/xxx-xxxx-xxx"
                  value={meetLink}
                  onChange={(e) => setMeetLink(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-outline btn-sm gap-1"
                  disabled={!meetLink.trim()}
                  onClick={() => void handleCopyText(meetLink.trim(), "meet")}
                >
                  {copiedKey === "meet" ? (
                    <Check className="w-3.5 h-3.5 text-success" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  Copy
                </button>
              </div>
            </div>

            {/* Speaker Calendar Invite Emails (always visible in create & edit modes) */}
            <div className="space-y-2">
              <div className="form-control">
                <label className="label pb-1" htmlFor="speaker-calendar-emails">
                  <span className="label-text text-xs font-medium">
                    Additional Speaker / Co-host Calendar Invite Emails (optional, comma-separated)
                  </span>
                </label>
                <input
                  id="speaker-calendar-emails"
                  type="text"
                  className="input input-bordered input-sm w-full"
                  placeholder="speaker@example.com, cohost@example.com"
                  value={speakerEmailsText}
                  onChange={(e) => setSpeakerEmailsText(e.target.value)}
                />
              </div>

              {structuredSpeakerEmails.length > 0 && (
                <div className="text-xs text-base-content/70 flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">From Structured Speakers:</span>
                  {structuredSpeakerEmails.map((email) => (
                    <span key={email} className="badge badge-outline badge-xs font-mono">
                      {email}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {mode === "edit" && event ? (
              <div className="space-y-3">
                {event.googleCalendarEventId ? (
                  <>
                    <div className="text-xs text-base-content/60 bg-base-100/60 rounded-lg p-2.5 space-y-1.5">
                      <div>
                        <strong>Calendar Event ID:</strong>{" "}
                        <span className="font-mono break-all">{event.googleCalendarEventId}</span>
                      </div>
                      {event.hostCalendarEmail && (
                        <div>
                          <strong>Host Calendar:</strong> {event.hostCalendarEmail}
                        </div>
                      )}
                      <div>
                        <strong>Invited Speakers on Calendar:</strong>{" "}
                        {calendarInvitedEmails.length > 0 ? (
                          <span className="inline-flex flex-wrap gap-1 align-middle ml-1">
                            {calendarInvitedEmails.map((email) => (
                              <span
                                key={email}
                                className="badge badge-success badge-outline badge-xs font-mono"
                              >
                                {email}
                              </span>
                            ))}
                          </span>
                        ) : (
                          <span>Host only (no speakers invited yet)</span>
                        )}
                      </div>
                    </div>

                    {hasUnsyncedSpeakerInvites && (
                      <div role="status" className="alert alert-info text-xs py-2">
                        <span>
                          Speaker invite list has unsynced changes. Click below to update Google
                          Calendar and send invites.
                        </span>
                      </div>
                    )}

                    <button
                      type="button"
                      className={`btn btn-sm w-full gap-2 ${
                        hasUnsyncedSpeakerInvites ? "btn-primary" : "btn-outline"
                      }`}
                      disabled={meetLoading || !canSave}
                      onClick={() => void handleMeetAction("sync")}
                    >
                      {meetLoading ? (
                        <span className="loading loading-spinner loading-xs" />
                      ) : (
                        <RefreshCw className="w-4 h-4" />
                      )}
                      {desiredSpeakerInviteEmails.length > 0 || hasUnsyncedSpeakerInvites
                        ? "Sync changes to Calendar & Send Speaker Invites"
                        : "Sync changes to Calendar"}
                    </button>
                  </>
                ) : (
                  <>
                    {desiredSpeakerInviteEmails.length > 0 && (
                      <p className="text-xs text-base-content/70">
                        Will send Google Calendar invites to{" "}
                        <strong>{desiredSpeakerInviteEmails.length}</strong>{" "}
                        {desiredSpeakerInviteEmails.length === 1 ? "speaker" : "speakers"}:{" "}
                        <span className="font-mono">{desiredSpeakerInviteEmails.join(", ")}</span>
                      </p>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary btn-sm w-full gap-2"
                      disabled={meetLoading || !canSave}
                      onClick={() => void handleMeetAction("create")}
                    >
                      {meetLoading ? (
                        <span className="loading loading-spinner loading-xs" />
                      ) : (
                        <CalendarPlus className="w-4 h-4" />
                      )}
                      Generate Google Meet &amp; Calendar Event
                    </button>
                  </>
                )}
              </div>
            ) : (
              <p className="text-xs text-base-content/60">
                Save the event first to automatically create a Google Calendar event, Meet link, and
                send speaker calendar invites, or enter an existing Meet URL manually above.
              </p>
            )}
          </div>
        </div>

        {/* AudienceMeter Panel */}
        <div className="card bg-base-200 border border-base-300">
          <div className="card-body space-y-4">
            <h3 className="card-title text-base">AudienceMeter Feedback</h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="form-control">
                <label className="label pb-1" htmlFor="audiencemeter-pin">
                  <span className="label-text font-medium">Session PIN</span>
                </label>
                <input
                  id="audiencemeter-pin"
                  type="text"
                  maxLength={64}
                  className="input input-bordered input-sm font-mono w-full"
                  placeholder="123456"
                  value={audienceMeterPin}
                  onChange={(e) => setAudienceMeterPin(e.target.value)}
                />
              </div>

              <div className="form-control">
                <label className="label pb-1" htmlFor="audiencemeter-url">
                  <span className="label-text font-medium">Custom URL (optional)</span>
                </label>
                <input
                  id="audiencemeter-url"
                  type="url"
                  className="input input-bordered input-sm w-full"
                  placeholder="https://app.audiencemeter.pro/s/..."
                  value={audienceMeterUrl}
                  onChange={(e) => setAudienceMeterUrl(e.target.value)}
                />
              </div>
            </div>

            <div className="rounded-lg bg-base-100 border border-base-300 p-3 space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-base-content/50">
                Resolved Feedback Link
              </div>
              <div className="font-mono text-xs break-all text-base-content/80">
                {resolvedAudienceMeter ??
                  "Enter a Session PIN (resolves to https://app.audiencemeter.pro/s/<pin>) or full URL."}
              </div>
              <div className="flex gap-2 pt-1">
                {safeAudienceMeterUrl ? (
                  <a
                    href={safeAudienceMeterUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-primary btn-xs gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open link
                  </a>
                ) : (
                  <button type="button" className="btn btn-primary btn-xs gap-1.5" disabled>
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open link
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-outline btn-xs gap-1"
                  disabled={!resolvedAudienceMeter}
                  onClick={() => {
                    if (resolvedAudienceMeter) {
                      void handleCopyText(resolvedAudienceMeter, "audiencemeter");
                    }
                  }}
                >
                  {copiedKey === "audiencemeter" ? (
                    <Check className="w-3.5 h-3.5 text-success" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  Copy
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Media Uploader */}
      <EventMediaUploader
        eventId={event?.id ?? null}
        bannerImageUrl={bannerImageUrl}
        screenshots={screenshots}
        serverScreenshots={event?.screenshots ?? []}
        canEdit={can("events.update")}
        onEventSynced={handleEventSynced}
        onScreenshotsChange={setScreenshots}
        onInsertIntoRecap={handleInsertIntoRecap}
      />

      {/* Event Description & Post-Event Recap Markdown */}
      <div className="card bg-base-200 border border-base-300">
        <div className="card-body space-y-6">
          <div className="form-control w-full">
            <label className="label pb-1">
              <span className="label-text font-semibold text-base">
                Event Description (Markdown)
              </span>
              <span className="label-text-alt text-base-content/50">
                Agenda, prerequisites, and full details
              </span>
            </label>
            <div data-color-mode="dark" className="w-full rounded-lg overflow-hidden">
              <MDEditor
                value={bodyMarkdown}
                onChange={(val) => setBodyMarkdown(val ?? "")}
                height={320}
                preview="live"
              />
            </div>
          </div>

          <div className="form-control w-full">
            <label className="label pb-1">
              <span className="label-text font-semibold text-base">
                Post-Event Recap / Google Meet AI Summary
              </span>
              <span className="label-text-alt text-base-content/50">
                Shown publicly when status is Completed
              </span>
            </label>
            <div data-color-mode="dark" className="w-full rounded-lg overflow-hidden">
              <MDEditor
                value={recapSummaryMarkdown}
                onChange={(val) => setRecapSummaryMarkdown(val ?? "")}
                height={320}
                preview="live"
              />
            </div>
          </div>

          {/* Recording Links */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-sm font-semibold">Recording Links</span>
                <p className="text-xs text-base-content/50">
                  Included in recap emails (send manually from the Emails tab). New links default to
                  Email only (hidden from the public event page); switch to Public to display a
                  recording on the public event page.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-outline btn-xs gap-1"
                onClick={() => setRecordingUrls((prev) => [...prev, createDefaultEventRecording()])}
              >
                <Plus className="w-3.5 h-3.5" />
                Add Recording Link
              </button>
            </div>

            {recordingUrls.map((rec, idx) => {
              const isPublic = rec.isPublic !== false;
              return (
                <div key={idx} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                  <input
                    type="text"
                    className="input input-bordered input-sm md:col-span-4"
                    placeholder="Label (e.g. Full Session Recording)"
                    value={rec.label}
                    onChange={(e) =>
                      setRecordingUrls((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, label: e.target.value } : item
                        )
                      )
                    }
                  />
                  <input
                    type="url"
                    className="input input-bordered input-sm md:col-span-4"
                    placeholder="https://youtube.com/watch?v=..."
                    value={rec.url}
                    onChange={(e) =>
                      setRecordingUrls((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, url: e.target.value } : item))
                      )
                    }
                  />
                  <div
                    role="group"
                    aria-label={`Visibility for recording ${idx + 1}`}
                    className="join border border-base-300 rounded-md bg-base-100 p-0.5 md:col-span-3"
                  >
                    <button
                      type="button"
                      className={`btn btn-xs join-item flex-1 border-0 ${
                        !isPublic ? "btn-primary" : "btn-ghost text-base-content/60"
                      }`}
                      aria-pressed={!isPublic}
                      title="Email-only: hidden from the public event page, included in recap emails"
                      onClick={() =>
                        setRecordingUrls((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, isPublic: false } : item))
                        )
                      }
                    >
                      Email only
                    </button>
                    <button
                      type="button"
                      className={`btn btn-xs join-item flex-1 border-0 ${
                        isPublic ? "btn-primary" : "btn-ghost text-base-content/60"
                      }`}
                      aria-pressed={isPublic}
                      title="Public: shown on the public event page and included in recap emails"
                      onClick={() =>
                        setRecordingUrls((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, isPublic: true } : item))
                        )
                      }
                    >
                      Public
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm text-error md:col-span-1"
                    aria-label="Remove recording link"
                    onClick={() => setRecordingUrls((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Save Action Bar */}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <button type="submit" className="btn btn-primary gap-2" disabled={saving || !canSave}>
          {saving ? (
            <span className="loading loading-spinner loading-sm" />
          ) : (
            <Save className="w-4 h-4" />
          )}
          {mode === "create" ? "Create Event" : "Save Changes"}
        </button>
      </div>

      {/* Danger Zone (Edit mode only, admin-gated) */}
      {mode === "edit" && event && (
        <div className="card bg-error/5 border border-error/30">
          <div className="card-body space-y-4">
            <div>
              <h3 className="card-title text-base text-error">Danger Zone</h3>
              <p className="text-xs text-base-content/70 mt-0.5">
                Cancelling closes registration and optionally notifies registrants. Deleting
                permanently removes the event, all registrations, and uploaded Storage media.
              </p>
            </div>

            <div className="flex flex-wrap gap-3">
              <AdminActionButton
                action="events.cancel"
                className="btn btn-outline btn-warning btn-sm"
                disabled={event.status === "cancelled"}
                onClick={() => {
                  if (!can("events.cancel")) return;
                  setCancelDeleteCalendar(Boolean(event.googleCalendarEventId));
                  setShowCancelModal(true);
                }}
              >
                {event.status === "cancelled" ? "Already Cancelled" : "Cancel Event"}
              </AdminActionButton>

              <AdminActionButton
                action="events.delete"
                className="btn btn-outline btn-error btn-sm"
                onClick={() => {
                  if (!can("events.delete")) return;
                  setDeleteCalendarOnDelete(Boolean(event.googleCalendarEventId));
                  setShowDeleteModal(true);
                }}
              >
                Delete Event
              </AdminActionButton>
            </div>
          </div>
        </div>
      )}

      {/* Cancel Event Modal */}
      {showCancelModal && event && (
        <dialog className="modal modal-open" aria-modal="true" aria-labelledby="cancel-event-title">
          <div className="modal-box max-w-md space-y-4">
            <h3 id="cancel-event-title" className="font-bold text-lg text-warning">
              Cancel Event?
            </h3>
            <p className="text-sm text-base-content/70">
              This will mark <strong>{event.title}</strong> as cancelled and close registration.
            </p>

            <div className="space-y-3">
              {event.googleCalendarEventId && (
                <label className="label cursor-pointer justify-start gap-3 py-1">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm checkbox-warning"
                    checked={cancelDeleteCalendar}
                    onChange={(e) => setCancelDeleteCalendar(e.target.checked)}
                  />
                  <span className="label-text text-sm">Delete linked Google Calendar event</span>
                </label>
              )}

              <label className="label cursor-pointer justify-start gap-3 py-1">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm checkbox-warning"
                  checked={cancelSendEmails}
                  onChange={(e) => setCancelSendEmails(e.target.checked)}
                />
                <span className="label-text text-sm">
                  Send cancellation email to non-declined registrants
                </span>
              </label>

              <div className="form-control">
                <label className="label pb-1" htmlFor="cancel-reason">
                  <span className="label-text text-sm">Cancellation Reason (optional)</span>
                </label>
                <textarea
                  id="cancel-reason"
                  rows={3}
                  maxLength={1000}
                  className="textarea textarea-bordered w-full text-sm"
                  placeholder="e.g. Speaker had an unexpected conflict; we'll announce a new date soon."
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                />
              </div>
            </div>

            <div className="modal-action">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={cancelling}
                onClick={() => setShowCancelModal(false)}
              >
                Keep Event
              </button>
              <button
                type="button"
                className="btn btn-warning btn-sm"
                disabled={cancelling}
                onClick={() => void handleConfirmCancel()}
              >
                {cancelling && <span className="loading loading-spinner loading-xs" />}
                Confirm Cancellation
              </button>
            </div>
          </div>
          <div
            className="modal-backdrop"
            onClick={() => !cancelling && setShowCancelModal(false)}
          />
        </dialog>
      )}

      {/* Delete Event Modal */}
      {showDeleteModal && event && (
        <dialog className="modal modal-open" aria-modal="true" aria-labelledby="delete-event-title">
          <div className="modal-box max-w-md space-y-4">
            <h3 id="delete-event-title" className="font-bold text-lg text-error">
              Permanently Delete Event?
            </h3>
            <p className="text-sm text-base-content/70">
              This action cannot be undone. It will permanently delete{" "}
              <strong>{event.title}</strong>, all {event.registrationCount} registration records,
              and all uploaded Storage media.
            </p>

            {event.googleCalendarEventId && (
              <label className="label cursor-pointer justify-start gap-3 py-1">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm checkbox-error"
                  checked={deleteCalendarOnDelete}
                  onChange={(e) => setDeleteCalendarOnDelete(e.target.checked)}
                />
                <span className="label-text text-sm">Also delete linked Google Calendar event</span>
              </label>
            )}

            <div className="modal-action">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={deleting}
                onClick={() => setShowDeleteModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-error btn-sm"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
              >
                {deleting && <span className="loading loading-spinner loading-xs" />}
                Permanently Delete
              </button>
            </div>
          </div>
          <div className="modal-backdrop" onClick={() => !deleting && setShowDeleteModal(false)} />
        </dialog>
      )}
    </form>
  );
}
