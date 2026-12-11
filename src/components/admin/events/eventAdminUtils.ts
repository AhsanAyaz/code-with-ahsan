import { formatInTimeZone } from "date-fns-tz";
import { adminErrorMessage } from "@/lib/adminAccess/client";
import {
  isValidIanaTimezone,
  timestampToDate,
  type CommunityEventStatus,
  type EventScreenshot,
  type FirestoreTimestampLike,
} from "@/types/communityEvents";
import type { EventType } from "@/types/content";

export const EVENT_STATUS_META: Record<
  CommunityEventStatus,
  { label: string; badgeClass: string }
> = {
  draft: { label: "Draft", badgeClass: "badge-warning" },
  published: { label: "Published", badgeClass: "badge-success" },
  completed: { label: "Completed", badgeClass: "badge-info" },
  cancelled: { label: "Cancelled", badgeClass: "badge-error" },
};

export const EVENT_TYPE_OPTIONS: Array<{ value: EventType; label: string }> = [
  { value: "webinar", label: "Webinar" },
  { value: "workshop", label: "Workshop" },
  { value: "tech-talk", label: "Tech Talk" },
  { value: "hackathon", label: "Hackathon" },
  { value: "conference", label: "Conference" },
  { value: "other", label: "Other" },
];

export const COMMON_TIMEZONES = [
  "UTC",
  "Asia/Karachi",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
] as const;

const FALLBACK_TIMEZONES: string[] = [
  ...COMMON_TIMEZONES,
  "Africa/Cairo",
  "Africa/Johannesburg",
  "Africa/Lagos",
  "America/Buenos_Aires",
  "America/Mexico_City",
  "America/Sao_Paulo",
  "America/Toronto",
  "Asia/Bangkok",
  "Asia/Hong_Kong",
  "Asia/Jakarta",
  "Asia/Seoul",
  "Asia/Shanghai",
  "Europe/Amsterdam",
  "Pacific/Auckland",
];

/** Returns all supported IANA timezones from Intl, falling back to a curated list. */
export function getAllIanaTimezones(): string[] {
  try {
    const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
    if (typeof intl.supportedValuesOf === "function") {
      const values = intl.supportedValuesOf("timeZone");
      if (Array.isArray(values) && values.length > 0) {
        return values;
      }
    }
  } catch {
    // Fall back to curated list below
  }
  return FALLBACK_TIMEZONES;
}

/** Detects the browser's current IANA timezone, defaulting to "UTC". */
export function getDefaultTimezone(): string {
  try {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (detected && isValidIanaTimezone(detected)) {
      return detected;
    }
  } catch {
    // Ignore
  }
  return "UTC";
}

/** Formats a Firestore timestamp or ISO string in the target IANA timezone. */
export function formatEventDateTime(
  value: FirestoreTimestampLike | null | undefined,
  timezone?: string | null,
  pattern = "MMM d, yyyy · h:mm a zzz"
): string {
  const date = timestampToDate(value);
  if (!date) return "—";
  const tz = timezone && isValidIanaTimezone(timezone) ? timezone : "UTC";
  try {
    return formatInTimeZone(date, tz, pattern);
  } catch {
    return formatInTimeZone(date, "UTC", pattern);
  }
}

/** Formats a timestamp in the viewer's local locale for audit/email logs. */
export function formatLocalTimestamp(
  value: FirestoreTimestampLike | null | undefined,
  emptyLabel = "Not sent yet"
): string {
  const date = timestampToDate(value);
  if (!date) return emptyLabel;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Reconciles server-synced screenshot lists with any unsaved local caption edits
 * so uploading or deleting one screenshot does not clobber another's draft caption.
 */
export function mergeSyncedScreenshots(
  localScreenshots: EventScreenshot[],
  prevServerScreenshots: EventScreenshot[],
  nextServerScreenshots: EventScreenshot[]
): EventScreenshot[] {
  const localById = new Map(localScreenshots.map((shot) => [shot.id, shot]));
  const prevServerById = new Map(prevServerScreenshots.map((shot) => [shot.id, shot]));

  return nextServerScreenshots.map((nextShot) => {
    const localShot = localById.get(nextShot.id);
    if (!localShot) return nextShot;

    const prevServerShot = prevServerById.get(nextShot.id);
    const serverCaptionChanged = (nextShot.caption ?? "") !== (prevServerShot?.caption ?? "");
    const hasLocalCaptionEdit = (localShot.caption ?? "") !== (prevServerShot?.caption ?? "");

    if (!serverCaptionChanged && hasLocalCaptionEdit) {
      return {
        ...nextShot,
        caption: localShot.caption,
      };
    }

    return nextShot;
  });
}

/** Simple client-side email check (authoritative validation runs via Zod on the API). */
const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isBasicValidEmail(value: string): boolean {
  return SIMPLE_EMAIL_REGEX.test(value.trim());
}

/**
 * Splits a comma/semicolon/newline-separated string of speaker invite emails
 * into deduplicated lowercase valid emails and invalid entries.
 */
export function parseSpeakerEmailsInput(raw: string): { valid: string[]; invalid: string[] } {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];

  for (const token of tokens) {
    const normalized = token.toLowerCase();
    if (!isBasicValidEmail(normalized)) {
      invalid.push(token);
      continue;
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      valid.push(normalized);
    }
  }

  return { valid, invalid };
}

/** Compares two email arrays as case-insensitive sets. */
export function haveSameEmailSet(a: string[], b: string[]): boolean {
  const setA = new Set(a.map((e) => e.trim().toLowerCase()).filter(Boolean));
  const setB = new Set(b.map((e) => e.trim().toLowerCase()).filter(Boolean));
  if (setA.size !== setB.size) return false;
  for (const email of setA) {
    if (!setB.has(email)) return false;
  }
  return true;
}

/** Extracts a user-friendly error message from an admin API response. */
export async function extractAdminApiError(res: Response, fallback: string): Promise<string> {
  if (res.status === 403) {
    return adminErrorMessage(res, fallback);
  }

  try {
    const data = (await res.json()) as {
      error?: unknown;
      details?: {
        formErrors?: unknown[];
        fieldErrors?: Record<string, unknown[] | undefined>;
      };
    };

    const baseMessage =
      typeof data?.error === "string" && data.error.trim() ? data.error : fallback;
    const fieldErrors = data?.details?.fieldErrors;
    if (fieldErrors && typeof fieldErrors === "object") {
      for (const [field, messages] of Object.entries(fieldErrors)) {
        if (Array.isArray(messages) && typeof messages[0] === "string" && messages[0].trim()) {
          return `${baseMessage}: ${field} — ${messages[0]}`;
        }
      }
    }
    if (
      Array.isArray(data?.details?.formErrors) &&
      typeof data.details.formErrors[0] === "string"
    ) {
      return `${baseMessage}: ${data.details.formErrors[0]}`;
    }
    return baseMessage;
  } catch {
    return fallback;
  }
}
