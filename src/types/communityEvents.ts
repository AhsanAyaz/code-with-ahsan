import { z } from "zod";
import { isValidIanaTimezone } from "@/lib/events/timezone";
import type { EventType } from "./content";

export { isValidIanaTimezone };

export type CommunityEventStatus = "draft" | "published" | "completed" | "cancelled";
export type RsvpStatus = "registered" | "confirmed" | "declined";
export type WebinarEmailKind = "h24" | "h1" | "postEvent" | "recap" | "cancellation";
export type EventEmailAudience = "nonDeclined" | "attended";

export interface EventEmailPreview {
  subject: string;
  html: string;
}

/**
 * Structural timestamp representation compatible with Firestore Admin `Timestamp`,
 * Firestore Client `Timestamp`, `Date`, serialized `{ seconds }`, and ISO strings.
 * Keeping this structural avoids importing `firebase-admin` into shared/client modules.
 */
export type FirestoreTimestampLike =
  | string
  | Date
  | { toDate(): Date }
  | { seconds: number; nanoseconds?: number }
  | { _seconds: number; _nanoseconds?: number };

export interface EventSpeaker {
  name: string;
  role?: string;
  /** Private admin-only speaker email used for Google Calendar invites. Stripped by `toPublicEvent()`. */
  email?: string;
  avatarUrl?: string;
  profileUrl?: string;
}

export type PublicEventSpeaker = Omit<EventSpeaker, "email">;

export interface EventScreenshot {
  id: string;
  url: string;
  storagePath: string;
  caption?: string;
  uploadedAt: string;
}

export interface EventRecording {
  label: string;
  url: string;
  /** When `false`, excluded from public event pages/APIs and included only in recap emails. Defaults to `true`. */
  isPublic?: boolean;
}

export type PublicEventRecording = Omit<EventRecording, "isPublic">;

export interface EventRemindersEnabled {
  h24: boolean;
  h1: boolean;
  postEvent: boolean;
}

export interface EventRemindersSent {
  h24At?: FirestoreTimestampLike | null;
  h1At?: FirestoreTimestampLike | null;
  postEventAt?: FirestoreTimestampLike | null;
  recapAt?: FirestoreTimestampLike | null;
  cancellationAt?: FirestoreTimestampLike | null;
}

export interface RegistrationEmailsSent {
  confirmationAt?: FirestoreTimestampLike | null;
  h24At?: FirestoreTimestampLike | null;
  h1At?: FirestoreTimestampLike | null;
  postEventAt?: FirestoreTimestampLike | null;
  recapAt?: FirestoreTimestampLike | null;
  cancellationAt?: FirestoreTimestampLike | null;
}

export interface CommunityEventDoc {
  id: string;
  slug: string;
  title: string;
  description: string;
  type: EventType;
  status: CommunityEventStatus;
  isVisible: boolean;
  visibilityOrder: number;
  startAt: FirestoreTimestampLike;
  endAt: FirestoreTimestampLike;
  timezone: string;
  durationMinutes: number;
  location: string | null;
  speaker?: string | null;
  speakers: EventSpeaker[];
  /** Private admin-only additional speaker/co-host emails for Google Calendar invites. */
  speakerEmails?: string[];
  /** Private admin-only snapshot of speaker emails last synced to Google Calendar. */
  calendarInvitedEmails?: string[];
  speakerProposalId: string | null;
  bannerImageUrl: string | null;
  bannerStoragePath: string | null;
  bodyMarkdown: string;
  recapSummaryMarkdown: string | null;
  screenshots: EventScreenshot[];
  recordingUrls: EventRecording[];
  meetLink: string | null;
  googleCalendarEventId: string | null;
  hostCalendarEmail: string | null;
  registrationEnabled: boolean;
  registrationClosedAt: FirestoreTimestampLike | null;
  capacity: number | null;
  registrationCount: number;
  confirmedCount: number;
  declinedCount: number;
  attendedCount: number;
  formSchema: unknown | null;
  audienceMeterPin: string | null;
  audienceMeterUrl: string | null;
  remindersEnabled: EventRemindersEnabled;
  remindersSent: EventRemindersSent;
  createdBy: string;
  updatedBy: string;
  createdAt: FirestoreTimestampLike;
  updatedAt: FirestoreTimestampLike;
}

export interface PublicCommunityEvent {
  id: string;
  slug: string;
  title: string;
  description: string;
  type: EventType;
  status: CommunityEventStatus;
  isVisible: boolean;
  visibilityOrder: number;
  startAt: string;
  endAt: string;
  timezone: string;
  durationMinutes: number;
  location: string | null;
  speaker: string | null;
  speakers: PublicEventSpeaker[];
  speakerProposalId: string | null;
  bannerImageUrl: string | null;
  bodyMarkdown: string;
  recapSummaryMarkdown: string | null;
  screenshots: EventScreenshot[];
  recordingUrls: PublicEventRecording[];
  registrationEnabled: boolean;
  registrationClosedAt: string | null;
  capacity: number | null;
  registrationCount: number;
  confirmedCount: number;
  declinedCount: number;
  attendedCount: number;
  spotsRemaining: number | null;
  formSchema: unknown | null;
  audienceMeterPin: string | null;
  audienceMeterUrl: string | null;
  audienceMeterFeedbackUrl: string | null;
  remindersEnabled: EventRemindersEnabled;
  createdAt: string;
  updatedAt: string;
}

export interface EventRegistrationDoc {
  id: string;
  eventId: string;
  eventSlug: string;
  name: string;
  email: string;
  uid: string | null;
  answers: {
    speakerQuestion?: string;
    [key: string]: unknown;
  };
  rsvpStatus: RsvpStatus;
  rsvpUpdatedAt: FirestoreTimestampLike | null;
  rsvpToken: string;
  joinToken: string;
  attended: boolean;
  firstJoinedAt: FirestoreTimestampLike | null;
  lastJoinedAt: FirestoreTimestampLike | null;
  joinClickCount: number;
  emailsSent: RegistrationEmailsSent;
  registeredAt: FirestoreTimestampLike;
  updatedAt: FirestoreTimestampLike;
}

export interface EventFunnelStats {
  totalRegistered: number;
  confirmed: number;
  declined: number;
  pendingRsvp: number;
  attended: number;
  showUpRatePercent: number;
}

// ─── Validation Constants & Helpers ──────────────────────────────────────────

export const EVENT_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ALLOWED_EVENT_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const;
export const MAX_EVENT_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function isValidMediaUrl(value: string): boolean {
  return (
    isValidHttpUrl(value) ||
    (value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\"))
  );
}

const optionalHttpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => v === "" || isValidHttpUrl(v), "Must be a valid http(s) URL")
  .optional();

const emailFormatSchema = z.string().email();

const optionalSpeakerEmailSchema = z
  .string()
  .trim()
  .max(320)
  .refine(
    (v) => v === "" || emailFormatSchema.safeParse(v).success,
    "Must be a valid email address"
  )
  .transform((v) => (v === "" ? undefined : v.toLowerCase()))
  .optional();

const speakerEmailsListSchema = z
  .array(z.string().trim().email("Must be a valid email address").max(320))
  .max(20)
  .transform((emails) => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const email of emails) {
      const normalized = email.trim().toLowerCase();
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        out.push(normalized);
      }
    }
    return out;
  });

const nullableHttpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => v === "" || isValidHttpUrl(v), "Must be a valid http(s) URL")
  .nullable()
  .optional();

const nullableMediaUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => v === "" || isValidMediaUrl(v), "Must be a valid http(s) URL or relative path")
  .nullable()
  .optional();

// ─── Zod Schemas ─────────────────────────────────────────────────────────────

export const EventTypeSchema = z.enum([
  "workshop",
  "hackathon",
  "tech-talk",
  "webinar",
  "conference",
  "other",
]);

export const CommunityEventStatusSchema = z.enum(["draft", "published", "completed", "cancelled"]);

export const RsvpStatusSchema = z.enum(["registered", "confirmed", "declined"]);

export const WebinarEmailKindSchema = z.enum(["h24", "h1", "postEvent", "recap", "cancellation"]);

export const EventSpeakerSchema = z
  .object({
    name: z.string().trim().min(1, "Speaker name is required").max(120),
    role: z.string().trim().max(160).optional(),
    email: optionalSpeakerEmailSchema,
    avatarUrl: optionalHttpUrlSchema,
    profileUrl: optionalHttpUrlSchema,
  })
  .transform((speaker): EventSpeaker => {
    const cleaned: EventSpeaker = { name: speaker.name };
    if (speaker.role) cleaned.role = speaker.role;
    if (speaker.email) cleaned.email = speaker.email;
    if (speaker.avatarUrl) cleaned.avatarUrl = speaker.avatarUrl;
    if (speaker.profileUrl) cleaned.profileUrl = speaker.profileUrl;
    return cleaned;
  });

export const EventScreenshotSchema = z.object({
  id: z.string().trim().min(1),
  url: z.string().trim().min(1).max(2048).refine(isValidMediaUrl, "Invalid screenshot URL"),
  storagePath: z.string().trim().min(1).max(500),
  caption: z.string().trim().max(300).optional(),
  uploadedAt: z.string().trim().min(1),
});

export const EventRecordingSchema = z.object({
  label: z.string().trim().min(1, "Label is required").max(120),
  url: z
    .string()
    .trim()
    .max(2048)
    .refine(isValidHttpUrl, "Recording URL must use http:// or https://"),
  isPublic: z.boolean().default(true),
});

export const RemindersEnabledSchema = z.object({
  h24: z.boolean().default(true),
  h1: z.boolean().default(true),
  postEvent: z.boolean().default(true),
});

const isoDatetimeSchema = z.string().datetime({ offset: true });

export const CreateEventSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200),
  slug: z
    .string()
    .trim()
    .regex(EVENT_SLUG_REGEX, "Slug must contain lowercase letters, numbers, and single hyphens")
    .max(120),
  description: z.string().trim().max(1000).default(""),
  type: EventTypeSchema.default("webinar"),
  status: z.enum(["draft", "published", "completed"]).default("draft"),
  isVisible: z.boolean().default(true),
  visibilityOrder: z.number().int().default(0),
  startAt: isoDatetimeSchema,
  endAt: isoDatetimeSchema.optional(),
  timezone: z
    .string()
    .trim()
    .refine(isValidIanaTimezone, "Must be a valid IANA timezone")
    .default("UTC"),
  durationMinutes: z.number().int().min(5).max(1440).default(60),
  location: z.string().trim().max(300).nullable().default("Online — Google Meet"),
  speaker: z.string().trim().max(200).nullable().optional(),
  speakers: z.array(EventSpeakerSchema).max(20).default([]),
  speakerEmails: speakerEmailsListSchema.default([]),
  bannerImageUrl: nullableMediaUrlSchema,
  bannerStoragePath: z.string().trim().max(500).nullable().optional(),
  bodyMarkdown: z.string().max(100000).default(""),
  recapSummaryMarkdown: z.string().max(100000).nullable().optional(),
  screenshots: z.array(EventScreenshotSchema).max(50).default([]),
  recordingUrls: z.array(EventRecordingSchema).max(20).default([]),
  meetLink: nullableHttpUrlSchema,
  registrationEnabled: z.boolean().default(true),
  capacity: z.number().int().min(1).max(100000).nullable().default(100),
  audienceMeterPin: z.string().trim().max(64).nullable().optional(),
  audienceMeterUrl: nullableHttpUrlSchema,
  remindersEnabled: RemindersEnabledSchema.default({
    h24: true,
    h1: true,
    postEvent: true,
  }),
});

/**
 * Partial update schema without `.default(...)` so omitted fields are never
 * overwritten during PATCH mutations.
 */
export const UpdateEventSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200).optional(),
  slug: z
    .string()
    .trim()
    .regex(EVENT_SLUG_REGEX, "Slug must contain lowercase letters, numbers, and single hyphens")
    .max(120)
    .optional(),
  description: z.string().trim().max(1000).optional(),
  type: EventTypeSchema.optional(),
  status: CommunityEventStatusSchema.optional(),
  isVisible: z.boolean().optional(),
  visibilityOrder: z.number().int().optional(),
  startAt: isoDatetimeSchema.optional(),
  endAt: isoDatetimeSchema.optional(),
  timezone: z
    .string()
    .trim()
    .refine(isValidIanaTimezone, "Must be a valid IANA timezone")
    .optional(),
  durationMinutes: z.number().int().min(5).max(1440).optional(),
  location: z.string().trim().max(300).nullable().optional(),
  speaker: z.string().trim().max(200).nullable().optional(),
  speakers: z.array(EventSpeakerSchema).max(20).optional(),
  speakerEmails: speakerEmailsListSchema.optional(),
  bannerImageUrl: nullableMediaUrlSchema,
  bannerStoragePath: z.string().trim().max(500).nullable().optional(),
  bodyMarkdown: z.string().max(100000).optional(),
  recapSummaryMarkdown: z.string().max(100000).nullable().optional(),
  screenshots: z.array(EventScreenshotSchema).max(50).optional(),
  recordingUrls: z.array(EventRecordingSchema).max(20).optional(),
  meetLink: nullableHttpUrlSchema,
  registrationEnabled: z.boolean().optional(),
  registrationClosedAt: isoDatetimeSchema.nullable().optional(),
  capacity: z.number().int().min(1).max(100000).nullable().optional(),
  audienceMeterPin: z.string().trim().max(64).nullable().optional(),
  audienceMeterUrl: nullableHttpUrlSchema,
  remindersEnabled: z
    .object({
      h24: z.boolean().optional(),
      h1: z.boolean().optional(),
      postEvent: z.boolean().optional(),
    })
    .optional(),
  syncCalendar: z.boolean().optional(),
});

export const RegisterPayloadSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  email: z.string().trim().email("Valid email address is required").max(320),
  answers: z
    .object({
      speakerQuestion: z.string().trim().max(500).optional(),
    })
    .optional(),
  website: z.string().max(500).optional(),
});

export const RsvpPayloadSchema = z.object({
  token: z.string().trim().min(1, "RSVP token is required").max(200),
  choice: z.enum(["confirmed", "declined"]),
});

export const JoinPayloadSchema = z.object({
  token: z.string().trim().min(1, "Join token is required").max(200),
});

export const CancelEventSchema = z.object({
  deleteCalendarEvent: z.boolean().default(false),
  sendCancellationEmail: z.boolean().default(true),
  reason: z.string().trim().max(1000).optional(),
});

export const EventEmailAudienceSchema = z.enum(["nonDeclined", "attended"]);

export const ManualEmailSchema = z.object({
  kind: z.enum(["h24", "h1", "postEvent", "recap"]),
  audience: EventEmailAudienceSchema.optional(),
  forceResend: z.boolean().default(false),
  dryRun: z.boolean().default(false),
});

export const MediaUploadUrlSchema = z.object({
  kind: z.enum(["banner", "screenshot"]),
  contentType: z.enum(ALLOWED_EVENT_IMAGE_TYPES),
  fileSizeBytes: z.number().int().positive().max(MAX_EVENT_IMAGE_BYTES),
});

export const FinalizeMediaSchema = z.object({
  kind: z.enum(["banner", "screenshot"]),
  storagePath: z.string().trim().min(1).max(500),
  assetId: z.string().trim().min(1).max(120).optional(),
  caption: z.string().trim().max(300).optional(),
});

export const AdminImportAttendeeSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  email: z.string().trim().email("Valid email address is required").max(320),
});

export const AdminImportRegistrationsSchema = z.object({
  attendees: z.array(AdminImportAttendeeSchema).min(1).max(50),
  sendConfirmationEmail: z.boolean().default(true),
  bypassCapacity: z.boolean().default(true),
});

export type AdminImportAttendeeInput = z.infer<typeof AdminImportAttendeeSchema>;
export type AdminImportRegistrationsInput = z.infer<typeof AdminImportRegistrationsSchema>;

// ─── Pure Isomorphic SHA-256 (FIPS 180-4) ────────────────────────────────────
// Implemented in pure TS so `registrationDocId` stays safe for client bundles.

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  return Array.from(h, (word) => word.toString(16).padStart(8, "0")).join("");
}

// ─── Pure Helpers ────────────────────────────────────────────────────────────

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Collects and deduplicates speaker calendar invite emails (case-insensitively)
 * from structured `speakers[].email`, persisted `speakerEmails`, and optional
 * ad-hoc emails, optionally excluding the canonical host calendar email.
 */
export function collectSpeakerInviteEmails(input: {
  speakers?: Array<{ email?: string | null }>;
  speakerEmails?: string[] | null;
  extraEmails?: string[] | null;
  excludeEmail?: string | null;
}): string[] {
  const excluded = input.excludeEmail?.trim().toLowerCase() || null;
  const seen = new Set<string>();
  const result: string[] = [];

  const push = (raw: string | null | undefined) => {
    if (typeof raw !== "string") return;
    const normalized = normalizeEmail(raw);
    if (!normalized) return;
    if (excluded && normalized === excluded) return;
    if (seen.has(normalized)) return;
    seen.add(normalized);
    result.push(normalized);
  };

  for (const speaker of input.speakers ?? []) {
    push(speaker.email);
  }
  for (const email of input.speakerEmails ?? []) {
    push(email);
  }
  for (const email of input.extraEmails ?? []) {
    push(email);
  }

  return result;
}

export function registrationDocId(eventId: string, email: string): string {
  const hash16 = sha256Hex(normalizeEmail(email)).slice(0, 16);
  return `${eventId}_${hash16}`;
}

export function slugifyTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function resolveAudienceMeterUrl(pin?: string | null, url?: string | null): string | null {
  const trimmedUrl = url?.trim();
  if (trimmedUrl) return trimmedUrl;
  const trimmedPin = pin?.trim();
  if (trimmedPin) return `https://app.audiencemeter.pro/s/${encodeURIComponent(trimmedPin)}`;
  return null;
}

export function computeSpotsRemaining(
  capacity: number | null,
  registrationCount: number,
  declinedCount: number
): number | null {
  if (capacity === null || capacity === undefined) return null;
  const activeRegistrations = Math.max(0, registrationCount - declinedCount);
  return Math.max(0, capacity - activeRegistrations);
}

export function timestampToDate(value: FirestoreTimestampLike | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (typeof value === "object") {
    if ("toDate" in value && typeof value.toDate === "function") {
      const parsed = value.toDate();
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    }
    const seconds =
      "_seconds" in value && typeof value._seconds === "number"
        ? value._seconds
        : "seconds" in value && typeof value.seconds === "number"
          ? value.seconds
          : null;
    if (seconds !== null) {
      const parsed = new Date(seconds * 1000);
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    }
  }
  return null;
}

export function timestampToIso(value: FirestoreTimestampLike | null | undefined): string | null {
  const date = timestampToDate(value);
  return date ? date.toISOString() : null;
}

/**
 * Strips all private fields (`meetLink`, `googleCalendarEventId`, `hostCalendarEmail`,
 * `speakerEmails`, `calendarInvitedEmails`, `speakers[].email`, `bannerStoragePath`,
 * `createdBy`, `updatedBy`, `remindersSent`, and email-only `recordingUrls` where
 * `isPublic === false`) and serializes timestamps to ISO strings for public SSR/API responses.
 */
export function toPublicEvent(doc: CommunityEventDoc): PublicCommunityEvent {
  const registrationCount = doc.registrationCount ?? 0;
  const declinedCount = doc.declinedCount ?? 0;
  const publicSpeakers: PublicEventSpeaker[] = (doc.speakers ?? []).map((s) => ({
    name: s.name,
    ...(s.role !== undefined ? { role: s.role } : {}),
    ...(s.avatarUrl !== undefined ? { avatarUrl: s.avatarUrl } : {}),
    ...(s.profileUrl !== undefined ? { profileUrl: s.profileUrl } : {}),
  }));
  const screenshots: EventScreenshot[] = (doc.screenshots ?? []).map((shot) => ({
    id: shot.id,
    url: shot.url,
    storagePath: shot.storagePath,
    ...(shot.caption !== undefined ? { caption: shot.caption } : {}),
    uploadedAt: timestampToIso(shot.uploadedAt) ?? String(shot.uploadedAt ?? ""),
  }));
  const publicRecordings: PublicEventRecording[] = (doc.recordingUrls ?? [])
    .filter((rec) => rec.isPublic !== false)
    .map((rec) => ({
      label: rec.label,
      url: rec.url,
    }));

  return {
    id: doc.id,
    slug: doc.slug,
    title: doc.title,
    description: doc.description,
    type: doc.type,
    status: doc.status,
    isVisible: doc.isVisible,
    visibilityOrder: doc.visibilityOrder ?? 0,
    startAt: timestampToIso(doc.startAt) ?? "",
    endAt: timestampToIso(doc.endAt) ?? "",
    timezone: doc.timezone,
    durationMinutes: doc.durationMinutes,
    location: doc.location ?? null,
    speaker: doc.speaker ?? null,
    speakers: publicSpeakers,
    speakerProposalId: doc.speakerProposalId ?? null,
    bannerImageUrl: doc.bannerImageUrl ?? null,
    bodyMarkdown: doc.bodyMarkdown ?? "",
    recapSummaryMarkdown: doc.recapSummaryMarkdown ?? null,
    screenshots,
    recordingUrls: publicRecordings,
    registrationEnabled: doc.registrationEnabled,
    registrationClosedAt: timestampToIso(doc.registrationClosedAt),
    capacity: doc.capacity ?? null,
    registrationCount,
    confirmedCount: doc.confirmedCount ?? 0,
    declinedCount,
    attendedCount: doc.attendedCount ?? 0,
    spotsRemaining: computeSpotsRemaining(doc.capacity ?? null, registrationCount, declinedCount),
    formSchema: doc.formSchema ?? null,
    audienceMeterPin: doc.audienceMeterPin ?? null,
    audienceMeterUrl: doc.audienceMeterUrl ?? null,
    audienceMeterFeedbackUrl: resolveAudienceMeterUrl(doc.audienceMeterPin, doc.audienceMeterUrl),
    remindersEnabled: doc.remindersEnabled ?? { h24: true, h1: true, postEvent: true },
    createdAt: timestampToIso(doc.createdAt) ?? "",
    updatedAt: timestampToIso(doc.updatedAt) ?? "",
  };
}

/**
 * Formats a CSV cell per RFC 4180 while neutralizing spreadsheet formula
 * injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`) with a leading `'`.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";

  const dateValue =
    value instanceof Date
      ? value
      : typeof value === "object" &&
          "toDate" in value &&
          typeof (value as { toDate?: unknown }).toDate === "function"
        ? (value as { toDate(): Date }).toDate()
        : null;

  if (dateValue instanceof Date) {
    if (Number.isNaN(dateValue.getTime())) return "";
    return dateValue.toISOString();
  }

  let cell = String(value);

  if (/^[=+\-@\t\r]/.test(cell)) {
    cell = `'${cell}`;
  }

  if (/[",\r\n]/.test(cell)) {
    return `"${cell.replace(/"/g, '""')}"`;
  }

  return cell;
}
