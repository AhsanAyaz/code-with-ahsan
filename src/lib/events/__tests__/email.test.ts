import { describe, it, expect, vi, beforeEach } from "vitest";
import type { CommunityEventDoc, EventRegistrationDoc } from "@/types/communityEvents";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(),
  sendEmailBatch: vi.fn(),
}));

import { sendEmail, sendEmailBatch } from "@/lib/email";
import {
  EVENT_EMAIL_PREVIEW_RECIPIENT,
  renderEventCampaignEmailPreview,
  sendEventConfirmationEmail,
  sendEventReminder24hBatch,
  sendEventReminder1hBatch,
  sendEventFeedbackBatch,
  sendEventRecapBatch,
  sendEventCancellationBatch,
} from "../email";

const SECRET_MEET_LINK = "https://meet.google.com/secret-xyz-1234";

function makeEvent(overrides: Partial<CommunityEventDoc> = {}): CommunityEventDoc {
  return {
    id: "evt_1",
    slug: "ai-agents-webinar",
    title: 'AI <b>Agents</b> & "Workflows"',
    description: "Hands-on webinar about building AI agents.",
    type: "webinar",
    status: "published",
    isVisible: true,
    visibilityOrder: 0,
    startAt: "2026-12-15T14:00:00.000Z",
    endAt: "2026-12-15T15:00:00.000Z",
    timezone: "Asia/Karachi",
    durationMinutes: 60,
    location: "Online — Google Meet",
    speaker: "Ahsan Ayaz",
    speakers: [{ name: "Ahsan Ayaz", role: "GDE Angular & AI" }],
    speakerProposalId: null,
    bannerImageUrl: null,
    bannerStoragePath: null,
    bodyMarkdown: "",
    recapSummaryMarkdown: null,
    screenshots: [],
    recordingUrls: [{ label: "YouTube <Replay>", url: "https://youtube.com/watch?v=abc123" }],
    meetLink: SECRET_MEET_LINK,
    googleCalendarEventId: "gcal_1",
    hostCalendarEmail: "host@codewithahsan.dev",
    registrationEnabled: true,
    registrationClosedAt: null,
    capacity: 100,
    registrationCount: 2,
    confirmedCount: 1,
    declinedCount: 0,
    attendedCount: 0,
    formSchema: null,
    audienceMeterPin: "424242",
    audienceMeterUrl: null,
    remindersEnabled: { h24: true, h1: true, postEvent: true },
    remindersSent: {},
    createdBy: "admin_1",
    updatedBy: "admin_1",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

function makeRegistration(overrides: Partial<EventRegistrationDoc> = {}): EventRegistrationDoc {
  return {
    id: "reg_1",
    eventId: "evt_1",
    eventSlug: "ai-agents-webinar",
    name: 'Alice <script>alert("xss")</script>',
    email: "alice@example.com",
    uid: null,
    answers: {},
    rsvpStatus: "registered",
    rsvpUpdatedAt: null,
    rsvpToken: "rsvp_tok_1",
    joinToken: "join_tok_1",
    attended: false,
    firstJoinedAt: null,
    lastJoinedAt: null,
    joinClickCount: 0,
    emailsSent: {},
    registeredAt: "2026-12-01T11:00:00.000Z",
    updatedAt: "2026-12-01T11:00:00.000Z",
    ...overrides,
  };
}

describe("event email templates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SITE_URL = "https://codewithahsan.dev";
  });

  describe("sendEventConfirmationEmail", () => {
    it("attaches base64 .ics with personal join URL, never leaks meetLink, uses Events branding, and escapes HTML", async () => {
      vi.mocked(sendEmail).mockResolvedValue(true);
      const event = makeEvent();
      const reg = makeRegistration();

      const ok = await sendEventConfirmationEmail(event, reg);
      expect(ok).toBe(true);
      expect(sendEmail).toHaveBeenCalledTimes(1);

      const [to, subject, html, cc, attachments] = vi.mocked(sendEmail).mock.calls[0];
      expect(to).toBe("alice@example.com");
      expect(cc).toBeUndefined();
      expect(subject).toContain("AI <b>Agents</b>");

      // Attachment checks
      expect(attachments).toHaveLength(1);
      expect(attachments![0].filename).toMatch(/\.ics$/);
      const decodedIcs = Buffer.from(attachments![0].content, "base64").toString("utf8");
      const unfoldedIcs = decodedIcs.replace(/\r\n[ \t]/g, "");
      expect(unfoldedIcs).toContain("BEGIN:VCALENDAR");
      expect(unfoldedIcs).toContain(
        "https://codewithahsan.dev/events/ai-agents-webinar/join?t=join_tok_1"
      );
      expect(unfoldedIcs).not.toContain(SECRET_MEET_LINK);
      expect(unfoldedIcs).not.toContain("host@codewithahsan.dev");

      // HTML checks
      expect(html).toContain(
        "https://codewithahsan.dev/events/ai-agents-webinar/join?t=join_tok_1"
      );
      expect(html).toContain(
        "https://codewithahsan.dev/events/ai-agents-webinar/rsvp?t=rsvp_tok_1&amp;choice=confirmed"
      );
      expect(html).toContain(
        "https://codewithahsan.dev/events/ai-agents-webinar/rsvp?t=rsvp_tok_1&amp;choice=declined"
      );
      expect(html).not.toContain(SECRET_MEET_LINK);
      expect(html).not.toContain("host@codewithahsan.dev");
      expect(html).toContain("Code with Ahsan Events");
      expect(html).not.toMatch(/mentorship/i);

      // HTML escaping checks
      expect(html).not.toContain("<script>");
      expect(html).toContain("&lt;script&gt;");
      expect(html).not.toContain("<b>Agents</b>");
      expect(html).toContain("&lt;b&gt;Agents&lt;/b&gt;");

      // Timezone formatting (14:00 UTC -> 7:00 PM PKT / GMT+5)
      expect(html).toContain("7:00 PM");
    });
  });

  describe("sendEventReminder24hBatch", () => {
    it("includes RSVP confirm/decline links and personal join link, and never leaks meetLink", async () => {
      vi.mocked(sendEmailBatch).mockResolvedValue([{ to: "alice@example.com", ok: true }]);
      const event = makeEvent();
      const reg = makeRegistration();

      const results = await sendEventReminder24hBatch(event, [reg]);
      expect(results).toEqual([{ to: "alice@example.com", ok: true }]);
      expect(sendEmailBatch).toHaveBeenCalledTimes(1);

      const [payloads] = vi.mocked(sendEmailBatch).mock.calls[0];
      expect(payloads).toHaveLength(1);
      const { html } = payloads[0];

      expect(html).toContain(
        "https://codewithahsan.dev/events/ai-agents-webinar/rsvp?t=rsvp_tok_1&amp;choice=confirmed"
      );
      expect(html).toContain(
        "https://codewithahsan.dev/events/ai-agents-webinar/rsvp?t=rsvp_tok_1&amp;choice=declined"
      );
      expect(html).toContain(
        "https://codewithahsan.dev/events/ai-agents-webinar/join?t=join_tok_1"
      );
      expect(html).not.toContain(SECRET_MEET_LINK);
      expect(html).not.toMatch(/mentorship/i);
      expect(html).not.toContain("<script>");
    });
  });

  describe("sendEventReminder1hBatch", () => {
    it("includes personal join link and never leaks meetLink", async () => {
      vi.mocked(sendEmailBatch).mockResolvedValue([{ to: "alice@example.com", ok: true }]);
      const event = makeEvent();
      const reg = makeRegistration();

      const results = await sendEventReminder1hBatch(event, [reg]);
      expect(results).toEqual([{ to: "alice@example.com", ok: true }]);

      const [payloads] = vi.mocked(sendEmailBatch).mock.calls[0];
      const { html } = payloads[0];
      expect(html).toContain(
        "https://codewithahsan.dev/events/ai-agents-webinar/join?t=join_tok_1"
      );
      expect(html).not.toContain(SECRET_MEET_LINK);
      expect(html).not.toMatch(/mentorship/i);
    });
  });

  describe("sendEventFeedbackBatch", () => {
    it("includes resolved AudienceMeter URL from pin", async () => {
      vi.mocked(sendEmailBatch).mockResolvedValue([{ to: "alice@example.com", ok: true }]);
      const event = makeEvent({ audienceMeterPin: "789012", audienceMeterUrl: null });
      const reg = makeRegistration();

      const results = await sendEventFeedbackBatch(event, [reg]);
      expect(results).toEqual([{ to: "alice@example.com", ok: true }]);

      const [payloads] = vi.mocked(sendEmailBatch).mock.calls[0];
      expect(payloads[0].html).toContain("https://app.audiencemeter.pro/s/789012");
      expect(payloads[0].html).not.toContain(SECRET_MEET_LINK);
    });

    it("prefers explicit audienceMeterUrl when set", async () => {
      vi.mocked(sendEmailBatch).mockResolvedValue([{ to: "alice@example.com", ok: true }]);
      const event = makeEvent({
        audienceMeterPin: "789012",
        audienceMeterUrl: "https://app.audiencemeter.pro/custom/survey",
      });
      const reg = makeRegistration();

      await sendEventFeedbackBatch(event, [reg]);
      const [payloads] = vi.mocked(sendEmailBatch).mock.calls[0];
      expect(payloads[0].html).toContain("https://app.audiencemeter.pro/custom/survey");
    });

    it("returns [] without sending when neither pin nor url is configured", async () => {
      const event = makeEvent({ audienceMeterPin: null, audienceMeterUrl: null });
      const reg = makeRegistration();

      const results = await sendEventFeedbackBatch(event, [reg]);
      expect(results).toEqual([]);
      expect(sendEmailBatch).not.toHaveBeenCalled();
    });
  });

  describe("sendEventRecapBatch", () => {
    it("promotes a single recording as the primary Watch Recording CTA and links to #recap when public recap exists", async () => {
      vi.mocked(sendEmailBatch).mockResolvedValue([{ to: "alice@example.com", ok: true }]);
      const event = makeEvent();
      const reg = makeRegistration();

      const results = await sendEventRecapBatch(event, [reg]);
      expect(results).toEqual([{ to: "alice@example.com", ok: true }]);

      const [payloads] = vi.mocked(sendEmailBatch).mock.calls[0];
      const { html } = payloads[0];
      expect(html).toContain(
        '<a href="https://youtube.com/watch?v=abc123" class="button" style="margin: 0;">Watch Recording</a>'
      );
      expect(html).toContain("YouTube &lt;Replay&gt;");
      expect(html).toContain(
        '<a href="https://codewithahsan.dev/events/ai-agents-webinar#recap" class="button-secondary">View Event Recap</a>'
      );
      expect(html).not.toContain(SECRET_MEET_LINK);
    });

    it("labels the secondary link View Event Page (without #recap) when the only recording is email-only and no public recap exists", async () => {
      vi.mocked(sendEmailBatch).mockResolvedValue([{ to: "alice@example.com", ok: true }]);
      const event = makeEvent({
        recapSummaryMarkdown: null,
        screenshots: [],
        recordingUrls: [
          {
            label: "Full Workshop Recording",
            url: "https://nx87038.your-storageshare.de/s/96CpapANrG957eR",
            isPublic: false,
          },
        ],
      });
      const reg = makeRegistration();

      await sendEventRecapBatch(event, [reg]);
      const [payloads] = vi.mocked(sendEmailBatch).mock.calls[0];
      const { html } = payloads[0];
      expect(html).toContain(
        '<a href="https://nx87038.your-storageshare.de/s/96CpapANrG957eR" class="button" style="margin: 0;">Watch Recording</a>'
      );
      expect(html).toContain("Full Workshop Recording");
      expect(html).toContain(
        '<a href="https://codewithahsan.dev/events/ai-agents-webinar" class="button-secondary">View Event Page</a>'
      );
      expect(html).not.toContain("View Event Recap");
    });

    it("renders a primary CTA button per recording when multiple recordings exist", async () => {
      vi.mocked(sendEmailBatch).mockResolvedValue([{ to: "alice@example.com", ok: true }]);
      const event = makeEvent({
        recordingUrls: [
          { label: "Part 1", url: "https://example.com/part-1", isPublic: false },
          { label: "Part 2", url: "https://example.com/part-2", isPublic: false },
        ],
      });
      const reg = makeRegistration();

      await sendEventRecapBatch(event, [reg]);
      const [payloads] = vi.mocked(sendEmailBatch).mock.calls[0];
      const { html } = payloads[0];
      expect(html).toContain('<a href="https://example.com/part-1" class="button">Part 1</a>');
      expect(html).toContain('<a href="https://example.com/part-2" class="button">Part 2</a>');
      expect(html).toContain('class="button-secondary">View Event Page</a>');
    });
  });

  describe("sendEventCancellationBatch", () => {
    it("includes HTML-escaped cancellation reason when provided", async () => {
      vi.mocked(sendEmailBatch).mockResolvedValue([{ to: "alice@example.com", ok: true }]);
      const event = makeEvent();
      const reg = makeRegistration();

      const results = await sendEventCancellationBatch(
        event,
        [reg],
        'Speaker ill <img src=x onerror="alert(1)"> & rescheduled'
      );
      expect(results).toEqual([{ to: "alice@example.com", ok: true }]);

      const [payloads] = vi.mocked(sendEmailBatch).mock.calls[0];
      const { html } = payloads[0];
      expect(html).not.toContain("<img");
      expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
      expect(html).toContain("Speaker ill");
      expect(html).not.toContain(SECRET_MEET_LINK);
      expect(html).not.toMatch(/mentorship/i);
    });

    it("omits reason box when reason is not provided and returns [] for empty registrations", async () => {
      vi.mocked(sendEmailBatch).mockResolvedValue([{ to: "alice@example.com", ok: true }]);
      const event = makeEvent();
      const reg = makeRegistration();

      await sendEventCancellationBatch(event, [reg]);
      const [payloads] = vi.mocked(sendEmailBatch).mock.calls[0];
      expect(payloads[0].html).not.toContain("Reason for cancellation:");

      vi.clearAllMocks();
      expect(await sendEventCancellationBatch(event, [])).toEqual([]);
      expect(await sendEventReminder24hBatch(event, [])).toEqual([]);
      expect(await sendEventReminder1hBatch(event, [])).toEqual([]);
      expect(await sendEventRecapBatch(event, [])).toEqual([]);
      expect(sendEmailBatch).not.toHaveBeenCalled();
    });
  });

  describe("site URL fallback & subject header sanitization", () => {
    it("defaults NEXT_PUBLIC_SITE_URL to https://www.codewithahsan.dev when unset or empty and strips trailing slashes", async () => {
      vi.mocked(sendEmailBatch).mockResolvedValue([{ to: "alice@example.com", ok: true }]);
      const event = makeEvent();
      const reg = makeRegistration();

      delete process.env.NEXT_PUBLIC_SITE_URL;
      await sendEventReminder24hBatch(event, [reg]);
      expect(vi.mocked(sendEmailBatch).mock.calls[0][0][0].html).toContain(
        "https://www.codewithahsan.dev/events/ai-agents-webinar/join?t=join_tok_1"
      );

      vi.clearAllMocks();
      process.env.NEXT_PUBLIC_SITE_URL = "   ";
      await sendEventReminder24hBatch(event, [reg]);
      expect(vi.mocked(sendEmailBatch).mock.calls[0][0][0].html).toContain(
        "https://www.codewithahsan.dev/events/ai-agents-webinar/join?t=join_tok_1"
      );

      vi.clearAllMocks();
      process.env.NEXT_PUBLIC_SITE_URL = "https://www.codewithahsan.dev///";
      await sendEventReminder24hBatch(event, [reg]);
      expect(vi.mocked(sendEmailBatch).mock.calls[0][0][0].html).toContain(
        "https://www.codewithahsan.dev/events/ai-agents-webinar/join?t=join_tok_1"
      );
    });

    it("strips CR/LF characters from event.title in all outgoing email subjects", async () => {
      vi.mocked(sendEmail).mockResolvedValue(true);
      vi.mocked(sendEmailBatch).mockResolvedValue([{ to: "alice@example.com", ok: true }]);
      const event = makeEvent({ title: "AI Agents\r\nBcc: attacker@evil.com\nLive" });
      const reg = makeRegistration();

      await sendEventConfirmationEmail(event, reg);
      const confirmSubject = vi.mocked(sendEmail).mock.calls[0][1];
      expect(confirmSubject).not.toMatch(/[\r\n]/);

      await sendEventReminder24hBatch(event, [reg]);
      await sendEventReminder1hBatch(event, [reg]);
      await sendEventFeedbackBatch(event, [reg]);
      await sendEventRecapBatch(event, [reg]);
      await sendEventCancellationBatch(event, [reg]);

      for (const call of vi.mocked(sendEmailBatch).mock.calls) {
        const subject = call[0][0].subject;
        expect(subject).not.toMatch(/[\r\n]/);
      }
    });
  });

  describe("renderEventCampaignEmailPreview", () => {
    it("renders templated previews for h24, h1, postEvent, recap, and cancellation without leaking secrets", () => {
      const event = makeEvent();

      const h24 = renderEventCampaignEmailPreview(event, "h24");
      expect(h24).not.toBeNull();
      expect(h24!.subject).toContain("Tomorrow:");
      expect(h24!.html).toContain(EVENT_EMAIL_PREVIEW_RECIPIENT.name);
      expect(h24!.html).toContain("sample-rsvp-token");
      expect(h24!.html).toContain("sample-join-token");
      expect(h24!.html).not.toContain(SECRET_MEET_LINK);
      expect(h24!.html).not.toContain("host@codewithahsan.dev");
      expect(h24!.html).not.toContain("<b>Agents</b>");

      const h1 = renderEventCampaignEmailPreview(event, "h1");
      expect(h1).not.toBeNull();
      expect(h1!.subject).toContain("Starting in 1 hour:");
      expect(h1!.html).toContain(EVENT_EMAIL_PREVIEW_RECIPIENT.name);
      expect(h1!.html).toContain("sample-join-token");
      expect(h1!.html).not.toContain(SECRET_MEET_LINK);

      const postEvent = renderEventCampaignEmailPreview(event, "postEvent");
      expect(postEvent).not.toBeNull();
      expect(postEvent!.subject).toContain("Share your feedback");
      expect(postEvent!.html).toContain("https://app.audiencemeter.pro/s/424242");
      expect(postEvent!.html).toContain(EVENT_EMAIL_PREVIEW_RECIPIENT.name);

      const recap = renderEventCampaignEmailPreview(
        makeEvent({
          recordingUrls: [
            {
              label: "YouTube <Replay>",
              url: "https://youtube.com/watch?v=abc123",
              isPublic: true,
            },
            {
              label: "Attendee-Only Recording",
              url: "https://drive.google.com/file/d/private123/view",
              isPublic: false,
            },
          ],
        }),
        "recap"
      );
      expect(recap).not.toBeNull();
      expect(recap!.subject).toContain("Recap & Recordings:");
      expect(recap!.html).toContain("https://youtube.com/watch?v=abc123");
      expect(recap!.html).toContain("YouTube &lt;Replay&gt;");
      expect(recap!.html).toContain("https://drive.google.com/file/d/private123/view");
      expect(recap!.html).toContain("Attendee-Only Recording");
      expect(recap!.html).toContain(EVENT_EMAIL_PREVIEW_RECIPIENT.name);

      const cancellation = renderEventCampaignEmailPreview(event, "cancellation", {
        reason: "Rescheduled",
      });
      expect(cancellation).not.toBeNull();
      expect(cancellation!.subject).toContain("Cancelled:");
      expect(cancellation!.html).toContain("Rescheduled");
      expect(cancellation!.html).not.toContain(SECRET_MEET_LINK);
    });

    it("returns null for postEvent preview when no valid AudienceMeter URL or PIN is configured", () => {
      const event = makeEvent({ audienceMeterPin: null, audienceMeterUrl: null });
      expect(renderEventCampaignEmailPreview(event, "postEvent")).toBeNull();
    });

    it("matches the exact subject and HTML sent by batch senders for the same recipient", async () => {
      vi.mocked(sendEmailBatch).mockResolvedValue([{ to: "alice@example.com", ok: true }]);
      const event = makeEvent();
      const reg = makeRegistration();

      await sendEventReminder24hBatch(event, [reg]);
      const sentPayload = vi.mocked(sendEmailBatch).mock.calls[0][0][0];
      const preview = renderEventCampaignEmailPreview(event, "h24", { recipient: reg });

      expect(preview).toEqual({
        subject: sentPayload.subject,
        html: sentPayload.html,
      });
    });
  });
});
