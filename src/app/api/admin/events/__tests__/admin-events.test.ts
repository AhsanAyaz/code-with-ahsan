import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

interface MockStorageEntry {
  exists: boolean;
}

interface MockState {
  events: Map<string, Record<string, unknown>>;
  registrations: Map<string, Record<string, unknown>>;
  storageFiles: Map<string, MockStorageEntry>;
  storageEnabled: boolean;
  failNextBatchCommit: boolean;
  nextAutoId: number;
  writes: {
    setCount: number;
    updateCount: number;
    deleteCount: number;
    batchCommits: number;
    transactionCount: number;
  };
}

let txQueue: Promise<unknown> = Promise.resolve();

const {
  state,
  mockCreateWebinarCalendarEvent,
  mockUpdateWebinarCalendarEvent,
  mockDeleteWebinarCalendarEvent,
  mockSendEventEmailCampaign,
  mockSendEventConfirmationEmail,
  mockRevalidatePath,
  mockGetSignedUrl,
  mockDeleteFiles,
} = vi.hoisted(() => ({
  state: {
    events: new Map<string, Record<string, unknown>>(),
    registrations: new Map<string, Record<string, unknown>>(),
    storageFiles: new Map<string, MockStorageEntry>(),
    storageEnabled: true as boolean,
    failNextBatchCommit: false as boolean,
    nextAutoId: 1,
    writes: {
      setCount: 0,
      updateCount: 0,
      deleteCount: 0,
      batchCommits: 0,
      transactionCount: 0,
    },
  } satisfies MockState,
  mockCreateWebinarCalendarEvent: vi.fn(),
  mockUpdateWebinarCalendarEvent: vi.fn(),
  mockDeleteWebinarCalendarEvent: vi.fn(),
  mockSendEventEmailCampaign: vi.fn(),
  mockSendEventConfirmationEmail: vi.fn(),
  mockRevalidatePath: vi.fn(),
  mockGetSignedUrl: vi.fn(),
  mockDeleteFiles: vi.fn(),
}));

function getCollectionMap(name: string): Map<string, Record<string, unknown>> {
  if (name === "community_events") return state.events;
  if (name === "event_registrations") return state.registrations;
  throw new Error(`Unexpected collection: ${name}`);
}

function cloneDoc<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if ("toDate" in value && typeof (value as { toDate?: unknown }).toDate === "function") {
    return makeFakeTimestamp((value as { toDate: () => Date }).toDate()) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneDoc(item)) as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = cloneDoc(v);
  }
  return out as T;
}

function applyDotPatch(
  target: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  for (const [key, value] of Object.entries(patch)) {
    const isDelete =
      value !== null &&
      typeof value === "object" &&
      "__delete" in value &&
      (value as { __delete?: unknown }).__delete === true;

    if (!key.includes(".")) {
      if (isDelete) {
        delete target[key];
      } else {
        target[key] = cloneDoc(value);
      }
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
    const leaf = parts[parts.length - 1];
    if (isDelete) {
      delete cursor[leaf];
    } else {
      cursor[leaf] = cloneDoc(value);
    }
  }
  return target;
}

function makeDocRef(collectionName: string, id: string) {
  return {
    id,
    collectionName,
    path: `${collectionName}/${id}`,
    async get() {
      const data = getCollectionMap(collectionName).get(id);
      return {
        id,
        exists: data !== undefined,
        ref: makeDocRef(collectionName, id),
        data: () => (data ? cloneDoc(data) : undefined),
      };
    },
    async set(data: Record<string, unknown>) {
      state.writes.setCount += 1;
      getCollectionMap(collectionName).set(id, cloneDoc(data));
    },
    async update(patch: Record<string, unknown>) {
      state.writes.updateCount += 1;
      const map = getCollectionMap(collectionName);
      const existing = map.get(id);
      if (!existing) throw new Error(`Doc ${collectionName}/${id} not found`);
      map.set(id, applyDotPatch(cloneDoc(existing), patch));
    },
    async delete() {
      state.writes.deleteCount += 1;
      getCollectionMap(collectionName).delete(id);
    },
  };
}

function toSortableMs(value: unknown): number {
  if (!value) return 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") return new Date(value).getTime() || 0;
  if (typeof value === "object") {
    if ("toDate" in value && typeof (value as { toDate?: unknown }).toDate === "function") {
      return (value as { toDate: () => Date }).toDate().getTime();
    }
    if ("_seconds" in value && typeof (value as { _seconds?: unknown })._seconds === "number") {
      return (value as { _seconds: number })._seconds * 1000;
    }
  }
  return 0;
}

function buildQuery(
  collectionName: string,
  wheres: Array<{ field: string; op: string; value: unknown }> = [],
  orders: Array<{ field: string; dir: "asc" | "desc" }> = [],
  limitCount: number | null = null
) {
  return {
    where(field: string, op: string, value: unknown) {
      return buildQuery(collectionName, [...wheres, { field, op, value }], orders, limitCount);
    },
    orderBy(field: string, dir: "asc" | "desc" = "asc") {
      return buildQuery(collectionName, wheres, [...orders, { field, dir }], limitCount);
    },
    limit(n: number) {
      return buildQuery(collectionName, wheres, orders, n);
    },
    async get() {
      const map = getCollectionMap(collectionName);
      let entries = Array.from(map.entries()).filter(([, doc]) =>
        wheres.every(({ field, op, value }) => {
          const val = doc[field];
          if (op === "==") return val === value;
          if (op === "in" && Array.isArray(value)) return value.includes(val);
          return false;
        })
      );

      for (const order of orders) {
        entries.sort(([, a], [, b]) => {
          const aMs = toSortableMs(a[order.field]);
          const bMs = toSortableMs(b[order.field]);
          return order.dir === "desc" ? bMs - aMs : aMs - bMs;
        });
      }

      if (limitCount !== null) {
        entries = entries.slice(0, limitCount);
      }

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

function makeFakeTimestamp(date: Date) {
  return {
    _seconds: Math.floor(date.getTime() / 1000),
    _nanoseconds: (date.getTime() % 1000) * 1e6,
    toDate: () => new Date(date.getTime()),
    toMillis: () => date.getTime(),
  };
}

const storageMock = {
  name: "code-with-ahsan-test.appspot.com",
  file(storagePath: string) {
    return {
      async exists(): Promise<[boolean]> {
        return [state.storageFiles.get(storagePath)?.exists === true];
      },
      async delete() {
        state.storageFiles.delete(storagePath);
      },
      getSignedUrl: mockGetSignedUrl,
    };
  },
  deleteFiles: mockDeleteFiles,
};

vi.mock(
  "@/lib/adminAccess/server",
  async () => (await import("@/lib/adminAccess/testing")).adminAccessServerMock
);

vi.mock("@/lib/firebaseAdmin", () => ({
  db: {
    collection(name: string) {
      return {
        doc(id?: string) {
          const resolvedId = id ?? `evt-${state.nextAutoId++}`;
          return makeDocRef(name, resolvedId);
        },
        where(field: string, op: string, value: unknown) {
          return buildQuery(name, [{ field, op, value }]);
        },
        orderBy(field: string, dir: "asc" | "desc" = "asc") {
          return buildQuery(name, [], [{ field, dir }]);
        },
        async get() {
          return buildQuery(name).get();
        },
      };
    },
    batch() {
      const ops: Array<() => Promise<void>> = [];
      return {
        update(ref: ReturnType<typeof makeDocRef>, patch: Record<string, unknown>) {
          ops.push(() => ref.update(patch));
        },
        delete(ref: ReturnType<typeof makeDocRef>) {
          ops.push(() => ref.delete());
        },
        async commit() {
          if (state.failNextBatchCommit) {
            state.failNextBatchCommit = false;
            throw new Error("Simulated batch commit failure");
          }
          state.writes.batchCommits += 1;
          for (const op of ops) {
            await op();
          }
        },
      };
    },
    runTransaction<T>(
      fn: (tx: {
        get: (
          ref: ReturnType<typeof makeDocRef>
        ) => ReturnType<ReturnType<typeof makeDocRef>["get"]>;
        update: (ref: ReturnType<typeof makeDocRef>, patch: Record<string, unknown>) => void;
        set: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>) => void;
        delete: (ref: ReturnType<typeof makeDocRef>) => void;
      }) => Promise<T>
    ): Promise<T> {
      const run = txQueue.then(async () => {
        state.writes.transactionCount += 1;
        const bufferedWrites: Array<() => Promise<void>> = [];
        const tx = {
          get: (ref: ReturnType<typeof makeDocRef>) => ref.get(),
          update: (ref: ReturnType<typeof makeDocRef>, patch: Record<string, unknown>) => {
            bufferedWrites.push(() => ref.update(patch));
          },
          set: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>) => {
            bufferedWrites.push(() => ref.set(data));
          },
          delete: (ref: ReturnType<typeof makeDocRef>) => {
            bufferedWrites.push(() => ref.delete());
          },
        };
        const result = await fn(tx);
        for (const write of bufferedWrites) {
          await write();
        }
        return result;
      });
      txQueue = run.catch(() => undefined);
      return run;
    },
  },
  get storage() {
    return state.storageEnabled ? storageMock : null;
  },
}));

vi.mock("firebase-admin/firestore", () => ({
  Timestamp: {
    fromDate: (d: Date) => makeFakeTimestamp(d),
    now: () => makeFakeTimestamp(new Date()),
  },
  FieldValue: {
    delete: () => ({ __delete: true }),
    serverTimestamp: () => makeFakeTimestamp(new Date()),
  },
}));

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
}));

vi.mock("@/lib/google-calendar", () => ({
  createWebinarCalendarEvent: mockCreateWebinarCalendarEvent,
  updateWebinarCalendarEvent: mockUpdateWebinarCalendarEvent,
  deleteWebinarCalendarEvent: mockDeleteWebinarCalendarEvent,
}));

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(),
  sendEmailBatch: vi.fn(),
}));

vi.mock("@/lib/events/reminders", () => ({
  sendEventEmailCampaign: mockSendEventEmailCampaign,
}));

vi.mock("@/lib/events/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/events/email")>();
  return {
    ...actual,
    sendEventConfirmationEmail: mockSendEventConfirmationEmail,
  };
});

import { actAs, logAdminActionMock } from "@/lib/adminAccess/testing";
import { registrationDocId } from "@/types/communityEvents";
import { isEventStoragePath } from "../shared";
import { GET as listEventsGET, POST as createEventPOST } from "../route";
import {
  GET as getEventGET,
  PATCH as patchEventPATCH,
  DELETE as deleteEventDELETE,
} from "../[eventId]/route";
import { POST as meetPOST } from "../[eventId]/meet/route";
import { POST as cancelPOST } from "../[eventId]/cancel/route";
import { POST as uploadUrlPOST } from "../[eventId]/media/upload-url/route";
import { POST as finalizeMediaPOST, DELETE as deleteMediaDELETE } from "../[eventId]/media/route";
import {
  GET as registrationsGET,
  POST as registrationsPOST,
  maxDuration as registrationsMaxDuration,
} from "../[eventId]/registrations/route";
import { POST as emailsPOST } from "../[eventId]/emails/route";

function makeRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-token" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function eventParams(eventId: string) {
  return { params: Promise.resolve({ eventId }) };
}

function seedEvent(id: string, overrides: Record<string, unknown> = {}) {
  const startAt = new Date("2026-12-20T15:00:00.000Z");
  const endAt = new Date("2026-12-20T16:00:00.000Z");
  const base: Record<string, unknown> = {
    id,
    slug: `webinar-${id}`,
    title: `Webinar ${id}`,
    description: "Deep dive into AI agents.",
    type: "webinar",
    status: "published",
    isVisible: true,
    visibilityOrder: 0,
    startAt: makeFakeTimestamp(startAt),
    endAt: makeFakeTimestamp(endAt),
    timezone: "UTC",
    durationMinutes: 60,
    location: "Online — Google Meet",
    speaker: "Ahsan Ayaz",
    speakers: [{ name: "Ahsan Ayaz", role: "GDE" }],
    speakerProposalId: null,
    bannerImageUrl: null,
    bannerStoragePath: null,
    bodyMarkdown: "# Agenda",
    recapSummaryMarkdown: null,
    screenshots: [],
    recordingUrls: [],
    meetLink: "https://meet.google.com/abc-defg-hij",
    googleCalendarEventId: "cal-evt-1",
    hostCalendarEmail: "ahsan.ubitian@gmail.com",
    registrationEnabled: true,
    registrationClosedAt: null,
    capacity: 100,
    registrationCount: 2,
    confirmedCount: 1,
    declinedCount: 0,
    attendedCount: 1,
    formSchema: null,
    audienceMeterPin: "123456",
    audienceMeterUrl: null,
    remindersEnabled: { h24: true, h1: true, postEvent: true },
    remindersSent: {},
    createdBy: "admin-1",
    updatedBy: "admin-1",
    createdAt: makeFakeTimestamp(new Date("2026-12-01T10:00:00.000Z")),
    updatedAt: makeFakeTimestamp(new Date("2026-12-01T10:00:00.000Z")),
    ...overrides,
  };
  state.events.set(id, base);
  return base;
}

function seedRegistration(id: string, eventId: string, overrides: Record<string, unknown> = {}) {
  const base: Record<string, unknown> = {
    id,
    eventId,
    eventSlug: `webinar-${eventId}`,
    name: "Jane Doe",
    email: `${id}@example.com`,
    uid: null,
    answers: { speakerQuestion: "How does routing work?" },
    rsvpStatus: "confirmed",
    rsvpUpdatedAt: makeFakeTimestamp(new Date("2026-12-02T10:00:00.000Z")),
    rsvpToken: `rsvp-secret-${id}`,
    joinToken: `join-secret-${id}`,
    attended: false,
    firstJoinedAt: null,
    lastJoinedAt: null,
    joinClickCount: 0,
    emailsSent: {
      confirmationAt: makeFakeTimestamp(new Date("2026-12-02T09:00:00.000Z")),
    },
    registeredAt: makeFakeTimestamp(new Date("2026-12-02T09:00:00.000Z")),
    updatedAt: makeFakeTimestamp(new Date("2026-12-02T09:00:00.000Z")),
    ...overrides,
  };
  state.registrations.set(id, base);
  return base;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.events.clear();
  state.registrations.clear();
  state.storageFiles.clear();
  state.storageEnabled = true;
  state.failNextBatchCommit = false;
  state.nextAutoId = 1;
  state.writes = {
    setCount: 0,
    updateCount: 0,
    deleteCount: 0,
    batchCommits: 0,
    transactionCount: 0,
  };
  txQueue = Promise.resolve();
  actAs("admin");

  mockCreateWebinarCalendarEvent.mockResolvedValue({
    calendarEventId: "cal-created-1",
    meetLink: "https://meet.google.com/new-meet-url",
    hostCalendarEmail: "ahsan.ubitian@gmail.com",
  });
  mockUpdateWebinarCalendarEvent.mockResolvedValue(true);
  mockDeleteWebinarCalendarEvent.mockResolvedValue(true);
  mockSendEventEmailCampaign.mockResolvedValue({
    eligible: 3,
    sent: 3,
    skipped: 0,
    failed: 0,
  });
  mockGetSignedUrl.mockResolvedValue(["https://storage.googleapis.com/signed-put-url"]);
  mockDeleteFiles.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET & POST /api/admin/events", () => {
  it("lists events sorted by startAt desc and filters by status", async () => {
    seedEvent("ev-early", {
      status: "draft",
      startAt: makeFakeTimestamp(new Date("2026-12-10T15:00:00.000Z")),
    });
    seedEvent("ev-late", {
      status: "published",
      startAt: makeFakeTimestamp(new Date("2026-12-25T15:00:00.000Z")),
    });

    const allRes = await listEventsGET(makeRequest("http://localhost/api/admin/events", "GET"));
    expect(allRes.status).toBe(200);
    const allJson = await allRes.json();
    expect(allJson.events.map((e: { id: string }) => e.id)).toEqual(["ev-late", "ev-early"]);
    expect(typeof allJson.events[0].startAt).toBe("string");

    const pubRes = await listEventsGET(
      makeRequest("http://localhost/api/admin/events?status=published", "GET")
    );
    expect(pubRes.status).toBe(200);
    const pubJson = await pubRes.json();
    expect(pubJson.events.map((e: { id: string }) => e.id)).toEqual(["ev-late"]);
  });

  it("rejects duplicate slug in Firestore with 409", async () => {
    seedEvent("existing-1", { slug: "dup-webinar" });

    const res = await createEventPOST(
      makeRequest("http://localhost/api/admin/events", "POST", {
        title: "Duplicate Webinar",
        slug: "dup-webinar",
        startAt: "2026-12-20T15:00:00.000Z",
      })
    );

    expect(res.status).toBe(409);
    expect(state.writes.setCount).toBe(0);
  });

  it("rejects duplicate slug taken by legacy MDX archive with 409", async () => {
    const res = await createEventPOST(
      makeRequest("http://localhost/api/admin/events", "POST", {
        title: "Colliding With MDX",
        slug: "cwa-tech-summit-2027",
        startAt: "2026-12-20T15:00:00.000Z",
      })
    );

    expect(res.status).toBe(409);
    expect(state.writes.setCount).toBe(0);
  });

  it("creates draft with defaults, logs events.create, and calls revalidatePath", async () => {
    actAs("moderator");

    const res = await createEventPOST(
      makeRequest("http://localhost/api/admin/events", "POST", {
        title: "Building AI Agents",
        slug: "building-ai-agents",
        startAt: "2026-12-22T15:00:00.000Z",
      })
    );

    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.event).toMatchObject({
      id: "evt-1",
      slug: "building-ai-agents",
      title: "Building AI Agents",
      type: "webinar",
      status: "draft",
      durationMinutes: 60,
      capacity: 100,
      registrationEnabled: true,
      registrationCount: 0,
      confirmedCount: 0,
      declinedCount: 0,
      attendedCount: 0,
    });
    expect(json.event.endAt).toBe("2026-12-22T16:00:00.000Z");

    expect(logAdminActionMock).toHaveBeenCalledWith(
      expect.objectContaining({ role: "moderator" }),
      "events.create",
      { type: "community_event", id: "evt-1", label: "Building AI Agents" },
      expect.objectContaining({ slug: "building-ai-agents" })
    );
    expect(mockRevalidatePath).toHaveBeenCalledWith("/events");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/events/building-ai-agents");
  });
});

describe("GET, PATCH, DELETE /api/admin/events/[eventId]", () => {
  it("GET returns event or 404 when missing", async () => {
    seedEvent("ev-1");
    const okRes = await getEventGET(
      makeRequest("http://localhost/api/admin/events/ev-1", "GET"),
      eventParams("ev-1")
    );
    expect(okRes.status).toBe(200);
    expect((await okRes.json()).event.id).toBe("ev-1");

    const missRes = await getEventGET(
      makeRequest("http://localhost/api/admin/events/missing", "GET"),
      eventParams("missing")
    );
    expect(missRes.status).toBe(404);

    const slashIdRes = await getEventGET(
      makeRequest("http://localhost/api/admin/events/ev-1/nested", "GET"),
      eventParams("ev-1/nested")
    );
    expect(slashIdRes.status).toBe(404);
  });

  it("PATCH moving startAt forward by >60 minutes on a published event clears h24At/h1At on event and registrations", async () => {
    const sentAt = makeFakeTimestamp(new Date("2026-12-19T15:00:00.000Z"));
    seedEvent("ev-resched", {
      status: "published",
      startAt: makeFakeTimestamp(new Date("2026-12-20T15:00:00.000Z")),
      endAt: makeFakeTimestamp(new Date("2026-12-20T16:00:00.000Z")),
      remindersSent: { h24At: sentAt, h1At: sentAt, postEventAt: sentAt },
    });
    seedRegistration("reg-1", "ev-resched", {
      emailsSent: { confirmationAt: sentAt, h24At: sentAt, h1At: sentAt },
    });
    seedRegistration("reg-2", "ev-resched", {
      emailsSent: { confirmationAt: sentAt, h24At: sentAt },
    });
    seedRegistration("reg-other", "other-event", {
      emailsSent: { h24At: sentAt, h1At: sentAt },
    });

    const res = await patchEventPATCH(
      makeRequest("http://localhost/api/admin/events/ev-resched", "PATCH", {
        startAt: "2026-12-20T17:00:00.000Z",
      }),
      eventParams("ev-resched")
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.remindersReset).toBe(true);
    expect(json.event.remindersSent.h24At).toBeNull();
    expect(json.event.remindersSent.h1At).toBeNull();
    expect(json.event.remindersSent.postEventAt).toBe("2026-12-19T15:00:00.000Z");

    const r1 = state.registrations.get("reg-1") as { emailsSent: Record<string, unknown> };
    const r2 = state.registrations.get("reg-2") as { emailsSent: Record<string, unknown> };
    const rOther = state.registrations.get("reg-other") as { emailsSent: Record<string, unknown> };
    expect(r1.emailsSent.h24At).toBeNull();
    expect(r1.emailsSent.h1At).toBeNull();
    expect(r1.emailsSent.confirmationAt).toBeTruthy();
    expect(r2.emailsSent.h24At).toBeNull();
    expect(r2.emailsSent.h1At).toBeNull();
    expect(rOther.emailsSent.h24At).toBeTruthy();
    expect(state.writes.batchCommits).toBe(1);
    expect(mockRevalidatePath).toHaveBeenCalledWith("/events");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/events/webinar-ev-resched");
  });

  it("PATCH shifting startAt by 15 minutes does NOT reset h24At/h1At", async () => {
    const sentAt = makeFakeTimestamp(new Date("2026-12-19T15:00:00.000Z"));
    seedEvent("ev-minor-shift", {
      status: "published",
      startAt: makeFakeTimestamp(new Date("2026-12-20T15:00:00.000Z")),
      endAt: makeFakeTimestamp(new Date("2026-12-20T16:00:00.000Z")),
      remindersSent: { h24At: sentAt, h1At: sentAt },
    });
    seedRegistration("reg-1", "ev-minor-shift", {
      emailsSent: { h24At: sentAt, h1At: sentAt },
    });

    const res = await patchEventPATCH(
      makeRequest("http://localhost/api/admin/events/ev-minor-shift", "PATCH", {
        startAt: "2026-12-20T15:15:00.000Z",
      }),
      eventParams("ev-minor-shift")
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.remindersReset).toBe(false);
    expect(json.event.remindersSent.h24At).toBe("2026-12-19T15:00:00.000Z");
    const r1 = state.registrations.get("reg-1") as { emailsSent: Record<string, unknown> };
    expect(r1.emailsSent.h24At).toBeTruthy();
    expect(state.writes.batchCommits).toBe(0);
  });

  it("PATCH does not update eventRef when registration batch reset fails, allowing safe retry", async () => {
    const originalStart = new Date("2026-12-20T15:00:00.000Z");
    const sentAt = makeFakeTimestamp(new Date("2026-12-19T15:00:00.000Z"));
    seedEvent("ev-retry", {
      status: "published",
      startAt: makeFakeTimestamp(originalStart),
      endAt: makeFakeTimestamp(new Date("2026-12-20T16:00:00.000Z")),
      remindersSent: { h24At: sentAt, h1At: sentAt },
    });
    seedRegistration("reg-1", "ev-retry", {
      emailsSent: { confirmationAt: sentAt, h24At: sentAt, h1At: sentAt },
    });

    state.failNextBatchCommit = true;
    const failedRes = await patchEventPATCH(
      makeRequest("http://localhost/api/admin/events/ev-retry", "PATCH", {
        startAt: "2026-12-20T18:00:00.000Z",
      }),
      eventParams("ev-retry")
    );

    expect(failedRes.status).toBe(500);
    expect(state.writes.updateCount).toBe(0);
    const unchangedEvent = state.events.get("ev-retry") as {
      startAt: { toDate: () => Date };
      remindersSent: Record<string, unknown>;
    };
    expect(unchangedEvent.startAt.toDate().toISOString()).toBe(originalStart.toISOString());
    expect(unchangedEvent.remindersSent.h24At).toBeTruthy();

    const retryRes = await patchEventPATCH(
      makeRequest("http://localhost/api/admin/events/ev-retry", "PATCH", {
        startAt: "2026-12-20T18:00:00.000Z",
      }),
      eventParams("ev-retry")
    );

    expect(retryRes.status).toBe(200);
    const retryJson = await retryRes.json();
    expect(retryJson.remindersReset).toBe(true);
    expect(retryJson.event.startAt).toBe("2026-12-20T18:00:00.000Z");
    expect(retryJson.event.remindersSent.h24At).toBeNull();
    expect(retryJson.event.remindersSent.h1At).toBeNull();
    const regAfter = state.registrations.get("reg-1") as { emailsSent: Record<string, unknown> };
    expect(regAfter.emailsSent.h24At).toBeNull();
    expect(regAfter.emailsSent.h1At).toBeNull();
  });

  it("PATCH attempting to set status='cancelled' on a published event returns 400 directing to /cancel", async () => {
    seedEvent("ev-pub", { status: "published" });

    const res = await patchEventPATCH(
      makeRequest("http://localhost/api/admin/events/ev-pub", "PATCH", {
        status: "cancelled",
      }),
      eventParams("ev-pub")
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain("/cancel");
    expect(state.writes.updateCount).toBe(0);
    expect(logAdminActionMock).not.toHaveBeenCalled();
  });

  it("PATCH changing slug batch-updates eventSlug on existing registrations for that event", async () => {
    seedEvent("ev-rename", { slug: "old-slug" });
    seedRegistration("reg-rename-1", "ev-rename", { eventSlug: "old-slug" });
    seedRegistration("reg-rename-2", "ev-rename", { eventSlug: "old-slug" });
    seedRegistration("reg-unrelated", "other-ev", { eventSlug: "other-slug" });

    const res = await patchEventPATCH(
      makeRequest("http://localhost/api/admin/events/ev-rename", "PATCH", {
        slug: "new-slug",
      }),
      eventParams("ev-rename")
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.event.slug).toBe("new-slug");
    expect((state.registrations.get("reg-rename-1") as { eventSlug: string }).eventSlug).toBe(
      "new-slug"
    );
    expect((state.registrations.get("reg-rename-2") as { eventSlug: string }).eventSlug).toBe(
      "new-slug"
    );
    expect((state.registrations.get("reg-unrelated") as { eventSlug: string }).eventSlug).toBe(
      "other-slug"
    );
    expect(state.writes.batchCommits).toBe(1);
    expect(mockRevalidatePath).toHaveBeenCalledWith("/events");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/events/new-slug");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/events/old-slug");
  });

  it("PATCH with syncCalendar: true passes hostCalendarEmail and surfaces calendarSynced boolean", async () => {
    seedEvent("ev-cal", {
      googleCalendarEventId: "cal-123",
      hostCalendarEmail: "host@example.com",
    });

    mockUpdateWebinarCalendarEvent.mockResolvedValueOnce(true);
    const okRes = await patchEventPATCH(
      makeRequest("http://localhost/api/admin/events/ev-cal", "PATCH", {
        title: "Synced Title",
        syncCalendar: true,
      }),
      eventParams("ev-cal")
    );
    expect(okRes.status).toBe(200);
    expect((await okRes.json()).calendarSynced).toBe(true);
    expect(mockUpdateWebinarCalendarEvent).toHaveBeenCalledWith(
      "cal-123",
      expect.objectContaining({ title: "Synced Title" }),
      "host@example.com"
    );

    mockUpdateWebinarCalendarEvent.mockResolvedValueOnce(false);
    const failRes = await patchEventPATCH(
      makeRequest("http://localhost/api/admin/events/ev-cal", "PATCH", {
        title: "Failed Sync Title",
        syncCalendar: true,
      }),
      eventParams("ev-cal")
    );
    expect(failRes.status).toBe(200);
    expect((await failRes.json()).calendarSynced).toBe(false);
  });

  it("DELETE cascades registrations, Storage files, and Calendar deletion, and enforces admin role", async () => {
    seedEvent("ev-del", {
      bannerStoragePath: "community-events/ev-del/banner-1.png",
      screenshots: [
        {
          id: "shot-1",
          url: "https://example.com/s1.png",
          storagePath: "community-events/ev-del/shot-1.png",
          uploadedAt: "2026-12-01T10:00:00.000Z",
        },
      ],
      googleCalendarEventId: "cal-del-1",
    });
    seedRegistration("reg-a", "ev-del");
    seedRegistration("reg-b", "ev-del");
    seedRegistration("reg-keep", "other-ev");
    state.storageFiles.set("community-events/ev-del/banner-1.png", { exists: true });
    state.storageFiles.set("community-events/ev-del/shot-1.png", { exists: true });

    actAs("moderator");
    const forbidden = await deleteEventDELETE(
      makeRequest("http://localhost/api/admin/events/ev-del", "DELETE"),
      eventParams("ev-del")
    );
    expect(forbidden.status).toBe(403);
    expect(state.events.has("ev-del")).toBe(true);

    actAs("admin");
    const res = await deleteEventDELETE(
      makeRequest("http://localhost/api/admin/events/ev-del", "DELETE"),
      eventParams("ev-del")
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(state.events.has("ev-del")).toBe(false);
    expect(state.registrations.has("reg-a")).toBe(false);
    expect(state.registrations.has("reg-b")).toBe(false);
    expect(state.registrations.has("reg-keep")).toBe(true);
    expect(mockDeleteWebinarCalendarEvent).toHaveBeenCalledWith(
      "cal-del-1",
      "ahsan.ubitian@gmail.com"
    );
    expect(mockDeleteFiles).toHaveBeenCalledWith({ prefix: "community-events/ev-del/" });
    expect(logAdminActionMock).toHaveBeenCalledWith(
      expect.objectContaining({ role: "admin" }),
      "events.delete",
      { type: "community_event", id: "ev-del", label: "Webinar ev-del" },
      expect.anything()
    );
    expect(mockRevalidatePath).toHaveBeenCalledWith("/events");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/events/webinar-ev-del");
  });
});

describe("POST /api/admin/events/[eventId]/meet", () => {
  it("creates Meet + Calendar event and saves links", async () => {
    seedEvent("ev-meet", { googleCalendarEventId: null, meetLink: null, hostCalendarEmail: null });

    const res = await meetPOST(
      makeRequest("http://localhost/api/admin/events/ev-meet/meet", "POST", {
        action: "create",
        speakerEmails: ["guest@example.com"],
      }),
      eventParams("ev-meet")
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.calendarEventId).toBe("cal-created-1");
    expect(json.meetLink).toBe("https://meet.google.com/new-meet-url");
    expect(json.event.googleCalendarEventId).toBe("cal-created-1");
    expect(json.event.hostCalendarEmail).toBe("ahsan.ubitian@gmail.com");
    expect(mockCreateWebinarCalendarEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: "ev-meet",
        speakerEmails: ["guest@example.com"],
      })
    );
    expect(logAdminActionMock).toHaveBeenCalled();
  });

  it("syncs existing Calendar event metadata", async () => {
    seedEvent("ev-sync", {
      googleCalendarEventId: "cal-existing",
      meetLink: "https://meet.google.com/existing",
    });

    const res = await meetPOST(
      makeRequest("http://localhost/api/admin/events/ev-sync/meet", "POST", { action: "sync" }),
      eventParams("ev-sync")
    );

    expect(res.status).toBe(200);
    expect(mockUpdateWebinarCalendarEvent).toHaveBeenCalledWith(
      "cal-existing",
      expect.objectContaining({
        title: "Webinar ev-sync",
        speakerEmails: [],
        notifyAttendees: false,
      }),
      "ahsan.ubitian@gmail.com"
    );
  });

  it("collects structured speaker emails + speakerEmails on create and persists calendarInvitedEmails", async () => {
    seedEvent("ev-meet-speakers", {
      googleCalendarEventId: null,
      meetLink: null,
      hostCalendarEmail: null,
      speakers: [
        { name: "Jane Speaker", role: "GDE", email: "jane@example.com" },
        { name: "Host", email: "ahsan.ubitian@gmail.com" },
      ],
      speakerEmails: ["cohost@example.com"],
    });

    const res = await meetPOST(
      makeRequest("http://localhost/api/admin/events/ev-meet-speakers/meet", "POST", {
        action: "create",
      }),
      eventParams("ev-meet-speakers")
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(mockCreateWebinarCalendarEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: "ev-meet-speakers",
        speakerEmails: ["jane@example.com", "ahsan.ubitian@gmail.com", "cohost@example.com"],
      })
    );
    expect(json.invitedSpeakerEmails).toEqual(["jane@example.com", "cohost@example.com"]);
    expect(json.event.calendarInvitedEmails).toEqual(["jane@example.com", "cohost@example.com"]);
  });

  it("syncs newly added speaker emails to an existing Calendar event and notifies when speakers are removed", async () => {
    seedEvent("ev-sync-speakers", {
      googleCalendarEventId: "cal-existing-2",
      meetLink: "https://meet.google.com/existing",
      hostCalendarEmail: "ahsan.ubitian@gmail.com",
      speakers: [{ name: "Guest Speaker", email: "guest@example.com" }],
      speakerEmails: ["cohost@example.com"],
      calendarInvitedEmails: [],
    });

    const addRes = await meetPOST(
      makeRequest("http://localhost/api/admin/events/ev-sync-speakers/meet", "POST", {
        action: "sync",
      }),
      eventParams("ev-sync-speakers")
    );

    expect(addRes.status).toBe(200);
    const addJson = await addRes.json();
    expect(mockUpdateWebinarCalendarEvent).toHaveBeenCalledWith(
      "cal-existing-2",
      expect.objectContaining({
        speakerEmails: ["guest@example.com", "cohost@example.com"],
        notifyAttendees: true,
      }),
      "ahsan.ubitian@gmail.com"
    );
    expect(addJson.invitedSpeakerEmails).toEqual(["guest@example.com", "cohost@example.com"]);
    expect(addJson.event.calendarInvitedEmails).toEqual([
      "guest@example.com",
      "cohost@example.com",
    ]);

    // Now remove all speakers via PATCH and sync -> should still notify Calendar attendees of removal
    await patchEventPATCH(
      makeRequest("http://localhost/api/admin/events/ev-sync-speakers", "PATCH", {
        speakers: [{ name: "Guest Speaker" }],
        speakerEmails: [],
      }),
      eventParams("ev-sync-speakers")
    );

    mockUpdateWebinarCalendarEvent.mockClear();
    const removeRes = await meetPOST(
      makeRequest("http://localhost/api/admin/events/ev-sync-speakers/meet", "POST", {
        action: "sync",
      }),
      eventParams("ev-sync-speakers")
    );

    expect(removeRes.status).toBe(200);
    const removeJson = await removeRes.json();
    expect(mockUpdateWebinarCalendarEvent).toHaveBeenCalledWith(
      "cal-existing-2",
      expect.objectContaining({
        speakerEmails: [],
        notifyAttendees: true,
      }),
      "ahsan.ubitian@gmail.com"
    );
    expect(removeJson.event.calendarInvitedEmails).toEqual([]);
  });
});

describe("POST /api/admin/events/[eventId]/cancel", () => {
  it("enforces admin role, sets status='cancelled' + registrationEnabled=false, deletes calendar and sends cancellation email", async () => {
    seedEvent("ev-cancel", {
      status: "published",
      registrationEnabled: true,
      googleCalendarEventId: "cal-cancel-1",
    });

    actAs("moderator");
    const modRes = await cancelPOST(
      makeRequest("http://localhost/api/admin/events/ev-cancel/cancel", "POST", {
        deleteCalendarEvent: true,
        sendCancellationEmail: true,
        reason: "Speaker ill",
      }),
      eventParams("ev-cancel")
    );
    expect(modRes.status).toBe(403);
    expect(state.writes.updateCount).toBe(0);
    expect(mockDeleteWebinarCalendarEvent).not.toHaveBeenCalled();
    expect(mockSendEventEmailCampaign).not.toHaveBeenCalled();

    actAs("admin");
    const res = await cancelPOST(
      makeRequest("http://localhost/api/admin/events/ev-cancel/cancel", "POST", {
        deleteCalendarEvent: true,
        sendCancellationEmail: true,
        reason: "Speaker ill",
      }),
      eventParams("ev-cancel")
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.calendarDeleted).toBe(true);
    expect(json.emailResult).toEqual({ eligible: 3, sent: 3, skipped: 0, failed: 0 });
    expect(json.event.status).toBe("cancelled");
    expect(json.event.registrationEnabled).toBe(false);
    expect(json.event.googleCalendarEventId).toBeNull();
    expect(mockDeleteWebinarCalendarEvent).toHaveBeenCalledWith(
      "cal-cancel-1",
      "ahsan.ubitian@gmail.com"
    );
    expect(mockSendEventEmailCampaign).toHaveBeenCalledWith("ev-cancel", "cancellation", {
      reason: "Speaker ill",
    });
    expect(logAdminActionMock).toHaveBeenCalledWith(
      expect.objectContaining({ role: "admin" }),
      "events.cancel",
      { type: "community_event", id: "ev-cancel", label: "Webinar ev-cancel" },
      expect.anything()
    );
    expect(mockRevalidatePath).toHaveBeenCalledWith("/events");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/events/webinar-ev-cancel");
  });

  it("notifies invited speakers when cancelling and deleting a Calendar event", async () => {
    seedEvent("ev-cancel-speaker", {
      status: "published",
      registrationEnabled: true,
      googleCalendarEventId: "cal-cancel-speaker",
      calendarInvitedEmails: ["speaker@example.com"],
    });

    actAs("admin");
    const res = await cancelPOST(
      makeRequest("http://localhost/api/admin/events/ev-cancel-speaker/cancel", "POST", {
        deleteCalendarEvent: true,
        sendCancellationEmail: false,
      }),
      eventParams("ev-cancel-speaker")
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(mockDeleteWebinarCalendarEvent).toHaveBeenCalledWith(
      "cal-cancel-speaker",
      "ahsan.ubitian@gmail.com",
      { notifyAttendees: true }
    );
    expect(json.event.calendarInvitedEmails).toEqual([]);
  });
});

describe("Media signed upload URL & finalization routes", () => {
  it("returns /api/dev/storage-upload in dev emulator mode and /api/dev/storage-download on finalize", async () => {
    seedEvent("ev-media");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("FIREBASE_STORAGE_EMULATOR_HOST", "localhost:9199");

    const res = await uploadUrlPOST(
      makeRequest("http://localhost/api/admin/events/ev-media/media/upload-url", "POST", {
        kind: "banner",
        contentType: "image/png",
        fileSizeBytes: 1024 * 500,
      }),
      eventParams("ev-media")
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.storagePath).toMatch(/^community-events\/ev-media\/banner-.+\.png$/);
    expect(json.uploadUrl).toBe(
      `/api/dev/storage-upload?path=${encodeURIComponent(json.storagePath)}`
    );
    expect(typeof json.assetId).toBe("string");
    expect(typeof json.expiresAtMs).toBe("number");
    expect(mockGetSignedUrl).not.toHaveBeenCalled();

    state.storageFiles.set(json.storagePath, { exists: true });
    const finalizeRes = await finalizeMediaPOST(
      makeRequest("http://localhost/api/admin/events/ev-media/media", "POST", {
        kind: "banner",
        storagePath: json.storagePath,
      }),
      eventParams("ev-media")
    );
    expect(finalizeRes.status).toBe(200);
    const finalizeJson = await finalizeRes.json();
    expect(finalizeJson.url).toBe(
      `/api/dev/storage-download?path=${encodeURIComponent(json.storagePath)}`
    );
    expect(finalizeJson.event.bannerStoragePath).toBe(json.storagePath);
  });

  it("returns a v4 signed upload URL in production mode", async () => {
    seedEvent("ev-media");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("FIREBASE_STORAGE_EMULATOR_HOST", "");

    const res = await uploadUrlPOST(
      makeRequest("http://localhost/api/admin/events/ev-media/media/upload-url", "POST", {
        kind: "screenshot",
        contentType: "image/webp",
        fileSizeBytes: 2048,
      }),
      eventParams("ev-media")
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.uploadUrl).toBe("https://storage.googleapis.com/signed-put-url");
    expect(json.storagePath).toMatch(/^community-events\/ev-media\/screenshot-.+\.webp$/);
    expect(mockGetSignedUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        version: "v4",
        action: "write",
        contentType: "image/webp",
      })
    );
  });

  it("rejects >10 MB files, non-image MIME types, and cross-event storagePaths with 400", async () => {
    seedEvent("ev-media");

    const bigRes = await uploadUrlPOST(
      makeRequest("http://localhost/api/admin/events/ev-media/media/upload-url", "POST", {
        kind: "banner",
        contentType: "image/png",
        fileSizeBytes: 10 * 1024 * 1024 + 1,
      }),
      eventParams("ev-media")
    );
    expect(bigRes.status).toBe(400);

    const badMimeRes = await uploadUrlPOST(
      makeRequest("http://localhost/api/admin/events/ev-media/media/upload-url", "POST", {
        kind: "banner",
        contentType: "application/pdf",
        fileSizeBytes: 1024,
      }),
      eventParams("ev-media")
    );
    expect(badMimeRes.status).toBe(400);

    const crossEventRes = await finalizeMediaPOST(
      makeRequest("http://localhost/api/admin/events/ev-media/media", "POST", {
        kind: "banner",
        storagePath: "community-events/other-event/banner-1.png",
      }),
      eventParams("ev-media")
    );
    expect(crossEventRes.status).toBe(400);

    const nestedPathRes = await finalizeMediaPOST(
      makeRequest("http://localhost/api/admin/events/ev-media/media", "POST", {
        kind: "banner",
        storagePath: "community-events/ev-media/nested/banner-1.png",
      }),
      eventParams("ev-media")
    );
    expect(nestedPathRes.status).toBe(400);
    expect(isEventStoragePath("ev-media", "community-events/ev-media/banner-1.png")).toBe(true);
    expect(isEventStoragePath("ev-media", "community-events/ev-media/nested/banner-1.png")).toBe(
      false
    );
    expect(
      isEventStoragePath("ev-media/nested", "community-events/ev-media/nested/banner.png")
    ).toBe(false);
  });

  it("finalizes and deletes banner & screenshot media after checking file.exists()", async () => {
    const oldBanner = "community-events/ev-media/banner-old.png";
    const newBanner = "community-events/ev-media/banner-new.png";
    seedEvent("ev-media", { bannerStoragePath: oldBanner });
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("FIREBASE_STORAGE_EMULATOR_HOST", "");

    state.storageFiles.set(oldBanner, { exists: true });
    state.storageFiles.set(newBanner, { exists: true });
    const shotPath = "community-events/ev-media/shot-1.png";
    state.storageFiles.set(shotPath, { exists: true });

    const bannerRes = await finalizeMediaPOST(
      makeRequest("http://localhost/api/admin/events/ev-media/media", "POST", {
        kind: "banner",
        storagePath: newBanner,
      }),
      eventParams("ev-media")
    );
    expect(bannerRes.status).toBe(200);
    expect(state.storageFiles.has(oldBanner)).toBe(false);

    const missingRes = await finalizeMediaPOST(
      makeRequest("http://localhost/api/admin/events/ev-media/media", "POST", {
        kind: "screenshot",
        storagePath: "community-events/ev-media/missing.png",
      }),
      eventParams("ev-media")
    );
    expect(missingRes.status).toBe(404);

    const okRes = await finalizeMediaPOST(
      makeRequest("http://localhost/api/admin/events/ev-media/media", "POST", {
        kind: "screenshot",
        storagePath: shotPath,
        assetId: "shot-1",
        caption: "Live Q&A",
      }),
      eventParams("ev-media")
    );
    expect(okRes.status).toBe(200);
    const okJson = await okRes.json();
    expect(okJson.url).toBe(
      `https://firebasestorage.googleapis.com/v0/b/code-with-ahsan-test.appspot.com/o/${encodeURIComponent(shotPath)}?alt=media`
    );
    expect(okJson.screenshot).toMatchObject({
      id: "shot-1",
      storagePath: shotPath,
      caption: "Live Q&A",
    });
    expect(okJson.event.screenshots).toHaveLength(1);

    const delRes = await deleteMediaDELETE(
      makeRequest("http://localhost/api/admin/events/ev-media/media", "DELETE", {
        kind: "screenshot",
        screenshotId: "shot-1",
      }),
      eventParams("ev-media")
    );
    expect(delRes.status).toBe(200);
    const delJson = await delRes.json();
    expect(delJson.event.screenshots).toHaveLength(0);
    expect(state.storageFiles.has(shotPath)).toBe(false);
    expect(state.writes.transactionCount).toBe(2);
    expect(mockRevalidatePath).toHaveBeenCalledWith("/events");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/events/webinar-ev-media");
  });

  it("uses db.runTransaction so concurrent screenshot finalizations and deletions do not lose updates", async () => {
    seedEvent("ev-concurrent");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("FIREBASE_STORAGE_EMULATOR_HOST", "");

    const shotAPath = "community-events/ev-concurrent/shot-a.png";
    const shotBPath = "community-events/ev-concurrent/shot-b.png";
    state.storageFiles.set(shotAPath, { exists: true });
    state.storageFiles.set(shotBPath, { exists: true });

    const [resA, resB] = await Promise.all([
      finalizeMediaPOST(
        makeRequest("http://localhost/api/admin/events/ev-concurrent/media", "POST", {
          kind: "screenshot",
          storagePath: shotAPath,
          assetId: "shot-a",
        }),
        eventParams("ev-concurrent")
      ),
      finalizeMediaPOST(
        makeRequest("http://localhost/api/admin/events/ev-concurrent/media", "POST", {
          kind: "screenshot",
          storagePath: shotBPath,
          assetId: "shot-b",
        }),
        eventParams("ev-concurrent")
      ),
    ]);

    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    expect(state.writes.transactionCount).toBe(2);

    const storedAfterFinalize = state.events.get("ev-concurrent") as {
      screenshots: Array<{ id: string }>;
    };
    expect(storedAfterFinalize.screenshots.map((s) => s.id).sort()).toEqual(["shot-a", "shot-b"]);

    const delMissing = await deleteMediaDELETE(
      makeRequest("http://localhost/api/admin/events/ev-concurrent/media", "DELETE", {
        kind: "screenshot",
        screenshotId: "non-existent",
      }),
      eventParams("ev-concurrent")
    );
    expect(delMissing.status).toBe(404);
    expect(state.storageFiles.has(shotAPath)).toBe(true);
    expect(state.storageFiles.has(shotBPath)).toBe(true);

    const delA = await deleteMediaDELETE(
      makeRequest("http://localhost/api/admin/events/ev-concurrent/media", "DELETE", {
        kind: "screenshot",
        screenshotId: "shot-a",
      }),
      eventParams("ev-concurrent")
    );
    expect(delA.status).toBe(200);
    const delAJson = await delA.json();
    expect(delAJson.event.screenshots.map((s: { id: string }) => s.id)).toEqual(["shot-b"]);
    expect(state.storageFiles.has(shotAPath)).toBe(false);
    expect(state.storageFiles.has(shotBPath)).toBe(true);
    expect(state.writes.transactionCount).toBe(4);
  });
});

describe("GET /api/admin/events/[eventId]/registrations", () => {
  it("returns funnel stats, filtered registrations without private tokens, and formula-safe CSV export", async () => {
    seedEvent("ev-reg", { slug: "ai-webinar" });
    seedRegistration("r1", "ev-reg", {
      name: "=cmd|'/C calc'!A0",
      email: "attacker@example.com",
      rsvpStatus: "confirmed",
      attended: true,
      joinClickCount: 2,
      firstJoinedAt: makeFakeTimestamp(new Date("2026-12-20T15:01:00.000Z")),
      lastJoinedAt: makeFakeTimestamp(new Date("2026-12-20T15:10:00.000Z")),
      answers: { speakerQuestion: '+HYPERLINK("https://evil.test","click")' },
      registeredAt: makeFakeTimestamp(new Date("2026-12-03T10:00:00.000Z")),
    });
    seedRegistration("r2", "ev-reg", {
      name: "Bob Builder",
      email: "bob@example.com",
      rsvpStatus: "registered",
      attended: false,
      answers: { speakerQuestion: "Will slides be shared?" },
      registeredAt: makeFakeTimestamp(new Date("2026-12-02T10:00:00.000Z")),
    });
    seedRegistration("r3", "ev-reg", {
      name: "Carol Declined",
      email: "carol@example.com",
      rsvpStatus: "declined",
      attended: false,
      registeredAt: makeFakeTimestamp(new Date("2026-12-01T10:00:00.000Z")),
    });

    const jsonRes = await registrationsGET(
      makeRequest("http://localhost/api/admin/events/ev-reg/registrations?q=bob", "GET"),
      eventParams("ev-reg")
    );
    expect(jsonRes.status).toBe(200);
    const json = await jsonRes.json();
    expect(json.registrations).toHaveLength(1);
    expect(json.registrations[0].name).toBe("Bob Builder");
    expect(json.registrations[0].rsvpToken).toBeUndefined();
    expect(json.registrations[0].joinToken).toBeUndefined();
    expect(json.stats).toEqual({
      totalRegistered: 3,
      confirmed: 1,
      declined: 1,
      pendingRsvp: 1,
      attended: 1,
      showUpRatePercent: 50,
    });

    const csvRes = await registrationsGET(
      makeRequest("http://localhost/api/admin/events/ev-reg/registrations?format=csv", "GET"),
      eventParams("ev-reg")
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(csvRes.headers.get("Content-Disposition")).toBe(
      'attachment; filename="ai-webinar-registrations.csv"'
    );

    const csvText = await csvRes.text();
    expect(csvText).toContain("'=cmd|'/C calc'!A0");
    expect(csvText).toContain("'+HYPERLINK");
    expect(csvText).not.toContain("rsvp-secret-");
    expect(csvText).not.toContain("join-secret-");
  });
});

describe("POST /api/admin/events/[eventId]/registrations", () => {
  it("exports maxDuration = 60 to avoid Vercel 10s timeouts during paced confirmation email batches", () => {
    expect(registrationsMaxDuration).toBe(60);
  });

  it("imports attendees atomically, deduplicates existing and intra-batch emails, sends confirmation emails, and stamps confirmationAt", async () => {
    seedEvent("ev-import", { slug: "hack-the-agent", status: "published", registrationCount: 1 });
    const existingRegId = registrationDocId("ev-import", "existing@example.com");
    seedRegistration(existingRegId, "ev-import", {
      name: "Already Here",
      email: "existing@example.com",
      rsvpStatus: "confirmed",
      rsvpToken: "keep-rsvp-token",
      joinToken: "keep-join-token",
      emailsSent: {
        confirmationAt: makeFakeTimestamp(new Date("2026-12-05T10:00:00.000Z")),
      },
    });

    mockSendEventConfirmationEmail.mockResolvedValue(true);
    actAs("moderator");

    const res = await registrationsPOST(
      makeRequest("http://localhost/api/admin/events/ev-import/registrations", "POST", {
        attendees: [
          { name: "Muhammad Faizan", email: "Faizan@Example.com" },
          { name: "Duplicate In Batch", email: "faizan@example.com" },
          { name: "Already Here Updated", email: "existing@example.com" },
          { name: "Qamar Uz Zaman", email: "qamer@example.com" },
        ],
        sendConfirmationEmail: true,
        bypassCapacity: true,
      }),
      eventParams("ev-import")
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      ok: true,
      added: 2,
      skippedDuplicates: 2,
      capacityExceeded: 0,
      emailsSent: 2,
      emailsFailed: 0,
      emailFailures: [],
      registrationCount: 3,
    });

    const faizanDoc = state.registrations.get(registrationDocId("ev-import", "faizan@example.com"));
    expect(faizanDoc).toMatchObject({
      eventId: "ev-import",
      eventSlug: "hack-the-agent",
      name: "Muhammad Faizan",
      email: "faizan@example.com",
      rsvpStatus: "registered",
      attended: false,
    });
    expect(typeof faizanDoc?.rsvpToken).toBe("string");
    expect(typeof faizanDoc?.joinToken).toBe("string");
    expect((faizanDoc?.emailsSent as Record<string, unknown>)?.confirmationAt).toBeTruthy();

    // Existing registration tokens & RSVP status must remain untouched
    const untouched = state.registrations.get(existingRegId);
    expect(untouched?.rsvpToken).toBe("keep-rsvp-token");
    expect(untouched?.joinToken).toBe("keep-join-token");
    expect(untouched?.rsvpStatus).toBe("confirmed");

    // Event counter incremented atomically
    expect(state.events.get("ev-import")?.registrationCount).toBe(3);

    // Confirmation emails only sent to the 2 newly added attendees
    expect(mockSendEventConfirmationEmail).toHaveBeenCalledTimes(2);
    expect(mockRevalidatePath).toHaveBeenCalledWith("/events");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/events/hack-the-agent");
    expect(logAdminActionMock).toHaveBeenCalledWith(
      expect.objectContaining({ role: "moderator" }),
      "events.registrations.import",
      { type: "community_event", id: "ev-import", label: "Webinar ev-import" },
      expect.objectContaining({
        added: 2,
        skippedDuplicates: 2,
        emailsSent: 2,
        emailsFailed: 0,
        sendConfirmationEmail: true,
        bypassCapacity: true,
      })
    );
  });

  it("supports silent import (sendConfirmationEmail: false) and respects bypassCapacity: false", async () => {
    seedEvent("ev-cap", {
      slug: "capped-webinar",
      status: "published",
      capacity: 2,
      registrationCount: 1,
      declinedCount: 0,
    });

    const res = await registrationsPOST(
      makeRequest("http://localhost/api/admin/events/ev-cap/registrations", "POST", {
        attendees: [
          { name: "Seat Two", email: "two@example.com" },
          { name: "Overflow Seat", email: "three@example.com" },
        ],
        sendConfirmationEmail: false,
        bypassCapacity: false,
      }),
      eventParams("ev-cap")
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      added: 1,
      skippedDuplicates: 0,
      capacityExceeded: 1,
      emailsSent: 0,
      emailsFailed: 0,
      emailFailures: [],
      registrationCount: 2,
    });
    expect(mockSendEventConfirmationEmail).not.toHaveBeenCalled();
    expect(state.registrations.has(registrationDocId("ev-cap", "two@example.com"))).toBe(true);
    expect(state.registrations.has(registrationDocId("ev-cap", "three@example.com"))).toBe(false);
  });

  it("keeps persisted registrations and omits confirmationAt when a confirmation email fails", async () => {
    seedEvent("ev-partial", { slug: "partial-webinar", status: "published", registrationCount: 0 });
    mockSendEventConfirmationEmail
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error("Resend 429"));

    const res = await registrationsPOST(
      makeRequest("http://localhost/api/admin/events/ev-partial/registrations", "POST", {
        attendees: [
          { name: "Ok User", email: "ok@example.com" },
          { name: "Failed Mail User", email: "fail@example.com" },
        ],
        sendConfirmationEmail: true,
      }),
      eventParams("ev-partial")
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      ok: true,
      added: 2,
      emailsSent: 1,
      emailsFailed: 1,
      emailFailures: [{ email: "fail@example.com", reason: "Resend 429" }],
    });

    const okDoc = state.registrations.get(registrationDocId("ev-partial", "ok@example.com"));
    const failDoc = state.registrations.get(registrationDocId("ev-partial", "fail@example.com"));
    expect((okDoc?.emailsSent as Record<string, unknown>)?.confirmationAt).toBeTruthy();
    expect((failDoc?.emailsSent as Record<string, unknown>)?.confirmationAt).toBeUndefined();
  });

  it("self-heals interrupted imports by emailing existing non-declined registrants missing confirmationAt without double-emailing confirmed or declined ones", async () => {
    seedEvent("ev-retry", { slug: "retry-webinar", status: "published", registrationCount: 3 });
    const alreadyEmailedId = registrationDocId("ev-retry", "emailed@example.com");
    const interruptedId = registrationDocId("ev-retry", "interrupted@example.com");
    const declinedId = registrationDocId("ev-retry", "declined@example.com");

    seedRegistration(alreadyEmailedId, "ev-retry", {
      name: "Already Emailed",
      email: "emailed@example.com",
      rsvpStatus: "registered",
      emailsSent: { confirmationAt: makeFakeTimestamp(new Date("2026-12-09T12:00:00.000Z")) },
    });
    seedRegistration(interruptedId, "ev-retry", {
      name: "Interrupted User",
      email: "interrupted@example.com",
      rsvpStatus: "registered",
      emailsSent: {},
    });
    seedRegistration(declinedId, "ev-retry", {
      name: "Declined User",
      email: "declined@example.com",
      rsvpStatus: "declined",
      emailsSent: {},
    });

    mockSendEventConfirmationEmail.mockResolvedValue(true);

    const res = await registrationsPOST(
      makeRequest("http://localhost/api/admin/events/ev-retry/registrations", "POST", {
        attendees: [
          { name: "Already Emailed", email: "emailed@example.com" },
          { name: "Interrupted User", email: "interrupted@example.com" },
          { name: "Declined User", email: "declined@example.com" },
        ],
        sendConfirmationEmail: true,
      }),
      eventParams("ev-retry")
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      added: 0,
      skippedDuplicates: 3,
      capacityExceeded: 0,
      emailsSent: 1,
      emailsFailed: 0,
      emailFailures: [],
      registrationCount: 3,
    });
    expect(mockSendEventConfirmationEmail).toHaveBeenCalledTimes(1);
    expect(mockSendEventConfirmationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ id: "ev-retry" }),
      expect.objectContaining({ email: "interrupted@example.com" })
    );
    expect(
      (state.registrations.get(interruptedId)?.emailsSent as Record<string, unknown>)
        ?.confirmationAt
    ).toBeTruthy();
  });

  it("rejects cancelled events and unauthorized callers", async () => {
    seedEvent("ev-cancelled", { status: "cancelled" });

    const cancelledRes = await registrationsPOST(
      makeRequest("http://localhost/api/admin/events/ev-cancelled/registrations", "POST", {
        attendees: [{ name: "Late Attendee", email: "late@example.com" }],
      }),
      eventParams("ev-cancelled")
    );
    expect(cancelledRes.status).toBe(400);

    actAs("no-role");
    const unauthRes = await registrationsPOST(
      makeRequest("http://localhost/api/admin/events/ev-cancelled/registrations", "POST", {
        attendees: [{ name: "Late Attendee", email: "late@example.com" }],
      }),
      eventParams("ev-cancelled")
    );
    expect(unauthRes.status).toBe(403);
  });
});

describe("POST /api/admin/events/[eventId]/emails", () => {
  it("supports dryRun preview and enforces events.emails.send (admin only)", async () => {
    seedEvent("ev-mail", { status: "published" });

    actAs("moderator");
    const modRes = await emailsPOST(
      makeRequest("http://localhost/api/admin/events/ev-mail/emails", "POST", {
        kind: "h24",
        dryRun: true,
      }),
      eventParams("ev-mail")
    );
    expect(modRes.status).toBe(403);
    expect(mockSendEventEmailCampaign).not.toHaveBeenCalled();

    actAs("admin");
    mockSendEventEmailCampaign.mockResolvedValueOnce({
      eligible: 4,
      sent: 0,
      skipped: 1,
      failed: 0,
    });
    const dryRes = await emailsPOST(
      makeRequest("http://localhost/api/admin/events/ev-mail/emails", "POST", {
        kind: "h24",
        dryRun: true,
      }),
      eventParams("ev-mail")
    );
    expect(dryRes.status).toBe(200);
    const dryJson = (await dryRes.json()) as {
      eligible: number;
      sent: number;
      skipped: number;
      failed: number;
      preview: { subject: string; html: string } | null;
    };
    expect(dryJson.eligible).toBe(4);
    expect(dryJson.sent).toBe(0);
    expect(dryJson.skipped).toBe(1);
    expect(dryJson.failed).toBe(0);
    expect(dryJson.preview).not.toBeNull();
    expect(dryJson.preview?.subject).toBe("Tomorrow: Webinar ev-mail");
    expect(dryJson.preview?.html).toContain("[Attendee Name]");
    expect(dryJson.preview?.html).toContain("sample-join-token");
    expect(dryJson.preview?.html).toContain("sample-rsvp-token");
    expect(dryJson.preview?.html).not.toContain("https://meet.google.com/abc-defg-hij");
    expect(mockSendEventEmailCampaign).toHaveBeenCalledWith("ev-mail", "h24", {
      forceResend: false,
      dryRun: true,
    });
    expect(logAdminActionMock).not.toHaveBeenCalled();

    seedEvent("ev-mail-no-am", {
      status: "published",
      audienceMeterPin: null,
      audienceMeterUrl: null,
    });
    mockSendEventEmailCampaign.mockResolvedValueOnce({
      eligible: 0,
      sent: 0,
      skipped: 0,
      failed: 0,
    });
    const noAmDryRes = await emailsPOST(
      makeRequest("http://localhost/api/admin/events/ev-mail-no-am/emails", "POST", {
        kind: "postEvent",
        dryRun: true,
      }),
      eventParams("ev-mail-no-am")
    );
    expect(noAmDryRes.status).toBe(200);
    expect(await noAmDryRes.json()).toEqual({
      eligible: 0,
      sent: 0,
      skipped: 0,
      failed: 0,
      preview: null,
    });

    const liveRes = await emailsPOST(
      makeRequest("http://localhost/api/admin/events/ev-mail/emails", "POST", {
        kind: "recap",
        audience: "attended",
        forceResend: true,
      }),
      eventParams("ev-mail")
    );
    expect(liveRes.status).toBe(200);
    const liveJson = await liveRes.json();
    expect(liveJson).not.toHaveProperty("preview");
    expect(mockSendEventEmailCampaign).toHaveBeenCalledWith("ev-mail", "recap", {
      audience: "attended",
      forceResend: true,
      dryRun: false,
    });
    expect(logAdminActionMock).toHaveBeenCalledWith(
      expect.objectContaining({ role: "admin" }),
      "events.emails.send",
      { type: "community_event", id: "ev-mail", label: "Webinar ev-mail" },
      expect.objectContaining({ kind: "recap", audience: "attended", forceResend: true })
    );

    seedEvent("ev-mail-cancelled", { status: "cancelled" });
    const cancelledRes = await emailsPOST(
      makeRequest("http://localhost/api/admin/events/ev-mail-cancelled/emails", "POST", {
        kind: "h24",
      }),
      eventParams("ev-mail-cancelled")
    );
    expect(cancelledRes.status).toBe(400);
  });

  it("persists and returns isPublic flag on recordingUrls via PATCH and GET", async () => {
    seedEvent("ev-rec-vis", { status: "completed" });
    actAs("admin");

    const patchRes = await patchEventPATCH(
      makeRequest("http://localhost/api/admin/events/ev-rec-vis", "PATCH", {
        recordingUrls: [
          { label: "Public Clip", url: "https://youtube.com/watch?v=pub", isPublic: true },
          {
            label: "Attendee-Only Full Recording",
            url: "https://drive.google.com/file/d/priv/view",
            isPublic: false,
          },
        ],
      }),
      eventParams("ev-rec-vis")
    );
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      event: { recordingUrls: Array<{ label: string; url: string; isPublic?: boolean }> };
    };
    expect(patchJson.event.recordingUrls).toEqual([
      { label: "Public Clip", url: "https://youtube.com/watch?v=pub", isPublic: true },
      {
        label: "Attendee-Only Full Recording",
        url: "https://drive.google.com/file/d/priv/view",
        isPublic: false,
      },
    ]);

    const getRes = await getEventGET(
      makeRequest("http://localhost/api/admin/events/ev-rec-vis", "GET"),
      eventParams("ev-rec-vis")
    );
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as {
      event: { recordingUrls: Array<{ label: string; url: string; isPublic?: boolean }> };
    };
    expect(getJson.event.recordingUrls).toEqual([
      { label: "Public Clip", url: "https://youtube.com/watch?v=pub", isPublic: true },
      {
        label: "Attendee-Only Full Recording",
        url: "https://drive.google.com/file/d/priv/view",
        isPublic: false,
      },
    ]);
  });
});
