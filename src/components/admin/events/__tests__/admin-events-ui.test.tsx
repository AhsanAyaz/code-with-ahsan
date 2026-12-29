import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { can, type AdminRole } from "@/lib/adminAccess/actions";
import type { CommunityEventDoc } from "@/types/communityEvents";

const authState = vi.hoisted(() => ({ role: "admin" as AdminRole | null }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("@/contexts/ToastContext", () => ({
  useToast: () => ({
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    showToast: vi.fn(),
    removeToast: vi.fn(),
    toasts: [],
  }),
}));

vi.mock("@/lib/adminAccess/client", () => ({
  adminFetch: vi.fn(),
  adminErrorMessage: vi.fn(async (_res: Response, fallback: string) => fallback),
  useAdminAccess: () => ({
    status: "ready",
    role: authState.role,
    email: "staff@example.com",
    can: (action: Parameters<typeof can>[1]) => can(authState.role, action),
    refresh: async () => {},
  }),
}));

vi.mock("@/hooks/useStreamerMode", () => ({
  useStreamerMode: () => ({ isStreamerMode: false, toggleStreamerMode: vi.fn() }),
}));

import AdminEventsPage from "@/app/admin/events/page";
import AddAttendeesModal from "../AddAttendeesModal";
import AdminEventsListClient from "../AdminEventsListClient";
import EventEditorForm, { createDefaultEventRecording } from "../EventEditorForm";
import EventEmailPreviewModal, { toNonNavigatingPreviewHtml } from "../EventEmailPreviewModal";
import EventEmailsTab, { DEFAULT_RECAP_AUDIENCE, RECAP_AUDIENCE_OPTIONS } from "../EventEmailsTab";
import EventRegistrationsTab from "../EventRegistrationsTab";
import {
  extractAdminApiError,
  formatEventDateTime,
  formatLocalTimestamp,
  getAllIanaTimezones,
  haveSameEmailSet,
  mergeSyncedScreenshots,
  parseSpeakerEmailsInput,
} from "../eventAdminUtils";

function makeSampleEvent(overrides: Partial<CommunityEventDoc> = {}): CommunityEventDoc {
  return {
    id: "evt-1",
    slug: "agent-webinar",
    title: "Building AI Agents",
    description: "Deep dive into ADK.",
    type: "webinar",
    status: "published",
    isVisible: true,
    visibilityOrder: 0,
    startAt: "2026-12-20T14:00:00.000Z",
    endAt: "2026-12-20T15:00:00.000Z",
    timezone: "Asia/Karachi",
    durationMinutes: 60,
    location: "Online — Google Meet",
    speaker: "Ahsan Ayaz",
    speakers: [{ name: "Ahsan Ayaz", role: "GDE" }],
    speakerProposalId: null,
    bannerImageUrl: null,
    bannerStoragePath: null,
    bodyMarkdown: "## Agenda",
    recapSummaryMarkdown: null,
    screenshots: [],
    recordingUrls: [],
    meetLink: "https://meet.google.com/abc-defg-hij",
    googleCalendarEventId: "cal-evt-1",
    hostCalendarEmail: "host@example.com",
    registrationEnabled: true,
    registrationClosedAt: null,
    capacity: 100,
    registrationCount: 42,
    confirmedCount: 30,
    declinedCount: 2,
    attendedCount: 18,
    formSchema: null,
    audienceMeterPin: "123456",
    audienceMeterUrl: null,
    remindersEnabled: { h24: true, h1: true, postEvent: true },
    remindersSent: { h24At: "2026-12-19T14:00:00.000Z" },
    createdBy: "uid-admin",
    updatedBy: "uid-admin",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("admin events UI helpers & components", () => {
  it("formats event date/time safely in IANA timezones", () => {
    const formatted = formatEventDateTime("2026-12-20T14:00:00.000Z", "Asia/Karachi");
    expect(formatted).toContain("Dec 20, 2026");
    expect(formatted).toContain("7:00 PM");
    expect(formatEventDateTime("invalid-date", "UTC")).toBe("—");
    expect(getAllIanaTimezones().length).toBeGreaterThan(10);
  });

  it("extracts nested Zod field error messages cleanly", async () => {
    const res = new Response(
      JSON.stringify({
        error: "Validation failed",
        details: { fieldErrors: { slug: ["Slug is already taken"] } },
      }),
      { status: 400 }
    );
    expect(await extractAdminApiError(res, "Fallback")).toBe(
      "Validation failed: slug — Slug is already taken"
    );
  });

  it("preserves Legacy Hackathon Winners links alongside Community Events section", () => {
    authState.role = "admin";
    const html = renderToStaticMarkup(<AdminEventsPage />);
    expect(html).toContain("Community Events &amp; Webinars");
    expect(html).toContain("Legacy Hackathon Winners");
    expect(html).toContain('href="/admin/events/new"');
    expect(html).toContain('href="/admin/events/cwa-ship-karachi-2026"');
    expect(html).toContain('href="/admin/events/cwa-promptathon-2026"');
  });

  it("shows + New Event button for moderators (events.create)", () => {
    authState.role = "moderator";
    const html = renderToStaticMarkup(<AdminEventsListClient />);
    expect(html).toContain('href="/admin/events/new"');
    expect(html).toContain("New Event");
  });

  it("renders AudienceMeter resolved link preview and gates Danger Zone for moderators", () => {
    authState.role = "moderator";
    const modHtml = renderToStaticMarkup(<EventEditorForm mode="edit" event={makeSampleEvent()} />);
    expect(modHtml).toContain("https://app.audiencemeter.pro/s/123456");
    expect(modHtml).toContain("Sync changes to Calendar");
    expect(modHtml).toContain("v1 webinars are online-only");
    expect(modHtml).toContain("admin-action-lock");

    authState.role = "admin";
    const adminHtml = renderToStaticMarkup(
      <EventEditorForm mode="edit" event={makeSampleEvent({ googleCalendarEventId: null })} />
    );
    expect(adminHtml).toContain("Generate Google Meet &amp; Calendar Event");
    expect(adminHtml).not.toContain("admin-action-lock");
  });

  it("gates manual email send buttons on events.emails.send and warns if AudienceMeter missing", () => {
    authState.role = "moderator";
    const modHtml = renderToStaticMarkup(
      <EventEmailsTab
        event={makeSampleEvent({ audienceMeterPin: null, audienceMeterUrl: null })}
        onEventUpdated={vi.fn()}
        onRefreshEvent={vi.fn(async () => {})}
      />
    );
    expect(modHtml).toContain("No AudienceMeter PIN or URL is configured yet");
    expect(modHtml).toContain("admin-action-lock");

    authState.role = "admin";
    const adminHtml = renderToStaticMarkup(
      <EventEmailsTab
        event={makeSampleEvent({
          recordingUrls: [
            { label: "Public Clip", url: "https://youtube.com/watch?v=pub", isPublic: true },
            {
              label: "Private Replay",
              url: "https://drive.google.com/file/d/priv/view",
              isPublic: false,
            },
          ],
        })}
        onEventUpdated={vi.fn()}
        onRefreshEvent={vi.fn(async () => {})}
      />
    );
    expect(adminHtml).not.toContain("admin-action-lock");
    expect(adminHtml).toContain("Recap &amp; Recording");
    expect(adminHtml).toContain("Attendees or all registrants");
    expect(DEFAULT_RECAP_AUDIENCE).toBe("attended");
    expect(RECAP_AUDIENCE_OPTIONS[0].value).toBe("attended");
    expect(createDefaultEventRecording()).toEqual({ label: "", url: "", isPublic: false });
    expect(adminHtml).toContain(
      "Includes 1 email-only recording link hidden from the public event page."
    );
    expect(adminHtml).toContain("Preview &amp; Send");
    expect(adminHtml).toContain("30-minute reminder workflow");
    expect(adminHtml).not.toContain("hourly reminder workflow");

    const editorRecordingVisibilityHtml = renderToStaticMarkup(
      <EventEditorForm
        mode="edit"
        event={makeSampleEvent({
          recordingUrls: [
            { label: "Public Clip", url: "https://youtube.com/watch?v=pub", isPublic: true },
            {
              label: "Private Replay",
              url: "https://drive.google.com/file/d/priv/view",
              isPublic: false,
            },
          ],
        })}
      />
    );
    expect(editorRecordingVisibilityHtml).toContain('aria-label="Visibility for recording 1"');
    expect(editorRecordingVisibilityHtml).toContain('aria-label="Visibility for recording 2"');
    expect(editorRecordingVisibilityHtml).toContain("send manually from the Emails tab");
    const recordingGroups = editorRecordingVisibilityHtml.match(
      /role="group" aria-label="Visibility for recording \d+"[\s\S]*?<\/div>/g
    );
    expect(recordingGroups).toHaveLength(2);
    // Recording 1 is Public -> Email only is unpressed, Public is pressed
    expect(recordingGroups?.[0]).toMatch(/aria-pressed="false"[^>]*>Email only<\/button>/);
    expect(recordingGroups?.[0]).toMatch(/aria-pressed="true"[^>]*>Public<\/button>/);
    // Recording 2 is Email only -> Email only is pressed, Public is unpressed
    expect(recordingGroups?.[1]).toMatch(/aria-pressed="true"[^>]*>Email only<\/button>/);
    expect(recordingGroups?.[1]).toMatch(/aria-pressed="false"[^>]*>Public<\/button>/);
  });

  it("renders templated email preview in sandboxed iframe before manual send", () => {
    const safeHtml = toNonNavigatingPreviewHtml(
      "<!DOCTYPE html><html><head><title>Test</title></head><body><a href='https://example.com'>Link</a></body></html>"
    );
    expect(safeHtml).toContain('<head><base target="_blank"><title>Test</title></head>');

    const modalHtml = renderToStaticMarkup(
      <EventEmailPreviewModal
        label="24h Reminder"
        audienceLabel="Non-declined registrants"
        forceResend={false}
        loading={false}
        sending={false}
        eligible={12}
        skipped={3}
        preview={{
          subject: "Tomorrow: Building AI Agents",
          html: "<!DOCTYPE html><html><head></head><body><h2>See you tomorrow, [Attendee Name]!</h2></body></html>",
        }}
        error={null}
        onToggleForceResend={vi.fn()}
        onConfirmSend={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(modalHtml).toContain("Preview &amp; Send: 24h Reminder");
    expect(modalHtml).toContain("Tomorrow: Building AI Agents");
    expect(modalHtml).toContain("Templated Email Preview");
    expect(modalHtml).toContain('sandbox=""');
    expect(modalHtml).toContain("srcDoc=");
    expect(modalHtml).toContain("See you tomorrow, [Attendee Name]!");
    expect(modalHtml).toContain("Send to 12 recipients");
    expect(modalHtml).not.toMatch(/<button[^>]*disabled[^>]*>[^<]*Send to 12 recipients/);

    const unavailableHtml = renderToStaticMarkup(
      <EventEmailPreviewModal
        label="Feedback to Attendees"
        audienceLabel="Attended participants only"
        forceResend={false}
        loading={false}
        sending={false}
        eligible={5}
        skipped={0}
        preview={null}
        error={null}
        onToggleForceResend={vi.fn()}
        onConfirmSend={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(unavailableHtml).toContain(
      "Email preview is unavailable for this campaign configuration."
    );
    expect(unavailableHtml).toContain('disabled=""');

    const recapAudienceHtml = renderToStaticMarkup(
      <EventEmailPreviewModal
        label="Recap & Recording"
        audienceLabel="Attended participants only"
        audience="attended"
        audienceOptions={[
          { value: "nonDeclined", label: "All non-declined registrants" },
          { value: "attended", label: "Attended participants only" },
        ]}
        forceResend={false}
        loading={false}
        sending={false}
        eligible={18}
        skipped={0}
        preview={{
          subject: "Recap & Recordings: Building AI Agents",
          html: "<!DOCTYPE html><html><head></head><body><h2>Recap</h2></body></html>",
        }}
        error={null}
        onChangeAudience={vi.fn()}
        onToggleForceResend={vi.fn()}
        onConfirmSend={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(recapAudienceHtml).toContain("All non-declined registrants");
    expect(recapAudienceHtml).toContain("Attended participants only");
    expect(recapAudienceHtml).toContain('name="email-campaign-audience"');
    expect(recapAudienceHtml).toContain('checked="" value="attended"');
  });

  it("supports custom emptyLabel in formatLocalTimestamp, preserves unsaved screenshot captions across syncs, and guards unsafe AudienceMeter URLs", () => {
    expect(formatLocalTimestamp(null)).toBe("Not sent yet");
    expect(formatLocalTimestamp(null, "—")).toBe("—");

    const prevServer = [
      {
        id: "shot-1",
        url: "https://example.com/1.png",
        storagePath: "community-events/evt-1/1.png",
        caption: "Initial",
        uploadedAt: "2026-12-01T10:00:00.000Z",
      },
    ];
    const localWithDraft = [{ ...prevServer[0], caption: "Unsaved draft caption" }];
    const nextAfterSecondUpload = [
      ...prevServer,
      {
        id: "shot-2",
        url: "https://example.com/2.png",
        storagePath: "community-events/evt-1/2.png",
        uploadedAt: "2026-12-01T10:05:00.000Z",
      },
    ];
    const mergedAfterUpload = mergeSyncedScreenshots(
      localWithDraft,
      prevServer,
      nextAfterSecondUpload
    );
    expect(mergedAfterUpload[0].caption).toBe("Unsaved draft caption");
    expect(mergedAfterUpload[1].id).toBe("shot-2");

    // When the server saves the caption, adopt the server's trimmed caption
    const nextAfterSave = [{ ...prevServer[0], caption: "Saved caption" }];
    expect(mergeSyncedScreenshots(localWithDraft, prevServer, nextAfterSave)[0].caption).toBe(
      "Saved caption"
    );

    authState.role = "admin";
    const unsafeHtml = renderToStaticMarkup(
      <EventEditorForm
        mode="edit"
        event={makeSampleEvent({
          audienceMeterPin: null,
          audienceMeterUrl: "javascript:alert(1)",
        })}
      />
    );
    expect(unsafeHtml).not.toContain('href="javascript:alert(1)"');
  });

  it("renders Add Attendees action in EventRegistrationsTab and renders AddAttendeesModal with CSV/single tabs and draft warning", () => {
    authState.role = "moderator";
    const tabHtml = renderToStaticMarkup(
      <EventRegistrationsTab eventId="evt-1" eventSlug="agent-webinar" eventStatus="published" />
    );
    expect(tabHtml).toContain("Add Attendees");

    const modalHtml = renderToStaticMarkup(
      <AddAttendeesModal
        eventId="evt-1"
        eventStatus="draft"
        open={true}
        onClose={vi.fn()}
        onImported={vi.fn()}
      />
    );
    expect(modalHtml).toContain("Import CSV / Paste");
    expect(modalHtml).toContain("Single Attendee");
    expect(modalHtml).toContain("Send confirmation email");
    expect(modalHtml).toContain("Bypass event capacity limit");
    expect(modalHtml).toContain("This event is still a Draft");
  });

  it("parses speaker invite emails and renders speaker email + calendar invite sync UI even after Calendar is linked", () => {
    expect(
      parseSpeakerEmailsInput(
        "Jane@Example.com, cohost@example.com; invalid-email, jane@example.com"
      )
    ).toEqual({
      valid: ["jane@example.com", "cohost@example.com"],
      invalid: ["invalid-email"],
    });
    expect(haveSameEmailSet(["A@b.com", "c@d.com"], ["c@d.com", "a@b.com"])).toBe(true);
    expect(haveSameEmailSet(["a@b.com"], ["a@b.com", "c@d.com"])).toBe(false);

    authState.role = "admin";
    const linkedWithUnsyncedSpeakerHtml = renderToStaticMarkup(
      <EventEditorForm
        mode="edit"
        event={makeSampleEvent({
          googleCalendarEventId: "cal-evt-1",
          speakers: [{ name: "Guest Speaker", role: "Staff Eng", email: "guest@example.com" }],
          speakerEmails: ["cohost@example.com"],
          calendarInvitedEmails: [],
        })}
      />
    );

    expect(linkedWithUnsyncedSpeakerHtml).toContain('id="speaker-calendar-emails"');
    expect(linkedWithUnsyncedSpeakerHtml).toContain("guest@example.com");
    expect(linkedWithUnsyncedSpeakerHtml).toContain("cohost@example.com");
    expect(linkedWithUnsyncedSpeakerHtml).toContain("Speaker invite list has unsynced changes");
    expect(linkedWithUnsyncedSpeakerHtml).toContain(
      "Sync changes to Calendar &amp; Send Speaker Invites"
    );

    const linkedAlreadyInvitedHtml = renderToStaticMarkup(
      <EventEditorForm
        mode="edit"
        event={makeSampleEvent({
          googleCalendarEventId: "cal-evt-1",
          speakers: [{ name: "Guest Speaker", role: "Staff Eng", email: "guest@example.com" }],
          speakerEmails: [],
          calendarInvitedEmails: ["guest@example.com"],
        })}
      />
    );

    expect(linkedAlreadyInvitedHtml).toContain("Invited Speakers on Calendar:");
    expect(linkedAlreadyInvitedHtml).toContain("guest@example.com");
    expect(linkedAlreadyInvitedHtml).not.toContain("Speaker invite list has unsynced changes");
  });
});
