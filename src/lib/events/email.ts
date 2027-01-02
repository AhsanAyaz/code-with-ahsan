import { formatInTimeZone } from "date-fns-tz";
import {
  sendEmail,
  sendEmailBatch,
  type BatchEmailPayload,
  type BatchEmailResult,
} from "@/lib/email";
import { htmlEscape } from "@/lib/email-blast/escapeHtml";
import { buildGoogleCalendarUrl, generateEventIcs } from "@/lib/events/ics";
import { getSiteUrl } from "@/lib/events/siteUrl";
import {
  resolveAudienceMeterUrl,
  timestampToDate,
  type CommunityEventDoc,
  type EventEmailPreview,
  type EventRegistrationDoc,
  type WebinarEmailKind,
} from "@/types/communityEvents";

export type EventEmailRecipient = Pick<
  EventRegistrationDoc,
  "name" | "email" | "rsvpToken" | "joinToken"
>;

export const EVENT_EMAIL_PREVIEW_RECIPIENT: EventEmailRecipient = {
  name: "[Attendee Name]",
  email: "attendee@example.com",
  rsvpToken: "sample-rsvp-token",
  joinToken: "sample-join-token",
};

function sanitizeSubjectTitle(title: string): string {
  return title.replace(/[\r\n]+/g, " ").trim();
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function buildEventUrls(
  event: CommunityEventDoc,
  registration: Pick<EventRegistrationDoc, "joinToken" | "rsvpToken">,
  siteUrl: string
) {
  const slug = encodeURIComponent(event.slug);
  const eventUrl = `${siteUrl}/events/${slug}`;
  const joinUrl = `${eventUrl}/join?t=${encodeURIComponent(registration.joinToken)}`;
  const rsvpBase = `${eventUrl}/rsvp?t=${encodeURIComponent(registration.rsvpToken)}`;
  return {
    eventUrl,
    joinUrl,
    confirmUrl: `${rsvpBase}&choice=confirmed`,
    declineUrl: `${rsvpBase}&choice=declined`,
  };
}

function resolveEventTiming(event: CommunityEventDoc): {
  startAt: Date;
  endAt: Date;
  formattedDateTime: string;
  timezone: string;
} {
  const startAt = timestampToDate(event.startAt) ?? new Date();
  const durationMs = Math.max(5, event.durationMinutes || 60) * 60_000;
  const endAt = timestampToDate(event.endAt) ?? new Date(startAt.getTime() + durationMs);
  const timezone = event.timezone?.trim() || "UTC";
  const pattern = "EEEE, MMMM d, yyyy 'at' h:mm a zzz";

  let formattedDateTime: string;
  try {
    formattedDateTime = formatInTimeZone(startAt, timezone, pattern);
  } catch {
    formattedDateTime = formatInTimeZone(startAt, "UTC", pattern);
  }

  return { startAt, endAt, formattedDateTime, timezone };
}

function formatSpeakersText(event: CommunityEventDoc): string | null {
  if (event.speakers && event.speakers.length > 0) {
    return event.speakers.map((s) => (s.role ? `${s.name} (${s.role})` : s.name)).join(", ");
  }
  return event.speaker?.trim() || null;
}

const EVENT_EMAIL_STYLES = `
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: #1f2937; max-width: 600px; margin: 0 auto; padding: 20px; background: #f3f4f6; }
  .header { background: linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%); color: #ffffff; padding: 28px 30px; text-align: center; border-radius: 10px 10px 0 0; }
  .header h1 { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -0.01em; }
  .header p { margin: 6px 0 0; font-size: 13px; opacity: 0.9; }
  .content { background: #ffffff; padding: 30px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 10px 10px; }
  .button { display: inline-block; background: linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%); color: #ffffff !important; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: 600; margin: 10px 8px 10px 0; }
  .button-secondary { display: inline-block; background: #f3f4f6; color: #374151 !important; border: 1px solid #d1d5db; padding: 11px 20px; text-decoration: none; border-radius: 6px; font-weight: 600; margin: 10px 8px 10px 0; }
  .button-confirm { display: inline-block; background: #059669; color: #ffffff !important; padding: 12px 22px; text-decoration: none; border-radius: 6px; font-weight: 600; margin: 8px 8px 8px 0; }
  .button-decline { display: inline-block; background: #ffffff; color: #dc2626 !important; border: 1px solid #fca5a5; padding: 11px 20px; text-decoration: none; border-radius: 6px; font-weight: 600; margin: 8px 0; }
  .info-box { background: #f9fafb; padding: 16px; border-radius: 8px; border: 1px solid #e5e7eb; margin: 16px 0; }
  .highlight { background: #eef2ff; padding: 16px; border-radius: 8px; border-left: 4px solid #4f46e5; margin: 16px 0; }
  .warning { background: #fef2f2; padding: 16px; border-radius: 8px; border-left: 4px solid #ef4444; margin: 16px 0; }
  .muted { color: #6b7280; font-size: 13px; }
  .footer { text-align: center; padding: 20px; color: #6b7280; font-size: 13px; }
  .footer a { color: #4f46e5; text-decoration: none; }
`;

function wrapEventEmailHtml(bodyHtml: string, title: string, siteUrl: string): string {
  const safeTitle = htmlEscape(title);
  const safeSiteUrl = htmlEscape(siteUrl);
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
  <style>${EVENT_EMAIL_STYLES}</style>
</head>
<body>
  <div class="header">
    <h1>Code with Ahsan Events</h1>
    <p>Community Webinars, Workshops &amp; Tech Talks</p>
  </div>
  <div class="content">
    ${bodyHtml}
  </div>
  <div class="footer">
    <p>Sent by Code with Ahsan Events.</p>
    <p><a href="${safeSiteUrl}/events">Browse Community Events</a></p>
  </div>
</body>
</html>`;
}

function renderEventDetailsBox(
  event: CommunityEventDoc,
  formattedDateTime: string,
  speakersText: string | null
): string {
  return `
    <div class="info-box">
      <p style="margin: 0 0 8px;"><strong>Event:</strong> ${htmlEscape(event.title)}</p>
      <p style="margin: 0 0 8px;"><strong>When:</strong> ${htmlEscape(formattedDateTime)}</p>
      <p style="margin: 0 0 8px;"><strong>Duration:</strong> ${event.durationMinutes} minutes</p>
      ${speakersText ? `<p style="margin: 0 0 8px;"><strong>Speaker(s):</strong> ${htmlEscape(speakersText)}</p>` : ""}
      ${event.location ? `<p style="margin: 0;"><strong>Where:</strong> ${htmlEscape(event.location)}</p>` : ""}
    </div>
  `;
}

function renderRsvpActions(confirmUrl: string, declineUrl: string): string {
  return `
    <div class="highlight">
      <p style="margin: 0 0 8px;"><strong>Let us know if you can make it:</strong></p>
      <div>
        <a href="${htmlEscape(confirmUrl)}" class="button-confirm">Confirm Attendance</a>
        <a href="${htmlEscape(declineUrl)}" class="button-decline">Can't Make It</a>
      </div>
    </div>
  `;
}

function renderPersonalJoinNote(joinUrl: string): string {
  const safeJoinUrl = htmlEscape(joinUrl);
  return `
    <p><strong>Your personal join link:</strong></p>
    <p><a href="${safeJoinUrl}" class="button">Join Live Session</a></p>
    <p class="muted">Please keep this link private — it is unique to your registration:<br/>
    <a href="${safeJoinUrl}">${safeJoinUrl}</a></p>
  `;
}

/**
 * Sends a registration confirmation email with an attached RFC 5545 `.ics` file
 * (pointing LOCATION/URL to the attendee's personal `/events/<slug>/join?t=...` URL),
 * a Google Calendar link, and 1-click RSVP links.
 */
export async function sendEventConfirmationEmail(
  event: CommunityEventDoc,
  registration: EventRegistrationDoc
): Promise<boolean> {
  const siteUrl = getSiteUrl();
  const urls = buildEventUrls(event, registration, siteUrl);
  const { startAt, endAt, formattedDateTime } = resolveEventTiming(event);
  const speakersText = formatSpeakersText(event);

  const icsDescription = [
    event.description?.trim(),
    `Join link: ${urls.joinUrl}`,
    `Event details: ${urls.eventUrl}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const icsContent = generateEventIcs({
    uid: `${event.id}@codewithahsan.dev`,
    title: event.title,
    description: icsDescription,
    startAt,
    endAt,
    locationUrl: urls.joinUrl,
    method: "REQUEST",
  });

  const gcalUrl = buildGoogleCalendarUrl({
    title: event.title,
    description: icsDescription,
    startAt,
    endAt,
    locationUrl: urls.joinUrl,
  });

  const subject = `You're registered: ${sanitizeSubjectTitle(event.title)}`;
  const bodyHtml = `
    <h2>You're in, ${htmlEscape(registration.name)}!</h2>
    <p>Thanks for registering for <strong>${htmlEscape(event.title)}</strong>. We've attached a calendar invite (<code>.ics</code>) to this email.</p>
    ${renderEventDetailsBox(event, formattedDateTime, speakersText)}
    ${renderPersonalJoinNote(urls.joinUrl)}
    <p>
      <a href="${htmlEscape(gcalUrl)}" class="button-secondary">Add to Google Calendar</a>
      <a href="${htmlEscape(urls.eventUrl)}" class="button-secondary">View Event Page</a>
    </p>
    ${renderRsvpActions(urls.confirmUrl, urls.declineUrl)}
  `;

  const icsBase64 = Buffer.from(icsContent, "utf8").toString("base64");
  return sendEmail(
    registration.email,
    subject,
    wrapEventEmailHtml(bodyHtml, subject, siteUrl),
    undefined,
    [{ filename: `${event.slug}.ics`, content: icsBase64 }]
  );
}

function buildEventReminder24hEmail(
  event: CommunityEventDoc,
  recipient: EventEmailRecipient,
  siteUrl: string
): EventEmailPreview {
  const { formattedDateTime } = resolveEventTiming(event);
  const speakersText = formatSpeakersText(event);
  const subject = `Tomorrow: ${sanitizeSubjectTitle(event.title)}`;
  const urls = buildEventUrls(event, recipient, siteUrl);
  const bodyHtml = `
      <h2>See you tomorrow, ${htmlEscape(recipient.name)}!</h2>
      <p>This is a quick reminder that <strong>${htmlEscape(event.title)}</strong> starts in about 24 hours.</p>
      ${renderRsvpActions(urls.confirmUrl, urls.declineUrl)}
      ${renderEventDetailsBox(event, formattedDateTime, speakersText)}
      ${renderPersonalJoinNote(urls.joinUrl)}
      <p><a href="${htmlEscape(urls.eventUrl)}" class="button-secondary">View Event Details</a></p>
    `;

  return {
    subject,
    html: wrapEventEmailHtml(bodyHtml, subject, siteUrl),
  };
}

function buildEventReminder1hEmail(
  event: CommunityEventDoc,
  recipient: EventEmailRecipient,
  siteUrl: string
): EventEmailPreview {
  const { formattedDateTime } = resolveEventTiming(event);
  const speakersText = formatSpeakersText(event);
  const subject = `Starting in 1 hour: ${sanitizeSubjectTitle(event.title)}`;
  const urls = buildEventUrls(event, recipient, siteUrl);
  const bodyHtml = `
      <h2>Starting soon, ${htmlEscape(recipient.name)}!</h2>
      <p><strong>${htmlEscape(event.title)}</strong> begins in about 1 hour. Use your personal link below when it's time to hop in.</p>
      ${renderPersonalJoinNote(urls.joinUrl)}
      ${renderEventDetailsBox(event, formattedDateTime, speakersText)}
    `;

  return {
    subject,
    html: wrapEventEmailHtml(bodyHtml, subject, siteUrl),
  };
}

function buildEventFeedbackEmail(
  event: CommunityEventDoc,
  recipient: EventEmailRecipient,
  siteUrl: string
): EventEmailPreview | null {
  const feedbackUrl = resolveAudienceMeterUrl(event.audienceMeterPin, event.audienceMeterUrl);
  if (!feedbackUrl || !isSafeHttpUrl(feedbackUrl)) {
    return null;
  }

  const safeFeedbackUrl = htmlEscape(feedbackUrl);
  const eventUrl = `${siteUrl}/events/${encodeURIComponent(event.slug)}`;
  const subject = `How was "${sanitizeSubjectTitle(event.title)}"? Share your feedback`;
  const bodyHtml = `
      <h2>Thank you for joining, ${htmlEscape(recipient.name)}!</h2>
      <p>We'd love to hear your thoughts on <strong>${htmlEscape(event.title)}</strong>. It takes less than a minute and helps us make future sessions even better.</p>
      <p><a href="${safeFeedbackUrl}" class="button">Share Your Feedback</a></p>
      <p class="muted">Feedback link: <a href="${safeFeedbackUrl}">${safeFeedbackUrl}</a></p>
      <p><a href="${htmlEscape(eventUrl)}" class="button-secondary">View Event Page</a></p>
    `;

  return {
    subject,
    html: wrapEventEmailHtml(bodyHtml, subject, siteUrl),
  };
}

function buildEventRecapEmail(
  event: CommunityEventDoc,
  recipient: EventEmailRecipient,
  siteUrl: string
): EventEmailPreview {
  const eventUrl = `${siteUrl}/events/${encodeURIComponent(event.slug)}`;
  const safeEventUrl = htmlEscape(eventUrl);
  const subject = `Recap & Recordings: ${sanitizeSubjectTitle(event.title)}`;

  const recordings = (event.recordingUrls ?? []).filter((rec) => isSafeHttpUrl(rec.url));
  const hasPublicRecap = Boolean(
    event.recapSummaryMarkdown?.trim() ||
    (event.screenshots ?? []).length > 0 ||
    recordings.some((rec) => rec.isPublic !== false)
  );
  const eventCtaHref = hasPublicRecap ? `${safeEventUrl}#recap` : safeEventUrl;
  const eventCtaLabel = hasPublicRecap ? "View Event Recap" : "View Event Page";

  let recordingsHtml = "";
  if (recordings.length === 1) {
    const rec = recordings[0];
    const safeRecUrl = htmlEscape(rec.url);
    const safeRecLabel = htmlEscape(rec.label?.trim() || "Session Recording");
    recordingsHtml = `
        <div class="highlight">
          <p style="margin: 0 0 12px;"><strong>Session Recording:</strong> ${safeRecLabel}</p>
          <p style="margin: 0;"><a href="${safeRecUrl}" class="button" style="margin: 0;">Watch Recording</a></p>
        </div>
      `;
  } else if (recordings.length > 1) {
    recordingsHtml = `
        <div class="highlight">
          <p style="margin: 0 0 12px;"><strong>Session Recordings:</strong></p>
          <div>
            ${recordings
              .map((rec) => {
                const safeRecUrl = htmlEscape(rec.url);
                const safeRecLabel = htmlEscape(rec.label?.trim() || "Watch Recording");
                return `<a href="${safeRecUrl}" class="button">${safeRecLabel}</a>`;
              })
              .join("")}
          </div>
        </div>
      `;
  }

  const eventIntro = hasPublicRecap
    ? "Check out the full event recap, notes, and resources on the event page:"
    : "View the event details on the Code with Ahsan site:";
  const eventButtonClass = recordings.length > 0 ? "button-secondary" : "button";

  const bodyHtml = `
      <h2>Recap: ${htmlEscape(event.title)}</h2>
      <p>Hi ${htmlEscape(recipient.name)}, thanks for being part of <strong>${htmlEscape(event.title)}</strong>!</p>
      ${recordingsHtml}
      <p>${eventIntro}</p>
      <p><a href="${eventCtaHref}" class="${eventButtonClass}">${eventCtaLabel}</a></p>
    `;

  return {
    subject,
    html: wrapEventEmailHtml(bodyHtml, subject, siteUrl),
  };
}

function buildEventCancellationEmail(
  event: CommunityEventDoc,
  recipient: EventEmailRecipient,
  siteUrl: string,
  reason?: string
): EventEmailPreview {
  const { formattedDateTime } = resolveEventTiming(event);
  const trimmedReason = reason?.trim();
  const subject = `Cancelled: ${sanitizeSubjectTitle(event.title)}`;

  const reasonHtml = trimmedReason
    ? `
      <div class="warning">
        <p style="margin: 0 0 4px;"><strong>Reason for cancellation:</strong></p>
        <p style="margin: 0;">${htmlEscape(trimmedReason)}</p>
      </div>
    `
    : "";

  const bodyHtml = `
      <h2>Event Cancelled</h2>
      <p>Hi ${htmlEscape(recipient.name)}, unfortunately <strong>${htmlEscape(event.title)}</strong> originally scheduled for ${htmlEscape(formattedDateTime)} has been cancelled.</p>
      ${reasonHtml}
      <p>We apologize for any inconvenience and hope to see you at an upcoming session.</p>
      <p><a href="${htmlEscape(siteUrl)}/events" class="button-secondary">Browse Upcoming Events</a></p>
    `;

  return {
    subject,
    html: wrapEventEmailHtml(bodyHtml, subject, siteUrl),
  };
}

/**
 * Renders the templated subject and HTML for a webinar campaign email using a sample
 * placeholder recipient (never exposing real attendee tokens or the raw Meet link).
 * Returns `null` when required campaign configuration is missing (e.g., `postEvent`
 * without a valid AudienceMeter URL/PIN).
 */
export function renderEventCampaignEmailPreview(
  event: CommunityEventDoc,
  kind: WebinarEmailKind,
  options: {
    recipient?: Partial<EventEmailRecipient>;
    reason?: string;
  } = {}
): EventEmailPreview | null {
  const siteUrl = getSiteUrl();
  const recipient: EventEmailRecipient = {
    ...EVENT_EMAIL_PREVIEW_RECIPIENT,
    ...options.recipient,
  };

  switch (kind) {
    case "h24":
      return buildEventReminder24hEmail(event, recipient, siteUrl);
    case "h1":
      return buildEventReminder1hEmail(event, recipient, siteUrl);
    case "postEvent":
      return buildEventFeedbackEmail(event, recipient, siteUrl);
    case "recap":
      return buildEventRecapEmail(event, recipient, siteUrl);
    case "cancellation":
      return buildEventCancellationEmail(event, recipient, siteUrl, options.reason);
  }
}

/**
 * Sends the 24-hour reminder batch with prominent 1-click RSVP confirmation/decline
 * links and each attendee's personal join link.
 */
export async function sendEventReminder24hBatch(
  event: CommunityEventDoc,
  registrations: EventRegistrationDoc[]
): Promise<BatchEmailResult[]> {
  if (registrations.length === 0) return [];

  const siteUrl = getSiteUrl();
  const payloads: BatchEmailPayload[] = registrations.map((registration) => {
    const rendered = buildEventReminder24hEmail(event, registration, siteUrl);
    return {
      to: registration.email,
      subject: rendered.subject,
      html: rendered.html,
    };
  });

  return sendEmailBatch(payloads);
}

/**
 * Sends the 1-hour reminder batch with each attendee's personal join link.
 */
export async function sendEventReminder1hBatch(
  event: CommunityEventDoc,
  registrations: EventRegistrationDoc[]
): Promise<BatchEmailResult[]> {
  if (registrations.length === 0) return [];

  const siteUrl = getSiteUrl();
  const payloads: BatchEmailPayload[] = registrations.map((registration) => {
    const rendered = buildEventReminder1hEmail(event, registration, siteUrl);
    return {
      to: registration.email,
      subject: rendered.subject,
      html: rendered.html,
    };
  });

  return sendEmailBatch(payloads);
}

/**
 * Sends the post-event feedback batch with the AudienceMeter URL.
 * Returns `[]` immediately if neither `audienceMeterUrl` nor `audienceMeterPin` is set.
 */
export async function sendEventFeedbackBatch(
  event: CommunityEventDoc,
  registrations: EventRegistrationDoc[]
): Promise<BatchEmailResult[]> {
  if (registrations.length === 0) return [];

  const siteUrl = getSiteUrl();
  const payloads: BatchEmailPayload[] = [];
  for (const registration of registrations) {
    const rendered = buildEventFeedbackEmail(event, registration, siteUrl);
    if (!rendered) return [];
    payloads.push({
      to: registration.email,
      subject: rendered.subject,
      html: rendered.html,
    });
  }

  return sendEmailBatch(payloads);
}

/**
 * Sends the post-event recap batch containing recording links and a link to `/events/<slug>`.
 */
export async function sendEventRecapBatch(
  event: CommunityEventDoc,
  registrations: EventRegistrationDoc[]
): Promise<BatchEmailResult[]> {
  if (registrations.length === 0) return [];

  const siteUrl = getSiteUrl();
  const payloads: BatchEmailPayload[] = registrations.map((registration) => {
    const rendered = buildEventRecapEmail(event, registration, siteUrl);
    return {
      to: registration.email,
      subject: rendered.subject,
      html: rendered.html,
    };
  });

  return sendEmailBatch(payloads);
}

/**
 * Sends a cancellation notice batch to registered attendees, optionally including an HTML-escaped reason.
 */
export async function sendEventCancellationBatch(
  event: CommunityEventDoc,
  registrations: EventRegistrationDoc[],
  reason?: string
): Promise<BatchEmailResult[]> {
  if (registrations.length === 0) return [];

  const siteUrl = getSiteUrl();
  const payloads: BatchEmailPayload[] = registrations.map((registration) => {
    const rendered = buildEventCancellationEmail(event, registration, siteUrl, reason);
    return {
      to: registration.email,
      subject: rendered.subject,
      html: rendered.html,
    };
  });

  return sendEmailBatch(payloads);
}
