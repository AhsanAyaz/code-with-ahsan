import { Timestamp } from "firebase-admin/firestore";
import { db } from "@/lib/firebaseAdmin";
import {
  sendEventCancellationBatch,
  sendEventFeedbackBatch,
  sendEventRecapBatch,
  sendEventReminder1hBatch,
  sendEventReminder24hBatch,
} from "@/lib/events/email";
import type { BatchEmailResult } from "@/lib/email";
import {
  resolveAudienceMeterUrl,
  timestampToDate,
  type CommunityEventDoc,
  type EventEmailAudience,
  type EventRegistrationDoc,
  type EventRemindersSent,
  type RegistrationEmailsSent,
  type WebinarEmailKind,
} from "@/types/communityEvents";

const COMMUNITY_EVENTS_COLLECTION = "community_events";
const REGISTRATIONS_COLLECTION = "event_registrations";
const BATCH_WRITE_LIMIT = 400;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

export interface SendEventEmailCampaignOptions {
  audience?: EventEmailAudience;
  forceResend?: boolean;
  reason?: string;
  dryRun?: boolean;
  now?: Date;
}

export interface SendEventEmailCampaignResult {
  eligible: number;
  sent: number;
  skipped: number;
  failed: number;
}

export interface RunScheduledEventRemindersResult {
  h24Events: number;
  h1Events: number;
  postEventEvents: number;
  autoCompletedEvents: number;
  totalSent: number;
  totalFailed: number;
}

type EmailTimestampField = keyof RegistrationEmailsSent & keyof EventRemindersSent;

interface CampaignConfig {
  timestampField: EmailTimestampField;
  audience: EventEmailAudience;
  sendBatch: (
    event: CommunityEventDoc,
    registrations: EventRegistrationDoc[],
    reason?: string
  ) => Promise<BatchEmailResult[]>;
}

const CAMPAIGN_CONFIG: Record<WebinarEmailKind, CampaignConfig> = {
  h24: {
    timestampField: "h24At",
    audience: "nonDeclined",
    sendBatch: (event, regs) => sendEventReminder24hBatch(event, regs),
  },
  h1: {
    timestampField: "h1At",
    audience: "nonDeclined",
    sendBatch: (event, regs) => sendEventReminder1hBatch(event, regs),
  },
  postEvent: {
    timestampField: "postEventAt",
    audience: "attended",
    sendBatch: (event, regs) => sendEventFeedbackBatch(event, regs),
  },
  recap: {
    timestampField: "recapAt",
    audience: "nonDeclined",
    sendBatch: (event, regs) => sendEventRecapBatch(event, regs),
  },
  cancellation: {
    timestampField: "cancellationAt",
    audience: "nonDeclined",
    sendBatch: (event, regs, reason) => sendEventCancellationBatch(event, regs, reason),
  },
};

interface PendingUpdate {
  ref: FirebaseFirestore.DocumentReference;
  data: FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>;
}

interface RegistrationEntry {
  ref: FirebaseFirestore.DocumentReference;
  reg: EventRegistrationDoc;
}

function docToEvent(
  doc: FirebaseFirestore.DocumentSnapshot<FirebaseFirestore.DocumentData>
): CommunityEventDoc {
  const raw = doc.data() as Omit<CommunityEventDoc, "id"> & { id?: string };
  return {
    ...raw,
    id: doc.id || raw.id || "",
  };
}

function docToRegistration(
  doc: FirebaseFirestore.QueryDocumentSnapshot<FirebaseFirestore.DocumentData>
): EventRegistrationDoc {
  const raw = doc.data() as Omit<EventRegistrationDoc, "id"> & { id?: string };
  return {
    ...raw,
    id: doc.id || raw.id || "",
  };
}

function hasValidAudienceMeterUrl(event: CommunityEventDoc): boolean {
  const feedbackUrl = resolveAudienceMeterUrl(event.audienceMeterPin, event.audienceMeterUrl);
  if (!feedbackUrl) return false;
  try {
    const parsed = new URL(feedbackUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

async function commitUpdatesInBatches(updates: PendingUpdate[]): Promise<void> {
  for (let i = 0; i < updates.length; i += BATCH_WRITE_LIMIT) {
    const chunk = updates.slice(i, i + BATCH_WRITE_LIMIT);
    const batch = db.batch();
    for (const item of chunk) {
      batch.update(item.ref, item.data);
    }
    await batch.commit();
  }
}

async function fetchTargetRegistrations(
  eventId: string,
  audience: CampaignConfig["audience"]
): Promise<RegistrationEntry[]> {
  if (audience === "attended") {
    const snap = await db
      .collection(REGISTRATIONS_COLLECTION)
      .where("eventId", "==", eventId)
      .where("attended", "==", true)
      .get();

    return snap.docs
      .map((doc) => ({ ref: doc.ref, reg: docToRegistration(doc) }))
      .filter((entry) => entry.reg.attended === true);
  }

  const snap = await db
    .collection(REGISTRATIONS_COLLECTION)
    .where("eventId", "==", eventId)
    .where("rsvpStatus", "!=", "declined")
    .get();

  return snap.docs
    .map((doc) => ({ ref: doc.ref, reg: docToRegistration(doc) }))
    .filter((entry) => entry.reg.rsvpStatus !== "declined");
}

function partitionSucceededEntries(
  toSend: RegistrationEntry[],
  results: BatchEmailResult[]
): { succeeded: RegistrationEntry[]; failedCount: number } {
  const resultByEmail = new Map<string, BatchEmailResult>();
  for (const result of results) {
    resultByEmail.set(result.to.trim().toLowerCase(), result);
  }

  const succeeded: RegistrationEntry[] = [];
  let failedCount = 0;

  for (let i = 0; i < toSend.length; i++) {
    const entry = toSend[i];
    const normalizedEmail = entry.reg.email.trim().toLowerCase();
    const positional = results[i];
    const matched =
      positional && positional.to.trim().toLowerCase() === normalizedEmail
        ? positional
        : resultByEmail.get(normalizedEmail);

    if (matched?.ok) {
      succeeded.push(entry);
    } else {
      failedCount++;
    }
  }

  return { succeeded, failedCount };
}

async function executeCampaignForEvent(
  eventRef: FirebaseFirestore.DocumentReference,
  event: CommunityEventDoc,
  kind: WebinarEmailKind,
  options: SendEventEmailCampaignOptions = {}
): Promise<SendEventEmailCampaignResult> {
  const config = CAMPAIGN_CONFIG[kind];
  if (!config) {
    throw new Error(`Unsupported webinar email kind: ${String(kind)}`);
  }

  if (kind === "postEvent" && !hasValidAudienceMeterUrl(event)) {
    return { eligible: 0, sent: 0, skipped: 0, failed: 0 };
  }

  const targetAudience = options.audience ?? config.audience;
  const targetEntries = await fetchTargetRegistrations(event.id, targetAudience);
  const forceResend = options.forceResend === true;

  const toSend: RegistrationEntry[] = [];
  let skipped = 0;
  for (const entry of targetEntries) {
    const alreadySent = Boolean(entry.reg.emailsSent?.[config.timestampField]);
    if (!forceResend && alreadySent) {
      skipped++;
      continue;
    }
    toSend.push(entry);
  }

  const eligible = toSend.length;
  if (options.dryRun || eligible === 0) {
    return { eligible, sent: 0, skipped, failed: 0 };
  }

  let results: BatchEmailResult[];
  try {
    results = await config.sendBatch(
      event,
      toSend.map((entry) => entry.reg),
      options.reason
    );
  } catch (err) {
    console.error(`[events/reminders] Batch send threw for event ${event.id} (${kind}):`, err);
    return { eligible, sent: 0, skipped, failed: eligible };
  }

  const { succeeded, failedCount } = partitionSucceededEntries(toSend, results);

  if (succeeded.length > 0) {
    const nowTs = Timestamp.fromDate(options.now ?? new Date());
    const regFieldPath = `emailsSent.${config.timestampField}`;
    const eventFieldPath = `remindersSent.${config.timestampField}`;

    const updates: PendingUpdate[] = succeeded.map((entry) => ({
      ref: entry.ref,
      data: {
        [regFieldPath]: nowTs,
        updatedAt: nowTs,
      },
    }));
    updates.push({
      ref: eventRef,
      data: {
        [eventFieldPath]: nowTs,
        updatedAt: nowTs,
      },
    });

    await commitUpdatesInBatches(updates);
  }

  return {
    eligible,
    sent: succeeded.length,
    skipped,
    failed: failedCount,
  };
}

/**
 * Executes an idempotent email campaign (`h24`, `h1`, `postEvent`, `recap`, or `cancellation`)
 * for a single community event, stamping per-registration `emailsSent.*` and event
 * `remindersSent.*` checkpoints in 400-write Firestore batches only for `ok: true` deliveries.
 */
export async function sendEventEmailCampaign(
  eventId: string,
  kind: WebinarEmailKind,
  options: SendEventEmailCampaignOptions = {}
): Promise<SendEventEmailCampaignResult> {
  const eventRef = db.collection(COMMUNITY_EVENTS_COLLECTION).doc(eventId);
  const eventSnap = await eventRef.get();
  if (!eventSnap.exists) {
    throw new Error(`Community event not found: ${eventId}`);
  }

  const event = docToEvent(eventSnap);
  return executeCampaignForEvent(eventRef, event, kind, options);
}

function isWithinRange(date: Date | null, minMs: number, maxMs: number): boolean {
  if (!date) return false;
  const ms = date.getTime();
  return ms >= minMs && ms <= maxMs;
}

async function runReminderPass(
  docs: FirebaseFirestore.QueryDocumentSnapshot<FirebaseFirestore.DocumentData>[],
  kind: "h24" | "h1" | "postEvent",
  now: Date,
  predicate: (event: CommunityEventDoc) => boolean
): Promise<{ eventsProcessed: number; sent: number; failed: number }> {
  let eventsProcessed = 0;
  let sent = 0;
  let failed = 0;

  for (const doc of docs) {
    const event = docToEvent(doc);
    if (!predicate(event)) continue;

    const result = await executeCampaignForEvent(doc.ref, event, kind, { now });
    if (result.sent > 0 || result.failed > 0) {
      eventsProcessed++;
      sent += result.sent;
      failed += result.failed;
    }
  }

  return { eventsProcessed, sent, failed };
}

/**
 * Runs the four idempotent scheduled webinar lifecycle passes:
 * 1. 24h reminders (`startAt` in `[now + 12h, now + 25h]`)
 * 2. 1h reminders (`startAt` in `[now + 5m, now + 90m]`)
 * 3. Post-event AudienceMeter feedback (`status in ["published", "completed"]`, `endAt` in `[now - 24h, now - 30m]`)
 * 4. Auto-complete (`status == "published"`, `endAt < now - 120m`)
 */
export async function runScheduledEventReminders(
  now: Date = new Date()
): Promise<RunScheduledEventRemindersResult> {
  const nowMs = now.getTime();
  const nowTs = Timestamp.fromDate(now);

  // Pass 1: 24h reminders [now + 12h, now + 25h]
  const h24MinMs = nowMs + 12 * HOUR_MS;
  const h24MaxMs = nowMs + 25 * HOUR_MS;
  const h24Snap = await db
    .collection(COMMUNITY_EVENTS_COLLECTION)
    .where("status", "==", "published")
    .where("startAt", ">=", Timestamp.fromDate(new Date(h24MinMs)))
    .where("startAt", "<=", Timestamp.fromDate(new Date(h24MaxMs)))
    .get();

  const h24Result = await runReminderPass(
    h24Snap.docs,
    "h24",
    now,
    (event) =>
      event.status === "published" &&
      event.remindersEnabled?.h24 !== false &&
      isWithinRange(timestampToDate(event.startAt), h24MinMs, h24MaxMs)
  );

  // Pass 2: 1h reminders [now + 5m, now + 90m]
  const h1MinMs = nowMs + 5 * MINUTE_MS;
  const h1MaxMs = nowMs + 90 * MINUTE_MS;
  const h1Snap = await db
    .collection(COMMUNITY_EVENTS_COLLECTION)
    .where("status", "==", "published")
    .where("startAt", ">=", Timestamp.fromDate(new Date(h1MinMs)))
    .where("startAt", "<=", Timestamp.fromDate(new Date(h1MaxMs)))
    .get();

  const h1Result = await runReminderPass(
    h1Snap.docs,
    "h1",
    now,
    (event) =>
      event.status === "published" &&
      event.remindersEnabled?.h1 !== false &&
      isWithinRange(timestampToDate(event.startAt), h1MinMs, h1MaxMs)
  );

  // Pass 3: Post-event AudienceMeter feedback [now - 24h, now - 30m]
  const postMinMs = nowMs - 24 * HOUR_MS;
  const postMaxMs = nowMs - 30 * MINUTE_MS;
  const postEventSnap = await db
    .collection(COMMUNITY_EVENTS_COLLECTION)
    .where("status", "in", ["published", "completed"])
    .where("endAt", ">=", Timestamp.fromDate(new Date(postMinMs)))
    .where("endAt", "<=", Timestamp.fromDate(new Date(postMaxMs)))
    .get();

  const postEventResult = await runReminderPass(
    postEventSnap.docs,
    "postEvent",
    now,
    (event) =>
      (event.status === "published" || event.status === "completed") &&
      event.remindersEnabled?.postEvent !== false &&
      isWithinRange(timestampToDate(event.endAt), postMinMs, postMaxMs) &&
      hasValidAudienceMeterUrl(event)
  );

  // Pass 4: Auto-complete published events whose endAt is >120 minutes in the past
  const autoCompleteCutoffMs = nowMs - 120 * MINUTE_MS;
  const autoCompleteSnap = await db
    .collection(COMMUNITY_EVENTS_COLLECTION)
    .where("status", "==", "published")
    .where("endAt", "<", Timestamp.fromDate(new Date(autoCompleteCutoffMs)))
    .get();

  const autoCompleteUpdates: PendingUpdate[] = [];
  for (const doc of autoCompleteSnap.docs) {
    const event = docToEvent(doc);
    const endAt = timestampToDate(event.endAt);
    if (event.status === "published" && endAt && endAt.getTime() < autoCompleteCutoffMs) {
      autoCompleteUpdates.push({
        ref: doc.ref,
        data: {
          status: "completed",
          updatedAt: nowTs,
        },
      });
    }
  }

  if (autoCompleteUpdates.length > 0) {
    await commitUpdatesInBatches(autoCompleteUpdates);
  }

  return {
    h24Events: h24Result.eventsProcessed,
    h1Events: h1Result.eventsProcessed,
    postEventEvents: postEventResult.eventsProcessed,
    autoCompletedEvents: autoCompleteUpdates.length,
    totalSent: h24Result.sent + h1Result.sent + postEventResult.sent,
    totalFailed: h24Result.failed + h1Result.failed + postEventResult.failed,
  };
}
