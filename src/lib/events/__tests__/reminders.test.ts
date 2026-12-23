import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import {
  timestampToDate,
  type CommunityEventDoc,
  type EventRegistrationDoc,
  type FirestoreTimestampLike,
} from "@/types/communityEvents";
import type { BatchEmailResult } from "@/lib/email";

interface MockDocRef {
  id: string;
  collectionName: string;
}

interface MockFirestoreState {
  events: Map<string, Record<string, unknown>>;
  registrations: Map<string, Record<string, unknown>>;
  batchCommitSizes: number[];
  recordedQueries: Array<{
    collection: string;
    wheres: Array<{ field: string; op: string; value: unknown }>;
  }>;
}

const {
  state,
  mockSend24hBatch,
  mockSend1hBatch,
  mockSendFeedbackBatch,
  mockSendRecapBatch,
  mockSendCancellationBatch,
} = vi.hoisted(() => ({
  state: {
    events: new Map<string, Record<string, unknown>>(),
    registrations: new Map<string, Record<string, unknown>>(),
    batchCommitSizes: [] as number[],
    recordedQueries: [] as Array<{
      collection: string;
      wheres: Array<{ field: string; op: string; value: unknown }>;
    }>,
  } satisfies MockFirestoreState,
  mockSend24hBatch: vi.fn(),
  mockSend1hBatch: vi.fn(),
  mockSendFeedbackBatch: vi.fn(),
  mockSendRecapBatch: vi.fn(),
  mockSendCancellationBatch: vi.fn(),
}));

function getCollectionMap(name: string): Map<string, Record<string, unknown>> {
  if (name === "community_events") return state.events;
  if (name === "event_registrations") return state.registrations;
  throw new Error(`Unexpected collection: ${name}`);
}

function cloneDoc<T>(val: T): T {
  if (val === null || typeof val !== "object") return val;
  if (val instanceof Date) return new Date(val.getTime()) as T;
  if ("toDate" in val && typeof (val as { toDate?: unknown }).toDate === "function") {
    const d = (val as { toDate: () => Date }).toDate();
    return Timestamp.fromDate(d) as unknown as T;
  }
  if (Array.isArray(val)) return val.map(cloneDoc) as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    out[k] = cloneDoc(v);
  }
  return out as T;
}

function applyDotPatch(
  target: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  for (const [key, value] of Object.entries(patch)) {
    if (!key.includes(".")) {
      target[key] = cloneDoc(value);
      continue;
    }
    const parts = key.split(".");
    let cursor: Record<string, unknown> = target;
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      const existing = cursor[part];
      if (!existing || typeof existing !== "object" || Array.isArray(existing)) {
        cursor[part] = {};
      }
      cursor = cursor[part] as Record<string, unknown>;
    }
    cursor[parts[parts.length - 1]] = cloneDoc(value);
  }
  return target;
}

function makeDocRef(collectionName: string, id: string): MockDocRef {
  return {
    id,
    collectionName,
  };
}

function toComparableValue(val: unknown): number | string | boolean | null {
  if (val === null || val === undefined) return null;
  if (typeof val === "boolean" || typeof val === "number") return val;
  if (typeof val === "string") {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? val : parsed;
  }
  const asDate = timestampToDate(val as FirestoreTimestampLike);
  if (asDate) return asDate.getTime();
  return null;
}

function matchesWhere(
  doc: Record<string, unknown>,
  field: string,
  op: string,
  value: unknown
): boolean {
  const raw = doc[field];
  if (op === "==") {
    return raw === value;
  }
  if (op === "!=") {
    return raw !== value;
  }
  if (op === "in" && Array.isArray(value)) {
    return value.includes(raw);
  }
  const left = toComparableValue(raw);
  const right = toComparableValue(value);
  if (left === null || right === null) return false;
  if (op === ">=") return left >= right;
  if (op === "<=") return left <= right;
  if (op === ">") return left > right;
  if (op === "<") return left < right;
  throw new Error(`Unsupported query operator in test mock: ${op}`);
}

function buildQuery(
  collectionName: string,
  wheres: Array<{ field: string; op: string; value: unknown }> = []
) {
  return {
    where(field: string, op: string, value: unknown) {
      return buildQuery(collectionName, [...wheres, { field, op, value }]);
    },
    async get() {
      state.recordedQueries.push({ collection: collectionName, wheres });
      const map = getCollectionMap(collectionName);
      const entries = Array.from(map.entries()).filter(([, doc]) =>
        wheres.every(({ field, op, value }) => matchesWhere(doc, field, op, value))
      );
      const docs = entries.map(([id, doc]) => ({
        id,
        exists: true,
        ref: makeDocRef(collectionName, id),
        data: () => cloneDoc(doc),
      }));
      return {
        empty: docs.length === 0,
        size: docs.length,
        docs,
      };
    },
  };
}

vi.mock("@/lib/firebaseAdmin", () => ({
  db: {
    collection(name: string) {
      return {
        doc(id: string) {
          return {
            ...makeDocRef(name, id),
            async get() {
              const data = getCollectionMap(name).get(id);
              return {
                id,
                exists: data !== undefined,
                ref: makeDocRef(name, id),
                data: () => (data ? cloneDoc(data) : undefined),
              };
            },
          };
        },
        where(field: string, op: string, value: unknown) {
          return buildQuery(name, [{ field, op, value }]);
        },
      };
    },
    batch() {
      const pendingOps: Array<{ ref: MockDocRef; patch: Record<string, unknown> }> = [];
      return {
        update(ref: MockDocRef, patch: Record<string, unknown>) {
          pendingOps.push({ ref, patch });
        },
        async commit() {
          state.batchCommitSizes.push(pendingOps.length);
          for (const { ref, patch } of pendingOps) {
            const map = getCollectionMap(ref.collectionName);
            const existing = map.get(ref.id);
            if (!existing) {
              throw new Error(`Batch update failed: ${ref.collectionName}/${ref.id} not found`);
            }
            map.set(ref.id, applyDotPatch(cloneDoc(existing), patch));
          }
        },
      };
    },
  },
}));

vi.mock("@/lib/events/email", () => ({
  sendEventReminder24hBatch: mockSend24hBatch,
  sendEventReminder1hBatch: mockSend1hBatch,
  sendEventFeedbackBatch: mockSendFeedbackBatch,
  sendEventRecapBatch: mockSendRecapBatch,
  sendEventCancellationBatch: mockSendCancellationBatch,
}));

import { runScheduledEventReminders, sendEventEmailCampaign } from "../reminders";

const NOW = new Date("2026-12-20T12:00:00.000Z");

function offsetMinutes(base: Date, minutes: number): string {
  return new Date(base.getTime() + minutes * 60_000).toISOString();
}

function seedEvent(overrides: Partial<CommunityEventDoc> = {}): CommunityEventDoc {
  const id = overrides.id ?? "evt_default";
  const doc: CommunityEventDoc = {
    id,
    slug: overrides.slug ?? `slug-${id}`,
    title: "AI Agents Live Webinar",
    description: "Deep dive on agent architectures.",
    type: "webinar",
    status: "published",
    isVisible: true,
    visibilityOrder: 0,
    startAt: offsetMinutes(NOW, 24 * 60),
    endAt: offsetMinutes(NOW, 25 * 60),
    timezone: "UTC",
    durationMinutes: 60,
    location: "Online — Google Meet",
    speaker: "Ahsan Ayaz",
    speakers: [{ name: "Ahsan Ayaz", role: "GDE" }],
    speakerProposalId: null,
    bannerImageUrl: null,
    bannerStoragePath: null,
    bodyMarkdown: "# Details",
    recapSummaryMarkdown: null,
    screenshots: [],
    recordingUrls: [],
    meetLink: "https://meet.google.com/secret-link",
    googleCalendarEventId: null,
    hostCalendarEmail: null,
    registrationEnabled: true,
    registrationClosedAt: null,
    capacity: 100,
    registrationCount: 0,
    confirmedCount: 0,
    declinedCount: 0,
    attendedCount: 0,
    formSchema: null,
    audienceMeterPin: "654321",
    audienceMeterUrl: null,
    remindersEnabled: { h24: true, h1: true, postEvent: true },
    remindersSent: {},
    createdBy: "admin_1",
    updatedBy: "admin_1",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };

  const stored: Record<string, unknown> = { ...doc };
  delete stored.id;
  state.events.set(id, stored);
  return doc;
}

function seedRegistration(overrides: Partial<EventRegistrationDoc> = {}): EventRegistrationDoc {
  const id = overrides.id ?? `reg_${state.registrations.size + 1}`;
  const doc: EventRegistrationDoc = {
    id,
    eventId: "evt_default",
    eventSlug: "slug-evt_default",
    name: "Test Attendee",
    email: `${id}@example.com`,
    uid: null,
    answers: {},
    rsvpStatus: "registered",
    rsvpUpdatedAt: null,
    rsvpToken: `rsvp_${id}`,
    joinToken: `join_${id}`,
    attended: false,
    firstJoinedAt: null,
    lastJoinedAt: null,
    joinClickCount: 0,
    emailsSent: {},
    registeredAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    ...overrides,
  };

  const stored: Record<string, unknown> = { ...doc };
  delete stored.id;
  state.registrations.set(id, stored);
  return doc;
}

function okBatchImpl(
  _event: CommunityEventDoc,
  registrations: EventRegistrationDoc[]
): Promise<BatchEmailResult[]> {
  return Promise.resolve(registrations.map((r) => ({ to: r.email, ok: true })));
}

describe("webinar reminders & lifecycle runner", () => {
  beforeEach(() => {
    state.events.clear();
    state.registrations.clear();
    state.batchCommitSizes = [];
    state.recordedQueries = [];
    vi.clearAllMocks();

    mockSend24hBatch.mockImplementation(okBatchImpl);
    mockSend1hBatch.mockImplementation(okBatchImpl);
    mockSendFeedbackBatch.mockImplementation(okBatchImpl);
    mockSendRecapBatch.mockImplementation(okBatchImpl);
    mockSendCancellationBatch.mockImplementation(okBatchImpl);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("24h reminder window ([now + 12h, now + 25h])", () => {
    it("sends only to non-declined registrants missing emailsSent.h24At, stamps ok:true only, and updates remindersSent.h24At", async () => {
      seedEvent({
        id: "evt_24h",
        startAt: offsetMinutes(NOW, 23 * 60),
        endAt: offsetMinutes(NOW, 24 * 60),
      });
      // Outside window (11h -> too close, 26h -> too far) and disabled toggle
      seedEvent({
        id: "evt_too_close",
        startAt: offsetMinutes(NOW, 11 * 60),
        endAt: offsetMinutes(NOW, 12 * 60),
      });
      seedEvent({
        id: "evt_too_far",
        startAt: offsetMinutes(NOW, 26 * 60),
        endAt: offsetMinutes(NOW, 27 * 60),
      });
      seedEvent({
        id: "evt_disabled",
        startAt: offsetMinutes(NOW, 23 * 60 + 30),
        endAt: offsetMinutes(NOW, 24 * 60 + 30),
        remindersEnabled: { h24: false, h1: true, postEvent: true },
      });

      seedRegistration({
        id: "reg_alice",
        eventId: "evt_24h",
        email: "alice@example.com",
        rsvpStatus: "confirmed",
        emailsSent: {},
      });
      seedRegistration({
        id: "reg_bob",
        eventId: "evt_24h",
        email: "bob@example.com",
        rsvpStatus: "registered",
        emailsSent: {},
      });
      seedRegistration({
        id: "reg_declined",
        eventId: "evt_24h",
        email: "declined@example.com",
        rsvpStatus: "declined",
        emailsSent: {},
      });
      seedRegistration({
        id: "reg_already",
        eventId: "evt_24h",
        email: "already@example.com",
        rsvpStatus: "confirmed",
        emailsSent: { h24At: "2026-12-19T12:00:00.000Z" },
      });
      seedRegistration({
        id: "reg_other",
        eventId: "evt_disabled",
        email: "other@example.com",
        rsvpStatus: "registered",
      });

      // Simulate partial delivery failure: Alice succeeds, Bob fails
      mockSend24hBatch.mockResolvedValueOnce([
        { to: "alice@example.com", ok: true },
        { to: "bob@example.com", ok: false, error: "Resend error" },
      ]);

      const summary = await runScheduledEventReminders(NOW);

      expect(summary).toEqual({
        h24Events: 1,
        h1Events: 0,
        postEventEvents: 0,
        autoCompletedEvents: 0,
        totalSent: 1,
        totalFailed: 1,
      });

      expect(mockSend24hBatch).toHaveBeenCalledTimes(1);
      const [calledEvent, calledRegs] = mockSend24hBatch.mock.calls[0];
      expect(calledEvent.id).toBe("evt_24h");
      expect(calledRegs.map((r: EventRegistrationDoc) => r.email)).toEqual([
        "alice@example.com",
        "bob@example.com",
      ]);

      // Alice stamped, Bob NOT stamped, event remindersSent.h24At stamped
      const aliceDoc = state.registrations.get("reg_alice") as unknown as EventRegistrationDoc;
      const bobDoc = state.registrations.get("reg_bob") as unknown as EventRegistrationDoc;
      const declinedDoc = state.registrations.get(
        "reg_declined"
      ) as unknown as EventRegistrationDoc;
      const eventDoc = state.events.get("evt_24h") as unknown as CommunityEventDoc;

      expect(timestampToDate(aliceDoc.emailsSent.h24At)?.toISOString()).toBe(NOW.toISOString());
      expect(bobDoc.emailsSent.h24At).toBeUndefined();
      expect(declinedDoc.emailsSent.h24At).toBeUndefined();
      expect(timestampToDate(eventDoc.remindersSent.h24At)?.toISOString()).toBe(NOW.toISOString());
    });

    it("leaves emailsSent.h24At and remindersSent.h24At unstamped and increments totalFailed when sendEventReminder24hBatch resolves with all ok: false", async () => {
      seedEvent({
        id: "evt_24h_all_false",
        startAt: offsetMinutes(NOW, 23 * 60),
        endAt: offsetMinutes(NOW, 24 * 60),
      });
      seedRegistration({
        id: "reg_fail24",
        eventId: "evt_24h_all_false",
        email: "fail24@example.com",
        rsvpStatus: "confirmed",
        emailsSent: {},
      });

      mockSend24hBatch.mockResolvedValueOnce([
        { to: "fail24@example.com", ok: false, error: "Resend error" },
      ]);

      const summary = await runScheduledEventReminders(NOW);

      expect(summary).toEqual({
        h24Events: 1,
        h1Events: 0,
        postEventEvents: 0,
        autoCompletedEvents: 0,
        totalSent: 0,
        totalFailed: 1,
      });

      const regDoc = state.registrations.get("reg_fail24") as unknown as EventRegistrationDoc;
      const eventDoc = state.events.get("evt_24h_all_false") as unknown as CommunityEventDoc;
      expect(regDoc.emailsSent.h24At).toBeUndefined();
      expect(eventDoc.remindersSent.h24At).toBeUndefined();
      expect(state.batchCommitSizes).toEqual([]);
    });
  });

  describe("1h reminder window ([now + 5m, now + 90m])", () => {
    it("sends h1 reminder to late registrants without h24At and skips declined registrants", async () => {
      seedEvent({
        id: "evt_1h",
        startAt: offsetMinutes(NOW, 45),
        endAt: offsetMinutes(NOW, 105),
      });

      // Late registrant signed up 6h before start -> never received h24At
      seedRegistration({
        id: "reg_late",
        eventId: "evt_1h",
        email: "late@example.com",
        rsvpStatus: "registered",
        emailsSent: {},
      });
      seedRegistration({
        id: "reg_declined",
        eventId: "evt_1h",
        email: "nope@example.com",
        rsvpStatus: "declined",
        emailsSent: {},
      });

      const summary = await runScheduledEventReminders(NOW);

      expect(summary).toEqual({
        h24Events: 0,
        h1Events: 1,
        postEventEvents: 0,
        autoCompletedEvents: 0,
        totalSent: 1,
        totalFailed: 0,
      });

      expect(mockSend1hBatch).toHaveBeenCalledTimes(1);
      const [, regs] = mockSend1hBatch.mock.calls[0];
      expect(regs.map((r: EventRegistrationDoc) => r.email)).toEqual(["late@example.com"]);

      const lateDoc = state.registrations.get("reg_late") as unknown as EventRegistrationDoc;
      const eventDoc = state.events.get("evt_1h") as unknown as CommunityEventDoc;
      expect(timestampToDate(lateDoc.emailsSent.h1At)?.toISOString()).toBe(NOW.toISOString());
      expect(timestampToDate(eventDoc.remindersSent.h1At)?.toISOString()).toBe(NOW.toISOString());
    });
  });

  describe("post-event AudienceMeter feedback ([now - 24h, now - 30m])", () => {
    it("fires for manually completed events, targets attended === true only, and skips events without AudienceMeter config", async () => {
      // Manually marked "completed" 45 minutes after wrap-up
      seedEvent({
        id: "evt_completed_early",
        status: "completed",
        startAt: offsetMinutes(NOW, -105),
        endAt: offsetMinutes(NOW, -45),
        audienceMeterPin: "987654",
        audienceMeterUrl: null,
      });
      // Still published, ended 90 minutes ago, explicit URL
      seedEvent({
        id: "evt_published_ended",
        status: "published",
        startAt: offsetMinutes(NOW, -150),
        endAt: offsetMinutes(NOW, -90),
        audienceMeterPin: null,
        audienceMeterUrl: "https://app.audiencemeter.pro/s/custom",
      });
      // Missing both AudienceMeter pin & url -> must be skipped
      seedEvent({
        id: "evt_no_am",
        status: "completed",
        startAt: offsetMinutes(NOW, -120),
        endAt: offsetMinutes(NOW, -60),
        audienceMeterPin: null,
        audienceMeterUrl: null,
      });
      // Ended only 15m ago -> too soon, must wait for >= 30m
      seedEvent({
        id: "evt_too_recent",
        status: "completed",
        startAt: offsetMinutes(NOW, -75),
        endAt: offsetMinutes(NOW, -15),
        audienceMeterPin: "111222",
      });

      seedRegistration({
        id: "reg_attended",
        eventId: "evt_completed_early",
        email: "attended@example.com",
        rsvpStatus: "confirmed",
        attended: true,
        emailsSent: {},
      });
      seedRegistration({
        id: "reg_no_show",
        eventId: "evt_completed_early",
        email: "noshow@example.com",
        rsvpStatus: "confirmed",
        attended: false,
        emailsSent: {},
      });
      seedRegistration({
        id: "reg_attended_pub",
        eventId: "evt_published_ended",
        email: "attended2@example.com",
        rsvpStatus: "registered",
        attended: true,
        emailsSent: {},
      });
      seedRegistration({
        id: "reg_no_am_att",
        eventId: "evt_no_am",
        email: "skipme@example.com",
        attended: true,
        emailsSent: {},
      });

      const summary = await runScheduledEventReminders(NOW);

      expect(summary).toEqual({
        h24Events: 0,
        h1Events: 0,
        postEventEvents: 2,
        autoCompletedEvents: 0,
        totalSent: 2,
        totalFailed: 0,
      });

      expect(mockSendFeedbackBatch).toHaveBeenCalledTimes(2);
      const sentEventIds = mockSendFeedbackBatch.mock.calls.map(([ev]) => ev.id);
      expect(sentEventIds).toEqual(
        expect.arrayContaining(["evt_completed_early", "evt_published_ended"])
      );
      expect(sentEventIds).not.toContain("evt_no_am");
      expect(sentEventIds).not.toContain("evt_too_recent");

      const earlyCall = mockSendFeedbackBatch.mock.calls.find(
        ([ev]) => ev.id === "evt_completed_early"
      );
      expect(earlyCall?.[1].map((r: EventRegistrationDoc) => r.email)).toEqual([
        "attended@example.com",
      ]);

      const noShowDoc = state.registrations.get("reg_no_show") as unknown as EventRegistrationDoc;
      expect(noShowDoc.emailsSent.postEventAt).toBeUndefined();

      const noAmEvent = state.events.get("evt_no_am") as unknown as CommunityEventDoc;
      expect(noAmEvent.remindersSent.postEventAt).toBeUndefined();
    });

    it("catches up post-event feedback up to 24h after endAt and skips events ended >24h ago", async () => {
      seedEvent({
        id: "evt_within_24h",
        status: "completed",
        startAt: offsetMinutes(NOW, -21 * 60),
        endAt: offsetMinutes(NOW, -20 * 60),
        audienceMeterPin: "242424",
      });
      seedEvent({
        id: "evt_past_24h",
        status: "completed",
        startAt: offsetMinutes(NOW, -26 * 60),
        endAt: offsetMinutes(NOW, -25 * 60),
        audienceMeterPin: "252525",
      });
      seedRegistration({
        id: "reg_20h",
        eventId: "evt_within_24h",
        email: "latefeedback@example.com",
        attended: true,
      });
      seedRegistration({
        id: "reg_25h",
        eventId: "evt_past_24h",
        email: "toolate@example.com",
        attended: true,
      });

      const summary = await runScheduledEventReminders(NOW);
      expect(summary.postEventEvents).toBe(1);
      expect(summary.totalSent).toBe(1);
      expect(mockSendFeedbackBatch).toHaveBeenCalledTimes(1);
      expect(mockSendFeedbackBatch.mock.calls[0][0].id).toBe("evt_within_24h");
    });
  });

  describe("idempotency", () => {
    it("sends zero emails when runScheduledEventReminders(now) runs twice in a row", async () => {
      seedEvent({
        id: "evt_24h",
        startAt: offsetMinutes(NOW, 24 * 60),
        endAt: offsetMinutes(NOW, 25 * 60),
      });
      seedRegistration({
        id: "reg_1",
        eventId: "evt_24h",
        email: "one@example.com",
        rsvpStatus: "confirmed",
      });

      seedEvent({
        id: "evt_1h",
        startAt: offsetMinutes(NOW, 60),
        endAt: offsetMinutes(NOW, 120),
      });
      seedRegistration({
        id: "reg_2",
        eventId: "evt_1h",
        email: "two@example.com",
        rsvpStatus: "registered",
      });

      seedEvent({
        id: "evt_post",
        status: "published",
        startAt: offsetMinutes(NOW, -200),
        endAt: offsetMinutes(NOW, -140),
        audienceMeterPin: "555555",
      });
      seedRegistration({
        id: "reg_3",
        eventId: "evt_post",
        email: "three@example.com",
        attended: true,
      });

      const first = await runScheduledEventReminders(NOW);
      expect(first).toEqual({
        h24Events: 1,
        h1Events: 1,
        postEventEvents: 1,
        autoCompletedEvents: 1,
        totalSent: 3,
        totalFailed: 0,
      });

      vi.clearAllMocks();

      const second = await runScheduledEventReminders(NOW);
      expect(second).toEqual({
        h24Events: 0,
        h1Events: 0,
        postEventEvents: 0,
        autoCompletedEvents: 0,
        totalSent: 0,
        totalFailed: 0,
      });

      expect(mockSend24hBatch).not.toHaveBeenCalled();
      expect(mockSend1hBatch).not.toHaveBeenCalled();
      expect(mockSendFeedbackBatch).not.toHaveBeenCalled();
    });
  });

  describe("auto-complete (>120 minutes past endAt)", () => {
    it("transitions published events ended >120m ago to completed and leaves 60m-ago events published", async () => {
      seedEvent({
        id: "evt_stale",
        status: "published",
        startAt: offsetMinutes(NOW, -190),
        endAt: offsetMinutes(NOW, -130),
        audienceMeterPin: null,
        audienceMeterUrl: null,
      });
      seedEvent({
        id: "evt_recent",
        status: "published",
        startAt: offsetMinutes(NOW, -120),
        endAt: offsetMinutes(NOW, -60),
        audienceMeterPin: null,
        audienceMeterUrl: null,
      });
      seedEvent({
        id: "evt_exact_120",
        status: "published",
        startAt: offsetMinutes(NOW, -180),
        endAt: offsetMinutes(NOW, -120),
        audienceMeterPin: null,
        audienceMeterUrl: null,
      });
      seedEvent({
        id: "evt_already_completed",
        status: "completed",
        startAt: offsetMinutes(NOW, -500),
        endAt: offsetMinutes(NOW, -440),
        audienceMeterPin: null,
        audienceMeterUrl: null,
      });

      const summary = await runScheduledEventReminders(NOW);
      expect(summary.autoCompletedEvents).toBe(1);

      expect((state.events.get("evt_stale") as unknown as CommunityEventDoc).status).toBe(
        "completed"
      );
      expect((state.events.get("evt_recent") as unknown as CommunityEventDoc).status).toBe(
        "published"
      );
      expect((state.events.get("evt_exact_120") as unknown as CommunityEventDoc).status).toBe(
        "published"
      );
    });
  });

  describe("sendEventEmailCampaign", () => {
    it("supports dryRun without sending or writing, and forceResend ignores prior emailsSent timestamps", async () => {
      seedEvent({ id: "evt_manual" });
      seedRegistration({
        id: "reg_unsent",
        eventId: "evt_manual",
        email: "unsent@example.com",
        rsvpStatus: "confirmed",
        emailsSent: {},
      });
      seedRegistration({
        id: "reg_sent",
        eventId: "evt_manual",
        email: "sent@example.com",
        rsvpStatus: "registered",
        emailsSent: { recapAt: "2026-12-19T10:00:00.000Z" },
      });
      seedRegistration({
        id: "reg_declined",
        eventId: "evt_manual",
        email: "declined@example.com",
        rsvpStatus: "declined",
      });

      const dryResult = await sendEventEmailCampaign("evt_manual", "recap", { dryRun: true });
      expect(dryResult).toEqual({
        eligible: 1,
        sent: 0,
        skipped: 1,
        failed: 0,
      });
      expect(mockSendRecapBatch).not.toHaveBeenCalled();
      expect(state.batchCommitSizes).toEqual([]);

      const forcedResult = await sendEventEmailCampaign("evt_manual", "recap", {
        forceResend: true,
      });
      expect(forcedResult).toEqual({
        eligible: 2,
        sent: 2,
        skipped: 0,
        failed: 0,
      });
      expect(mockSendRecapBatch).toHaveBeenCalledTimes(1);
      expect(mockSendRecapBatch.mock.calls[0][1].map((r: EventRegistrationDoc) => r.email)).toEqual(
        ["unsent@example.com", "sent@example.com"]
      );
    });

    it("supports audience='attended' override for recap so only attended participants receive it, and subsequent nonDeclined sends skip already-emailed attendees", async () => {
      seedEvent({ id: "evt_recap_audience" });
      seedRegistration({
        id: "reg_attended",
        eventId: "evt_recap_audience",
        email: "attended@example.com",
        rsvpStatus: "confirmed",
        attended: true,
        emailsSent: {},
      });
      seedRegistration({
        id: "reg_noshow",
        eventId: "evt_recap_audience",
        email: "noshow@example.com",
        rsvpStatus: "confirmed",
        attended: false,
        emailsSent: {},
      });
      seedRegistration({
        id: "reg_declined",
        eventId: "evt_recap_audience",
        email: "declined@example.com",
        rsvpStatus: "declined",
        attended: false,
        emailsSent: {},
      });

      const attendedDry = await sendEventEmailCampaign("evt_recap_audience", "recap", {
        audience: "attended",
        dryRun: true,
      });
      expect(attendedDry).toEqual({
        eligible: 1,
        sent: 0,
        skipped: 0,
        failed: 0,
      });

      const attendedSent = await sendEventEmailCampaign("evt_recap_audience", "recap", {
        audience: "attended",
        now: NOW,
      });
      expect(attendedSent).toEqual({
        eligible: 1,
        sent: 1,
        skipped: 0,
        failed: 0,
      });
      expect(mockSendRecapBatch).toHaveBeenCalledTimes(1);
      expect(mockSendRecapBatch.mock.calls[0][1].map((r: EventRegistrationDoc) => r.email)).toEqual(
        ["attended@example.com"]
      );

      // Sending to all non-declined registrants afterwards skips the attendee who already received it
      const restSent = await sendEventEmailCampaign("evt_recap_audience", "recap", {
        audience: "nonDeclined",
        now: NOW,
      });
      expect(restSent).toEqual({
        eligible: 1,
        sent: 1,
        skipped: 1,
        failed: 0,
      });
      expect(mockSendRecapBatch).toHaveBeenCalledTimes(2);
      expect(mockSendRecapBatch.mock.calls[1][1].map((r: EventRegistrationDoc) => r.email)).toEqual(
        ["noshow@example.com"]
      );
    });

    it("forwards cancellation reason to sendEventCancellationBatch and stamps cancellationAt", async () => {
      seedEvent({ id: "evt_cancel", status: "cancelled" });
      seedRegistration({
        id: "reg_c1",
        eventId: "evt_cancel",
        email: "c1@example.com",
        rsvpStatus: "confirmed",
      });

      const result = await sendEventEmailCampaign("evt_cancel", "cancellation", {
        reason: "Speaker unavailable",
      });
      expect(result).toEqual({ eligible: 1, sent: 1, skipped: 0, failed: 0 });
      expect(mockSendCancellationBatch).toHaveBeenCalledWith(
        expect.objectContaining({ id: "evt_cancel" }),
        [expect.objectContaining({ email: "c1@example.com" })],
        "Speaker unavailable"
      );

      const evDoc = state.events.get("evt_cancel") as unknown as CommunityEventDoc;
      expect(evDoc.remindersSent.cancellationAt).toBeTruthy();
    });

    it("chunks Firestore batch updates at 400 writes per batch", async () => {
      seedEvent({ id: "evt_large" });
      for (let i = 0; i < 450; i++) {
        seedRegistration({
          id: `reg_bulk_${i}`,
          eventId: "evt_large",
          email: `user${i}@example.com`,
          rsvpStatus: "registered",
        });
      }

      const result = await sendEventEmailCampaign("evt_large", "h1");
      expect(result).toEqual({
        eligible: 450,
        sent: 450,
        skipped: 0,
        failed: 0,
      });

      // 450 registration updates + 1 event remindersSent update = 451 writes -> [400, 51]
      expect(state.batchCommitSizes).toEqual([400, 51]);
    });

    it("throws when eventId does not exist and avoids stamping remindersSent when all deliveries fail", async () => {
      await expect(sendEventEmailCampaign("missing_evt", "h24")).rejects.toThrow(/not found/i);

      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      seedEvent({
        id: "evt_all_fail",
        startAt: Timestamp.fromDate(new Date(offsetMinutes(NOW, 60))),
        endAt: Timestamp.fromDate(new Date(offsetMinutes(NOW, 120))),
      });
      seedRegistration({
        id: "reg_fail_1",
        eventId: "evt_all_fail",
        email: "fail1@example.com",
        rsvpStatus: "confirmed",
      });
      mockSend1hBatch.mockRejectedValueOnce(new Error("Resend outage"));

      const summary = await runScheduledEventReminders(NOW);
      expect(summary).toEqual({
        h24Events: 0,
        h1Events: 1,
        postEventEvents: 0,
        autoCompletedEvents: 0,
        totalSent: 0,
        totalFailed: 1,
      });
      expect(errorSpy).toHaveBeenCalled();

      const evDoc = state.events.get("evt_all_fail") as unknown as CommunityEventDoc;
      const regDoc = state.registrations.get("reg_fail_1") as unknown as EventRegistrationDoc;
      expect(evDoc.remindersSent.h1At).toBeUndefined();
      expect(regDoc.emailsSent.h1At).toBeUndefined();
      expect(state.batchCommitSizes).toEqual([]);
    });
  });
});
