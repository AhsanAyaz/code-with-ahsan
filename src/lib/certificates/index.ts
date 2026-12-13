import { createHash } from "node:crypto";
import { formatInTimeZone } from "date-fns-tz";
import { htmlEscape } from "@/lib/email-blast/escapeHtml";
import { getSiteUrl } from "@/lib/events/siteUrl";
import { timestampToDate, type CommunityEventDoc } from "@/types/communityEvents";

export const CERTIFICATES_COLLECTION = "event_certificates";

export type CertificateRole = "participant" | "speaker";

export interface CertificateDoc {
  id: string;
  eventId: string;
  eventSlug: string;
  eventTitle: string;
  eventDateLabel: string;
  role: CertificateRole;
  name: string;
  /** Private: never returned by public routes. */
  email: string | null;
  issuedAt: string;
  issuedBy: string;
  emailedAt: string | null;
}

/**
 * Stable per (event, role, person) so re-issuing updates the same certificate and
 * its public link never changes. Keyed on email, or name when a speaker has none.
 */
export function certificateId(eventId: string, role: CertificateRole, emailOrName: string): string {
  const hash = createHash("sha256")
    .update(`${eventId}|${role}|${emailOrName.trim().toLowerCase()}`)
    .digest("hex")
    .slice(0, 12)
    .toUpperCase();
  return `CWA-${hash}`;
}

export const CERTIFICATE_ID_REGEX = /^CWA-[0-9A-F]{12}$/;

export function eventDateLabel(event: CommunityEventDoc): string {
  const start = timestampToDate(event.startAt) ?? new Date();
  try {
    return formatInTimeZone(start, event.timezone || "UTC", "MMMM d, yyyy");
  } catch {
    return formatInTimeZone(start, "UTC", "MMMM d, yyyy");
  }
}

export function certificateUrls(id: string) {
  const page = `${getSiteUrl()}/certificates/${id}`;
  return { page, image: `${getSiteUrl()}/api/certificates/${id}/image` };
}

export function buildCertificateEmail(cert: CertificateDoc): { subject: string; html: string } {
  const { page } = certificateUrls(cert.id);
  const name = htmlEscape(cert.name);
  const title = htmlEscape(cert.eventTitle);
  const line =
    cert.role === "speaker"
      ? `Thank you for speaking at <strong>${title}</strong>. Your knowledge made the session what it was, and we're grateful you shared it with the community.`
      : `Thank you for joining <strong>${title}</strong>. It was great having you with us.`;

  return {
    subject: `Your certificate: ${cert.eventTitle.replace(/[\r\n]+/g, " ")}`,
    html: `<!DOCTYPE html><html><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;line-height:1.6;color:#1f2937;max-width:600px;margin:0 auto;padding:20px;background:#f3f4f6;">
  <div style="background:#0f172a;color:#fbf8f1;padding:28px 30px;text-align:center;border-radius:10px 10px 0 0;border-bottom:4px solid #b08d3c;">
    <h1 style="margin:0;font-size:22px;">Your certificate is ready</h1>
  </div>
  <div style="background:#ffffff;padding:30px;border-radius:0 0 10px 10px;">
    <p>Hi ${name},</p>
    <p>${line}</p>
    <p>Your certificate is attached to this email. You can also view, download, or share it from its public page:</p>
    <p style="text-align:center;margin:28px 0;">
      <a href="${page}" style="background:#0f172a;color:#ffffff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;">View your certificate</a>
    </p>
    <p style="font-size:13px;color:#6b7280;">Certificate ID: ${cert.id}<br/>Share it on LinkedIn and tag Code with Ahsan, we'd love to see it.</p>
    <p>Cheers,<br/>Team Code with Ahsan</p>
  </div>
</body></html>`,
  };
}
