const CRLF = "\r\n";
const MAX_LINE_OCTETS = 75;
const utf8Encoder = new TextEncoder();

export interface GenerateEventIcsParams {
  uid: string;
  title: string;
  description: string;
  startAt: Date;
  endAt: Date;
  locationUrl: string;
  organizerEmail?: string;
  method?: "REQUEST" | "CANCEL";
}

export interface BuildGoogleCalendarUrlParams {
  title: string;
  description: string;
  startAt: Date;
  endAt: Date;
  locationUrl: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatUtcIcsDate(date: Date): string {
  if (Number.isNaN(date.getTime())) {
    throw new RangeError("Invalid Date provided for ICS formatting");
  }
  return (
    `${date.getUTCFullYear()}` +
    `${pad2(date.getUTCMonth() + 1)}` +
    `${pad2(date.getUTCDate())}T` +
    `${pad2(date.getUTCHours())}` +
    `${pad2(date.getUTCMinutes())}` +
    `${pad2(date.getUTCSeconds())}Z`
  );
}

/** Escapes TEXT property values per RFC 5545 Section 3.3.11. */
function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/** Strips CR/LF from non-TEXT values (UID, URI, email) to prevent property injection. */
function sanitizeIcsValue(value: string): string {
  return value.replace(/[\r\n]+/g, "").trim();
}

/** Folds an ICS content line to <= 75 UTF-8 octets using CRLF + single SPACE (RFC 5545 Section 3.1). */
function foldIcsLine(line: string): string {
  const physicalLines: string[] = [];
  let current = "";
  let currentOctets = 0;

  for (const char of line) {
    const charOctets = utf8Encoder.encode(char).length;
    if (currentOctets + charOctets > MAX_LINE_OCTETS && current.length > 0) {
      physicalLines.push(current);
      current = ` ${char}`;
      currentOctets = 1 + charOctets;
    } else {
      current += char;
      currentOctets += charOctets;
    }
  }

  if (current.length > 0 || physicalLines.length === 0) {
    physicalLines.push(current);
  }

  return physicalLines.join(CRLF);
}

/**
 * Generates an RFC 5545-compliant `.ics` calendar payload with UTC timestamps,
 * TEXT escaping, and 75-octet CRLF line folding.
 */
export function generateEventIcs(params: GenerateEventIcsParams): string {
  const method = params.method ?? "REQUEST";
  const dtStamp = formatUtcIcsDate(new Date());
  const dtStart = formatUtcIcsDate(params.startAt);
  const dtEnd = formatUtcIcsDate(params.endAt);
  const cleanUrl = sanitizeIcsValue(params.locationUrl);

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Code with Ahsan//Community Events//EN",
    "CALSCALE:GREGORIAN",
    `METHOD:${method}`,
    "BEGIN:VEVENT",
    `UID:${sanitizeIcsValue(params.uid)}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${escapeIcsText(params.title)}`,
    `DESCRIPTION:${escapeIcsText(params.description)}`,
    `LOCATION:${escapeIcsText(cleanUrl)}`,
    `URL:${cleanUrl}`,
  ];

  if (params.organizerEmail?.trim()) {
    lines.push(`ORGANIZER:mailto:${sanitizeIcsValue(params.organizerEmail)}`);
  }

  lines.push(`STATUS:${method === "CANCEL" ? "CANCELLED" : "CONFIRMED"}`);
  lines.push("END:VEVENT", "END:VCALENDAR");

  return `${lines.map(foldIcsLine).join(CRLF)}${CRLF}`;
}

/**
 * Builds a Google Calendar "Add to Calendar" template URL with UTC timestamps.
 */
export function buildGoogleCalendarUrl(params: BuildGoogleCalendarUrlParams): string {
  const url = new URL("https://calendar.google.com/calendar/render");
  url.searchParams.set("action", "TEMPLATE");
  url.searchParams.set("text", params.title);
  url.searchParams.set(
    "dates",
    `${formatUtcIcsDate(params.startAt)}/${formatUtcIcsDate(params.endAt)}`
  );
  url.searchParams.set("details", params.description);
  url.searchParams.set("location", params.locationUrl);
  return url.toString();
}
