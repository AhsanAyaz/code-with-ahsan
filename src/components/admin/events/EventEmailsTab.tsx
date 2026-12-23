"use client";

import { useRef, useState } from "react";
import { AlertTriangle, Bell, Clock, Eye, Mail } from "lucide-react";
import AdminActionButton from "@/components/admin/AdminActionButton";
import { adminFetch, useAdminAccess } from "@/lib/adminAccess/client";
import { useToast } from "@/contexts/ToastContext";
import {
  resolveAudienceMeterUrl,
  type CommunityEventDoc,
  type EventEmailAudience,
  type EventEmailPreview,
  type EventRemindersEnabled,
  type EventRemindersSent,
} from "@/types/communityEvents";
import EventEmailPreviewModal, { type EventEmailAudienceOption } from "./EventEmailPreviewModal";
import { extractAdminApiError, formatLocalTimestamp } from "./eventAdminUtils";

type ManualEmailKind = "h24" | "h1" | "postEvent" | "recap";

interface EventEmailsTabProps {
  event: CommunityEventDoc;
  onEventUpdated: (event: CommunityEventDoc) => void;
  onRefreshEvent: () => Promise<void>;
}

const REMINDER_TOGGLES: Array<{
  key: keyof EventRemindersEnabled;
  sentKey: keyof EventRemindersSent;
  title: string;
  description: string;
}> = [
  {
    key: "h24",
    sentKey: "h24At",
    title: "24-Hour Reminder",
    description:
      "Automatically sent ~24 hours before start to non-declined registrants who have not received it.",
  },
  {
    key: "h1",
    sentKey: "h1At",
    title: "1-Hour Reminder",
    description:
      "Automatically sent ~1 hour before start to non-declined registrants with their personal Meet join link.",
  },
  {
    key: "postEvent",
    sentKey: "postEventAt",
    title: "Post-Event Feedback",
    description:
      "Automatically sent after the session ends to attended participants with the AudienceMeter feedback link.",
  },
];

export const DEFAULT_RECAP_AUDIENCE: EventEmailAudience = "attended";

export const RECAP_AUDIENCE_OPTIONS: EventEmailAudienceOption[] = [
  { value: "attended", label: "Attended participants only" },
  { value: "nonDeclined", label: "All non-declined registrants" },
];

const MANUAL_CAMPAIGNS: Array<{
  kind: ManualEmailKind;
  buttonLabel: string;
  audienceLabel: string;
  defaultAudience: EventEmailAudience;
  audienceOptions?: EventEmailAudienceOption[];
  description: string;
  sentKey: keyof EventRemindersSent;
}> = [
  {
    kind: "h24",
    buttonLabel: "24h Reminder",
    audienceLabel: "Non-declined registrants",
    defaultAudience: "nonDeclined",
    description: "Send the 24-hour reminder with RSVP links and event details.",
    sentKey: "h24At",
  },
  {
    kind: "h1",
    buttonLabel: "1h Reminder",
    audienceLabel: "Non-declined registrants",
    defaultAudience: "nonDeclined",
    description: "Send the 1-hour reminder with tracked Google Meet join link.",
    sentKey: "h1At",
  },
  {
    kind: "postEvent",
    buttonLabel: "Feedback to Attendees",
    audienceLabel: "Attended participants only",
    defaultAudience: "attended",
    description: "Send the AudienceMeter feedback email to attendees who joined.",
    sentKey: "postEventAt",
  },
  {
    kind: "recap",
    buttonLabel: "Recap & Recording",
    audienceLabel: "Attendees or all registrants",
    defaultAudience: DEFAULT_RECAP_AUDIENCE,
    audienceOptions: RECAP_AUDIENCE_OPTIONS,
    description:
      "Send the post-event recap and recording links (including email-only recordings). Defaults to attended participants only.",
    sentKey: "recapAt",
  },
];

interface DryRunState {
  kind: ManualEmailKind;
  label: string;
  audience: EventEmailAudience;
  audienceLabel: string;
  audienceOptions?: EventEmailAudienceOption[];
  forceResend: boolean;
  loading: boolean;
  sending: boolean;
  eligible: number;
  skipped: number;
  preview: EventEmailPreview | null;
  error: string | null;
}

function resolveAudienceLabel(
  audience: EventEmailAudience,
  fallbackLabel: string,
  options?: EventEmailAudienceOption[]
): string {
  return options?.find((opt) => opt.value === audience)?.label ?? fallbackLabel;
}

export default function EventEmailsTab({
  event,
  onEventUpdated,
  onRefreshEvent,
}: EventEmailsTabProps) {
  const toast = useToast();
  const { can } = useAdminAccess();

  const [savingToggle, setSavingToggle] = useState<keyof EventRemindersEnabled | null>(null);
  const [modalState, setModalState] = useState<DryRunState | null>(null);
  const previewRequestSeqRef = useRef(0);

  const hasFeedbackUrl = Boolean(
    resolveAudienceMeterUrl(event.audienceMeterPin, event.audienceMeterUrl)
  );
  const emailOnlyRecordingCount = (event.recordingUrls ?? []).filter(
    (rec) => rec.isPublic === false
  ).length;
  const isCancelled = event.status === "cancelled";

  const handleToggleReminder = async (key: keyof EventRemindersEnabled, nextVal: boolean) => {
    if (!can("events.update")) return;
    setSavingToggle(key);
    try {
      const nextReminders: EventRemindersEnabled = {
        ...event.remindersEnabled,
        [key]: nextVal,
      };
      const res = await adminFetch(`/api/admin/events/${event.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ remindersEnabled: nextReminders }),
      });

      if (!res.ok) {
        toast.error(await extractAdminApiError(res, "Failed to update reminder settings"));
        return;
      }

      const data = (await res.json()) as { event: CommunityEventDoc };
      onEventUpdated(data.event);
      toast.success("Reminder preference saved");
    } catch {
      toast.error("Network error updating reminder preference.");
    } finally {
      setSavingToggle(null);
    }
  };

  const runDryRunPreview = async (
    kind: ManualEmailKind,
    label: string,
    audience: EventEmailAudience,
    fallbackAudienceLabel: string,
    forceResend: boolean,
    audienceOptions?: EventEmailAudienceOption[]
  ) => {
    const requestSeq = ++previewRequestSeqRef.current;
    const resolvedAudienceLabel = resolveAudienceLabel(
      audience,
      fallbackAudienceLabel,
      audienceOptions
    );
    setModalState((curr) => ({
      kind,
      label,
      audience,
      audienceLabel: resolvedAudienceLabel,
      audienceOptions,
      forceResend,
      loading: true,
      sending: false,
      eligible: curr && curr.kind === kind ? curr.eligible : 0,
      skipped: curr && curr.kind === kind ? curr.skipped : 0,
      preview: curr && curr.kind === kind ? curr.preview : null,
      error: null,
    }));

    try {
      const res = await adminFetch(`/api/admin/events/${event.id}/emails`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, audience, forceResend, dryRun: true }),
      });

      if (previewRequestSeqRef.current !== requestSeq) return;

      if (!res.ok) {
        const message = await extractAdminApiError(res, "Failed to preview email campaign");
        setModalState((curr) =>
          curr && curr.kind === kind ? { ...curr, loading: false, error: message } : curr
        );
        return;
      }

      const data = (await res.json()) as {
        eligible: number;
        sent: number;
        skipped: number;
        failed: number;
        preview?: EventEmailPreview | null;
      };
      if (previewRequestSeqRef.current !== requestSeq) return;

      setModalState((curr) =>
        curr && curr.kind === kind
          ? {
              ...curr,
              loading: false,
              eligible: data.eligible ?? 0,
              skipped: data.skipped ?? 0,
              preview: data.preview ?? null,
            }
          : curr
      );
    } catch {
      if (previewRequestSeqRef.current !== requestSeq) return;
      setModalState((curr) =>
        curr && curr.kind === kind
          ? { ...curr, loading: false, error: "Network error loading email preview." }
          : curr
      );
    }
  };

  const handleConfirmSend = async () => {
    if (!modalState || !can("events.emails.send")) return;
    const { kind, audience, forceResend, label } = modalState;

    setModalState((curr) => (curr ? { ...curr, sending: true, error: null } : curr));
    try {
      const res = await adminFetch(`/api/admin/events/${event.id}/emails`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, audience, forceResend, dryRun: false }),
      });

      if (!res.ok) {
        const message = await extractAdminApiError(res, "Failed to send email campaign");
        setModalState((curr) => (curr ? { ...curr, sending: false, error: message } : curr));
        toast.error(message);
        return;
      }

      const result = (await res.json()) as {
        eligible: number;
        sent: number;
        skipped: number;
        failed: number;
      };
      setModalState(null);
      toast.success(
        `${label}: sent ${result.sent}, skipped ${result.skipped}, failed ${result.failed}.`
      );
      await onRefreshEvent();
    } catch {
      setModalState((curr) =>
        curr ? { ...curr, sending: false, error: "Network error sending campaign." } : curr
      );
      toast.error("Network error sending email campaign.");
    }
  };

  return (
    <div className="space-y-6">
      {isCancelled && (
        <div role="alert" className="alert alert-error text-sm">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <span>
            This event is cancelled. Automated reminders and manual reminder/recap emails are
            disabled.
          </span>
        </div>
      )}

      {!hasFeedbackUrl && (
        <div className="alert alert-warning text-sm">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <span>
            No AudienceMeter PIN or URL is configured yet. Post-Event Feedback emails will send to{" "}
            <strong>0</strong> recipients until you configure one in Details &amp; Recap.
          </span>
        </div>
      )}

      {/* Automated Reminders */}
      <div className="card bg-base-200 border border-base-300">
        <div className="card-body space-y-4">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-primary" />
            <h3 className="card-title text-base">Automated Scheduled Reminders</h3>
          </div>
          <p className="text-xs text-base-content/60">
            Processed by the 30-minute reminder workflow for published/completed events. Toggles
            save immediately.
          </p>

          <div className="divide-y divide-base-300">
            {REMINDER_TOGGLES.map((item) => {
              const checked = Boolean(event.remindersEnabled?.[item.key]);
              const lastSentAt = event.remindersSent?.[item.sentKey];
              const isSaving = savingToggle === item.key;

              return (
                <div
                  key={item.key}
                  className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm">{item.title}</span>
                      {isSaving && <span className="loading loading-spinner loading-xs" />}
                    </div>
                    <p className="text-xs text-base-content/60">{item.description}</p>
                    <div className="flex items-center gap-1.5 text-xs text-base-content/50">
                      <Clock className="w-3.5 h-3.5" />
                      <span>Last sent: {formatLocalTimestamp(lastSentAt)}</span>
                    </div>
                  </div>

                  <input
                    type="checkbox"
                    className="toggle toggle-primary shrink-0"
                    aria-label={`Toggle ${item.title}`}
                    checked={checked}
                    disabled={isSaving || !can("events.update")}
                    onChange={(e) => void handleToggleReminder(item.key, e.target.checked)}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Manual Sends */}
      <div className="card bg-base-200 border border-base-300">
        <div className="card-body space-y-4">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-primary" />
            <h3 className="card-title text-base">Manual Email Campaigns</h3>
          </div>
          <p className="text-xs text-base-content/60">
            Preview the templated email and exact eligible recipient count before sending.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {MANUAL_CAMPAIGNS.map((campaign) => {
              const lastSentAt = event.remindersSent?.[campaign.sentKey];
              const missingFeedbackConfig = campaign.kind === "postEvent" && !hasFeedbackUrl;

              return (
                <div key={campaign.kind} className="card bg-base-100 border border-base-300">
                  <div className="card-body p-4 justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="font-semibold text-sm">{campaign.buttonLabel}</h4>
                        <span className="badge badge-ghost badge-xs">{campaign.audienceLabel}</span>
                      </div>
                      <p className="text-xs text-base-content/60">{campaign.description}</p>
                      {campaign.kind === "recap" && emailOnlyRecordingCount > 0 && (
                        <p className="text-xs text-info">
                          Includes {emailOnlyRecordingCount} email-only recording link
                          {emailOnlyRecordingCount === 1 ? "" : "s"} hidden from the public event
                          page.
                        </p>
                      )}
                      <div className="flex items-center gap-1.5 text-xs text-base-content/50 pt-1">
                        <Clock className="w-3.5 h-3.5" />
                        <span>Last sent: {formatLocalTimestamp(lastSentAt)}</span>
                      </div>
                    </div>

                    <div className="card-actions justify-end">
                      <AdminActionButton
                        action="events.emails.send"
                        className="btn btn-primary btn-sm gap-1.5"
                        aria-label={`Preview and send ${campaign.buttonLabel}`}
                        disabled={isCancelled || missingFeedbackConfig}
                        onClick={() => {
                          if (!can("events.emails.send")) return;
                          void runDryRunPreview(
                            campaign.kind,
                            campaign.buttonLabel,
                            campaign.defaultAudience,
                            campaign.audienceLabel,
                            false,
                            campaign.audienceOptions
                          );
                        }}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Preview &amp; Send
                      </AdminActionButton>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Campaign History Footer */}
      {event.remindersSent?.cancellationAt && (
        <div className="text-xs text-base-content/60 flex items-center gap-2 px-1">
          <Clock className="w-3.5 h-3.5" />
          <span>
            Cancellation notice last sent:{" "}
            {formatLocalTimestamp(event.remindersSent.cancellationAt)}
          </span>
        </div>
      )}

      {/* Dry-run Preview & Send Confirmation Modal */}
      {modalState && (
        <EventEmailPreviewModal
          label={modalState.label}
          audienceLabel={modalState.audienceLabel}
          audience={modalState.audience}
          audienceOptions={modalState.audienceOptions}
          forceResend={modalState.forceResend}
          loading={modalState.loading}
          sending={modalState.sending}
          eligible={modalState.eligible}
          skipped={modalState.skipped}
          preview={modalState.preview}
          error={modalState.error}
          onChangeAudience={(nextAudience) =>
            void runDryRunPreview(
              modalState.kind,
              modalState.label,
              nextAudience,
              modalState.audienceLabel,
              modalState.forceResend,
              modalState.audienceOptions
            )
          }
          onToggleForceResend={(checked) =>
            void runDryRunPreview(
              modalState.kind,
              modalState.label,
              modalState.audience,
              modalState.audienceLabel,
              checked,
              modalState.audienceOptions
            )
          }
          onConfirmSend={() => void handleConfirmSend()}
          onClose={() => {
            previewRequestSeqRef.current++;
            setModalState(null);
          }}
        />
      )}
    </div>
  );
}
