import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import {
  registrationDocId,
  timestampToDate,
  type CommunityEventDoc,
  type EventRegistrationDoc,
} from "@/types/communityEvents";

interface MockFirestoreState {
  events: Map<string, Record<string, unknown>>;
  registrations: Map<string, Record<string, unknown>>;
  writes: {
    setCount: number;
    updateCount: number;
    deleteCount: number;
    transactionCount: number;
  };
}

const { state, mockVerifyAuth, mockSendConfirmationEmail, mockRevalidatePath } = vi.hoisted(() => ({
  state: {
    events: new Map<string, Record<string, unknown>>(),
    registrations: new Map<string, Record<string, unknown>>(),
    writes: {
      setCount: 0,
      updateCount: 0,
      deleteCount: 0,
      transactionCount: 0,
    },
  } satisfies MockFirestoreState,
  mockVerifyAuth: vi.fn(),
  mockSendConfirmationEmail: vi.fn(),
  mockRevalidatePath: vi.fn(),
}));

function getCollectionMap(name: string): Map<string, Record<string, unknown>> {
  if (name === "community_events") return state.events;
  if (name === "event_registrations") return state.registrations;
  throw new Error(`Unexpected collection: ${name}`);
}

function makeDocRef(collectionName: string, id: string) {
  return {
    id,
    collectionName,
    async get() {
      const data = getCollectionMap(collectionName).get(id);
      return {
        id,
        exists: data !== undefined,
        ref: makeDocRef(collectionName, id),
        data: () => (data ? structuredClone(data) : undefined),
      };
    },
    async set(data: Record<string, unknown>) {
      state.writes.setCount += 1;
      getCollectionMap(collectionName).set(id, structuredClone(data));
    },
    async update(patch: Record<string, unknown>) {
      state.writes.updateCount += 1;
      const map = getCollectionMap(collectionName);
      const existing = map.get(id);
      if (!existing) throw new Error(`Doc ${collectionName}/${id} not found`);
      const next = applyDotPatch(structuredClone(existing), patch);
      map.set(id, next);
    },
    async delete() {
      state.writes.deleteCount += 1;
      getCollectionMap(collectionName).delete(id);
    },
  };
}

function applyDotPatch(
  target: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  for (const [key, value] of Object.entries(patch)) {
    if (!key.includes(".")) {
      target[key] = structuredClone(value);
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
    cursor[parts[parts.length - 1]] = structuredClone(value);
  }
  return target;
}

function buildQuery(
  collectionName: string,
  wheres: Array<{ field: string; op: string; value: unknown }> = [],
  limitCount: number | null = null
) {
  return {
    where(field: string, op: string, value: unknown) {
      return buildQuery(collectionName, [...wheres, { field, op, value }], limitCount);
    },
    limit(n: number) {
      return buildQuery(collectionName, wheres, n);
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
      if (limitCount !== null) {
        entries = entries.slice(0, limitCount);
      }
      const docs = entries.map(([id, doc]) => ({
        id,
        exists: true,
        ref: makeDocRef(collectionName, id),
        data: () => structuredClone(doc),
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
          return makeDocRef(name, id);
        },
        where(field: string, op: string, value: unknown) {
          return buildQuery(name, [{ field, op, value }]);
        },
      };
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      state.writes.transactionCount += 1;
      const tx = {
        async get(target: ReturnType<typeof makeDocRef>) {
          return target.get();
        },
        set(target: ReturnType<typeof makeDocRef>, data: Record<string, unknown>) {
          state.writes.setCount += 1;
          getCollectionMap(target.collectionName).set(target.id, structuredClone(data));
        },
        update(target: ReturnType<typeof makeDocRef>, patch: Record<string, unknown>) {
          state.writes.updateCount += 1;
          const map = getCollectionMap(target.collectionName);
          const existing = map.get(target.id);
          if (!existing) throw new Error(`Doc ${target.collectionName}/${target.id} not found`);
          map.set(target.id, applyDotPatch(structuredClone(existing), patch));
        },
        delete(target: ReturnType<typeof makeDocRef>) {
          state.writes.deleteCount += 1;
          getCollectionMap(target.collectionName).delete(target.id);
        },
      };
      return fn(tx);
    },
  },
}));

vi.mock("@/lib/auth", () => ({
  verifyAuth: mockVerifyAuth,
}));

vi.mock("@/lib/events/email", () => ({
  sendEventConfirmationEmail: mockSendConfirmationEmail,
}));

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

import { resetRateLimitForTests } from "@/lib/events/rateLimit";
import { POST as registerPost } from "@/app/api/events/[slug]/register/route";
import { POST as rsvpPost } from "@/app/api/events/[slug]/rsvp/route";
import { POST as joinPost } from "@/app/api/events/[slug]/join/route";
import RsvpPage from "@/app/events/[event-slug]/rsvp/page";
import JoinPage from "@/app/events/[event-slug]/join/page";
import WebinarRegistrationCard from "@/components/events/WebinarRegistrationCard";

const SECRET_MEET_LINK = "https://meet.google.com/abc-defg-hij";

function seedEvent(overrides: Partial<CommunityEventDoc> = {}): CommunityEventDoc {
  const doc: CommunityEventDoc = {
    id: "evt_1",
    slug: "ai-agents-live",
    title: "Building AI Agents Live",
    description: "Deep dive into production AI agents.",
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
    bodyMarkdown: "Agenda",
    recapSummaryMarkdown: null,
    screenshots: [],
    recordingUrls: [],
    meetLink: SECRET_MEET_LINK,
    googleCalendarEventId: "gcal_1",
    hostCalendarEmail: "host@codewithahsan.dev",
    registrationEnabled: true,
    registrationClosedAt: null,
    capacity: 100,
    registrationCount: 0,
    confirmedCount: 0,
    declinedCount: 0,
    attendedCount: 0,
    formSchema: null,
    audienceMeterPin: "554433",
    audienceMeterUrl: null,
    remindersEnabled: { h24: true, h1: true, postEvent: true },
    remindersSent: {},
    createdBy: "admin_1",
    updatedBy: "admin_1",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
  const { id, ...rest } = doc;
  state.events.set(id, rest);
  return doc;
}

function seedRegistration(overrides: Partial<EventRegistrationDoc> = {}): EventRegistrationDoc {
  const eventId = overrides.eventId ?? "evt_1";
  const email = (overrides.email ?? "user@example.com").trim().toLowerCase();
  const id = overrides.id ?? registrationDocId(eventId, email);
  const doc: EventRegistrationDoc = {
    id,
    eventId,
    eventSlug: "ai-agents-live",
    name: "Existing User",
    email,
    uid: null,
    answers: {},
    rsvpStatus: "registered",
    rsvpUpdatedAt: null,
    rsvpToken: "rsvp_tok_123456789012345678901234",
    joinToken: "join_tok_123456789012345678901234",
    attended: false,
    firstJoinedAt: null,
    lastJoinedAt: null,
    joinClickCount: 0,
    emailsSent: {},
    registeredAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
  const { id: docId, ...rest } = doc;
  state.registrations.set(docId, rest);
  return doc;
}

function makePostRequest(
  path: string,
  body: unknown,
  headers: Record<string, string> = {}
): NextRequest {
  return new NextRequest(`https://codewithahsan.dev${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": "203.0.113.10",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function resetWriteCounters() {
  state.writes.setCount = 0;
  state.writes.updateCount = 0;
  state.writes.deleteCount = 0;
  state.writes.transactionCount = 0;
}

describe("Task 5: Public Registration, Bot-Safe RSVP & Tracked Join Flows", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T12:00:00.000Z"));
    process.env.NEXT_PUBLIC_SITE_URL = "https://codewithahsan.dev";
    state.events.clear();
    state.registrations.clear();
    resetWriteCounters();
    resetRateLimitForTests();
    mockVerifyAuth.mockReset();
    mockVerifyAuth.mockResolvedValue(null);
    mockSendConfirmationEmail.mockReset();
    mockSendConfirmationEmail.mockResolvedValue(true);
    mockRevalidatePath.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("POST /api/events/[slug]/register", () => {
    it("creates deterministic registration doc with 32-char tokens, increments registrationCount, links uid when Bearer token valid, calls confirmation email, and omits private tokens/meetLink", async () => {
      seedEvent();
      mockVerifyAuth.mockResolvedValue({
        uid: "firebase_uid_99",
        email: "alice@example.com",
      });

      const res = await registerPost(
        makePostRequest(
          "/api/events/ai-agents-live/register",
          {
            name: "Alice Dev",
            email: "  Alice@Example.COM ",
            answers: { speakerQuestion: "How do tool calls recover from errors?" },
            website: "",
          },
          { Authorization: "Bearer valid-id-token" }
        ),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.ok).toBe(true);
      expect(json.alreadyRegistered).toBe(false);
      expect(json.icsUrl).toBe("/api/events/ai-agents-live/ics");
      expect(json.googleCalendarUrl).toContain("https://calendar.google.com/calendar/render?");
      expect(json.googleCalendarUrl).toContain("action=TEMPLATE");

      const serialized = JSON.stringify(json);
      expect(serialized).not.toContain(SECRET_MEET_LINK);
      expect(serialized).not.toContain("rsvpToken");
      expect(serialized).not.toContain("joinToken");

      const expectedId = registrationDocId("evt_1", "alice@example.com");
      const savedReg = state.registrations.get(expectedId) as unknown as EventRegistrationDoc;
      expect(savedReg).toBeDefined();
      expect(savedReg.eventId).toBe("evt_1");
      expect(savedReg.eventSlug).toBe("ai-agents-live");
      expect(savedReg.name).toBe("Alice Dev");
      expect(savedReg.email).toBe("alice@example.com");
      expect(savedReg.uid).toBe("firebase_uid_99");
      expect(savedReg.answers).toEqual({
        speakerQuestion: "How do tool calls recover from errors?",
      });
      expect(savedReg.rsvpStatus).toBe("registered");
      expect(savedReg.rsvpToken).toHaveLength(32);
      expect(savedReg.joinToken).toHaveLength(32);
      expect(savedReg.rsvpToken).not.toBe(savedReg.joinToken);
      expect(serialized).not.toContain(savedReg.rsvpToken);
      expect(serialized).not.toContain(savedReg.joinToken);

      const updatedEvent = state.events.get("evt_1")!;
      expect(updatedEvent.registrationCount).toBe(1);

      expect(mockSendConfirmationEmail).toHaveBeenCalledTimes(1);
      expect(mockSendConfirmationEmail.mock.calls[0][1].email).toBe("alice@example.com");
    });

    it("silently returns 200 { ok: true } with zero Firestore writes and zero emails when website honeypot is non-empty", async () => {
      seedEvent();
      const res = await registerPost(
        makePostRequest("/api/events/ai-agents-live/register", {
          name: "Spam Bot",
          email: "bot@spam.example",
          website: "https://spam.example",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(state.registrations.size).toBe(0);
      expect(state.writes.setCount).toBe(0);
      expect(state.writes.updateCount).toBe(0);
      expect(state.writes.transactionCount).toBe(0);
      expect(mockSendConfirmationEmail).not.toHaveBeenCalled();
    });

    it("enforces capacity (409), dedupes case/whitespace email variants without incrementing registrationCount, and throttles resend to once per 5 minutes", async () => {
      seedEvent({
        capacity: 2,
        registrationCount: 2,
        declinedCount: 0,
      });
      seedRegistration({
        email: "user@example.com",
        emailsSent: { confirmationAt: "2026-12-10T11:57:00.000Z" }, // 3 minutes ago
      });
      seedRegistration({
        email: "second@example.com",
      });

      // New email when capacity is full -> 409
      const fullRes = await registerPost(
        makePostRequest("/api/events/ai-agents-live/register", {
          name: "Third Person",
          email: "third@example.com",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(fullRes.status).toBe(409);

      // Re-submit with uppercase + spaces within 5 min -> 200 alreadyRegistered, throttled email, no count bump
      const dupWithinThrottle = await registerPost(
        makePostRequest("/api/events/ai-agents-live/register", {
          name: "User Variant",
          email: " User@Example.com ",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(dupWithinThrottle.status).toBe(200);
      const dupJson = await dupWithinThrottle.json();
      expect(dupJson.ok).toBe(true);
      expect(dupJson.alreadyRegistered).toBe(true);
      expect(state.events.get("evt_1")!.registrationCount).toBe(2);
      expect(state.registrations.size).toBe(2);
      expect(mockSendConfirmationEmail).not.toHaveBeenCalled();

      // Advance past 5-minute window -> resends confirmation email once
      vi.advanceTimersByTime(3 * 60_000); // now 12:03 -> 6 mins since 11:57
      const dupAfterThrottle = await registerPost(
        makePostRequest("/api/events/ai-agents-live/register", {
          name: "User Variant",
          email: " User@Example.com ",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(dupAfterThrottle.status).toBe(200);
      expect(mockSendConfirmationEmail).toHaveBeenCalledTimes(1);
    });

    it("allows previously declined registrant to re-register when spot is open, resets status to registered, decrements declinedCount, and resends confirmation", async () => {
      seedEvent({
        capacity: 2,
        registrationCount: 2,
        declinedCount: 1,
      });
      const existing = seedRegistration({
        email: "decliner@example.com",
        rsvpStatus: "declined",
        emailsSent: { confirmationAt: "2026-12-10T11:59:00.000Z" },
      });
      seedRegistration({
        email: "active@example.com",
      });

      const res = await registerPost(
        makePostRequest("/api/events/ai-agents-live/register", {
          name: "Back Again",
          email: "Decliner@Example.com",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );

      expect(res.status).toBe(200);
      const updatedReg = state.registrations.get(existing.id) as unknown as EventRegistrationDoc;
      expect(updatedReg.rsvpStatus).toBe("registered");
      const updatedEvent = state.events.get("evt_1")!;
      expect(updatedEvent.registrationCount).toBe(2);
      expect(updatedEvent.declinedCount).toBe(0);
      expect(mockSendConfirmationEmail).toHaveBeenCalledTimes(1);
    });

    it("rejects previously declined registrant with 409 when capacity is full, and succeeds best-effort if confirmation email throws", async () => {
      seedEvent({
        capacity: 1,
        registrationCount: 2,
        declinedCount: 1,
      });
      seedRegistration({
        email: "decliner@example.com",
        rsvpStatus: "declined",
      });
      seedRegistration({
        email: "seat-holder@example.com",
        rsvpStatus: "confirmed",
      });

      const fullRes = await registerPost(
        makePostRequest("/api/events/ai-agents-live/register", {
          name: "Decliner",
          email: "decliner@example.com",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(fullRes.status).toBe(409);

      // Open capacity + email error -> registration still succeeds (200)
      seedEvent({
        capacity: 10,
        registrationCount: 0,
        declinedCount: 0,
      });
      mockSendConfirmationEmail.mockRejectedValueOnce(new Error("Resend unavailable"));
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const bestEffortRes = await registerPost(
        makePostRequest("/api/events/ai-agents-live/register", {
          name: "Resilient User",
          email: "resilient@example.com",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(bestEffortRes.status).toBe(200);
      const regId = registrationDocId("evt_1", "resilient@example.com");
      const afterThrow = state.registrations.get(regId) as unknown as EventRegistrationDoc;
      expect(afterThrow).toBeDefined();
      expect(afterThrow.emailsSent.confirmationAt ?? null).toBeNull();

      // Returning false also leaves confirmationAt unstamped so immediate retry resends
      mockSendConfirmationEmail.mockResolvedValueOnce(false);
      const retryFalseRes = await registerPost(
        makePostRequest("/api/events/ai-agents-live/register", {
          name: "Resilient User",
          email: "resilient@example.com",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(retryFalseRes.status).toBe(200);
      expect(mockSendConfirmationEmail).toHaveBeenCalledTimes(2);
      const afterFalse = state.registrations.get(regId) as unknown as EventRegistrationDoc;
      expect(afterFalse.emailsSent.confirmationAt ?? null).toBeNull();

      // Successful immediate retry sends and stamps confirmationAt
      mockSendConfirmationEmail.mockResolvedValueOnce(true);
      const retryOkRes = await registerPost(
        makePostRequest("/api/events/ai-agents-live/register", {
          name: "Resilient User",
          email: "resilient@example.com",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(retryOkRes.status).toBe(200);
      expect(mockSendConfirmationEmail).toHaveBeenCalledTimes(3);
      const afterSuccess = state.registrations.get(regId) as unknown as EventRegistrationDoc;
      expect(timestampToDate(afterSuccess.emailsSent.confirmationAt)).not.toBeNull();

      // Subsequent submit within 5 min is now throttled
      const throttledRes = await registerPost(
        makePostRequest("/api/events/ai-agents-live/register", {
          name: "Resilient User",
          email: "resilient@example.com",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(throttledRes.status).toBe(200);
      expect(mockSendConfirmationEmail).toHaveBeenCalledTimes(3);
      warnSpy.mockRestore();
    });

    it("links uid only when authenticated email matches registration email (blocks cross-email uid attachment)", async () => {
      seedEvent();
      mockVerifyAuth.mockResolvedValue({
        uid: "attacker_uid_1",
        email: "attacker@example.com",
      });

      // New registration with mismatched email must NOT attach attacker's uid
      const newMismatchRes = await registerPost(
        makePostRequest(
          "/api/events/ai-agents-live/register",
          { name: "Victim User", email: "victim@example.com" },
          { Authorization: "Bearer valid-attacker-token" }
        ),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(newMismatchRes.status).toBe(200);
      const victimRegId = registrationDocId("evt_1", "victim@example.com");
      expect(
        (state.registrations.get(victimRegId) as unknown as EventRegistrationDoc).uid
      ).toBeNull();

      // Re-submitting existing unlinked registration while signed in as different user must NOT attach uid
      const existingMismatchRes = await registerPost(
        makePostRequest(
          "/api/events/ai-agents-live/register",
          { name: "Victim User", email: "victim@example.com" },
          { Authorization: "Bearer valid-attacker-token" }
        ),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(existingMismatchRes.status).toBe(200);
      expect(
        (state.registrations.get(victimRegId) as unknown as EventRegistrationDoc).uid
      ).toBeNull();

      // Signed-in user with matching email (case/whitespace variant) DOES link uid onto existing unlinked doc
      mockVerifyAuth.mockResolvedValue({
        uid: "victim_uid_real",
        email: "Victim@Example.com",
      });
      const matchingRes = await registerPost(
        makePostRequest(
          "/api/events/ai-agents-live/register",
          { name: "Victim User", email: " victim@example.com " },
          { Authorization: "Bearer valid-victim-token" }
        ),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(matchingRes.status).toBe(200);
      expect((state.registrations.get(victimRegId) as unknown as EventRegistrationDoc).uid).toBe(
        "victim_uid_real"
      );
    });

    it("returns 404 when event is draft, registration is disabled, or event has ended, and 429 on IP rate limit with sliding expiry", async () => {
      seedEvent({ status: "draft" });
      const draftRes = await registerPost(
        makePostRequest("/api/events/ai-agents-live/register", {
          name: "Alice",
          email: "alice@example.com",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(draftRes.status).toBe(404);

      seedEvent({ status: "published", registrationEnabled: false });
      const disabledRes = await registerPost(
        makePostRequest("/api/events/ai-agents-live/register", {
          name: "Alice",
          email: "alice@example.com",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(disabledRes.status).toBe(404);

      seedEvent({
        status: "published",
        registrationEnabled: true,
        startAt: "2026-12-01T10:00:00.000Z",
        endAt: "2026-12-01T11:00:00.000Z",
      });
      const endedRes = await registerPost(
        makePostRequest("/api/events/ai-agents-live/register", {
          name: "Alice",
          email: "alice@example.com",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(endedRes.status).toBe(404);

      // Rate limit: 10 requests allowed from same IP, 11th returns 429
      resetRateLimitForTests();
      seedEvent({ status: "published", registrationEnabled: true });
      for (let i = 0; i < 10; i++) {
        const okRes = await registerPost(
          makePostRequest(
            "/api/events/ai-agents-live/register",
            { name: `User ${i}`, email: `user${i}@example.com` },
            { "x-forwarded-for": "198.51.100.77" }
          ),
          { params: Promise.resolve({ slug: "ai-agents-live" }) }
        );
        expect(okRes.status).toBe(200);
      }

      const limitedRes = await registerPost(
        makePostRequest(
          "/api/events/ai-agents-live/register",
          { name: "User 11", email: "user11@example.com" },
          { "x-forwarded-for": "198.51.100.77" }
        ),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(limitedRes.status).toBe(429);

      // Sliding window expires after 15 minutes
      vi.advanceTimersByTime(15 * 60_000 + 1000);
      const afterWindowRes = await registerPost(
        makePostRequest(
          "/api/events/ai-agents-live/register",
          { name: "User 11", email: "user11@example.com" },
          { "x-forwarded-for": "198.51.100.77" }
        ),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(afterWindowRes.status).toBe(200);
    });
  });

  describe("POST /api/events/[slug]/rsvp", () => {
    it("handles registered -> confirmed, idempotent repeat, confirmed -> declined, declined -> confirmed before endAt, and 404 on slug mismatch", async () => {
      seedEvent({
        capacity: 1,
        registrationCount: 2,
        confirmedCount: 0,
        declinedCount: 1,
      });
      const reg = seedRegistration({
        rsvpStatus: "registered",
        rsvpToken: "tok_rsvp_valid_1234567890123456",
      });

      // Mismatched eventSlug -> 404
      const mismatchRes = await rsvpPost(
        makePostRequest("/api/events/other-event/rsvp", {
          token: reg.rsvpToken,
          choice: "confirmed",
        }),
        { params: Promise.resolve({ slug: "other-event" }) }
      );
      expect(mismatchRes.status).toBe(404);

      // registered -> confirmed (confirmedCount +1)
      const confirmRes = await rsvpPost(
        makePostRequest("/api/events/ai-agents-live/rsvp", {
          token: reg.rsvpToken,
          choice: "confirmed",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(confirmRes.status).toBe(200);
      const confirmJson = await confirmRes.json();
      expect(confirmJson.ok).toBe(true);
      expect(confirmJson.rsvpStatus).toBe("confirmed");
      expect(confirmJson.eventTitle).toBe("Building AI Agents Live");
      expect(confirmJson.timezone).toBe("Asia/Karachi");
      expect(confirmJson.googleCalendarUrl).toContain(
        "https://calendar.google.com/calendar/render?"
      );
      expect(state.events.get("evt_1")!.confirmedCount).toBe(1);
      expect(state.events.get("evt_1")!.declinedCount).toBe(1);

      // Idempotent repeat confirmed -> confirmed leaves counters unchanged
      const repeatRes = await rsvpPost(
        makePostRequest("/api/events/ai-agents-live/rsvp", {
          token: reg.rsvpToken,
          choice: "confirmed",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(repeatRes.status).toBe(200);
      expect(state.events.get("evt_1")!.confirmedCount).toBe(1);
      expect(state.events.get("evt_1")!.declinedCount).toBe(1);

      // confirmed -> declined (confirmedCount -1, declinedCount +1)
      const declineRes = await rsvpPost(
        makePostRequest("/api/events/ai-agents-live/rsvp", {
          token: reg.rsvpToken,
          choice: "declined",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(declineRes.status).toBe(200);
      expect((await declineRes.json()).rsvpStatus).toBe("declined");
      expect(state.events.get("evt_1")!.confirmedCount).toBe(0);
      expect(state.events.get("evt_1")!.declinedCount).toBe(2);

      // Previously declined user can re-confirm before endAt even at capacity
      const reconfirmRes = await rsvpPost(
        makePostRequest("/api/events/ai-agents-live/rsvp", {
          token: reg.rsvpToken,
          choice: "confirmed",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(reconfirmRes.status).toBe(200);
      expect((await reconfirmRes.json()).rsvpStatus).toBe("confirmed");
      expect(state.events.get("evt_1")!.confirmedCount).toBe(1);
      expect(state.events.get("evt_1")!.declinedCount).toBe(1);

      // Past endAt -> 410
      vi.setSystemTime(new Date("2026-12-20T15:01:00.000Z"));
      const endedRsvpRes = await rsvpPost(
        makePostRequest("/api/events/ai-agents-live/rsvp", {
          token: reg.rsvpToken,
          choice: "declined",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(endedRsvpRes.status).toBe(410);

      // Cancelled event -> 410
      vi.setSystemTime(new Date("2026-12-10T12:00:00.000Z"));
      seedEvent({ status: "cancelled" });
      const cancelledRsvpRes = await rsvpPost(
        makePostRequest("/api/events/ai-agents-live/rsvp", {
          token: reg.rsvpToken,
          choice: "confirmed",
        }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(cancelledRsvpRes.status).toBe(410);
    });

    it("succeeds for new-slug and rejects old-slug with 404 when eventData.slug was renamed while regData.eventSlug is stale", async () => {
      seedEvent({
        id: "evt_renamed",
        slug: "new-slug",
        startAt: "2026-12-20T14:00:00.000Z",
        endAt: "2026-12-20T15:00:00.000Z",
        confirmedCount: 0,
        attendedCount: 0,
      });
      const reg = seedRegistration({
        id: "reg_stale_slug",
        eventId: "evt_renamed",
        eventSlug: "old-slug",
        rsvpToken: "rsvp_renamed_1234567890123456",
        joinToken: "join_renamed_1234567890123456",
      });

      // Requesting old slug must return 404 on both RSVP and Join
      const oldRsvpRes = await rsvpPost(
        makePostRequest("/api/events/old-slug/rsvp", {
          token: reg.rsvpToken,
          choice: "confirmed",
        }),
        { params: Promise.resolve({ slug: "old-slug" }) }
      );
      expect(oldRsvpRes.status).toBe(404);

      vi.setSystemTime(new Date("2026-12-20T14:05:00.000Z"));
      const oldJoinRes = await joinPost(
        makePostRequest("/api/events/old-slug/join", {
          token: reg.joinToken,
        }),
        { params: Promise.resolve({ slug: "old-slug" }) }
      );
      expect(oldJoinRes.status).toBe(404);

      // Requesting new slug succeeds for RSVP, Join API, and Join SSR page
      vi.setSystemTime(new Date("2026-12-10T12:00:00.000Z"));
      const newRsvpRes = await rsvpPost(
        makePostRequest("/api/events/new-slug/rsvp", {
          token: reg.rsvpToken,
          choice: "confirmed",
        }),
        { params: Promise.resolve({ slug: "new-slug" }) }
      );
      expect(newRsvpRes.status).toBe(200);
      expect((await newRsvpRes.json()).rsvpStatus).toBe("confirmed");
      expect(state.events.get("evt_renamed")!.confirmedCount).toBe(1);

      vi.setSystemTime(new Date("2026-12-20T14:05:00.000Z"));
      const newJoinPageHtml = renderToStaticMarkup(
        await JoinPage({
          params: Promise.resolve({ "event-slug": "new-slug" }),
          searchParams: Promise.resolve({ t: reg.joinToken }),
        })
      );
      expect(newJoinPageHtml).toContain("Joining Google Meet");
      expect(newJoinPageHtml).not.toContain(SECRET_MEET_LINK);

      const newJoinRes = await joinPost(
        makePostRequest("/api/events/new-slug/join", {
          token: reg.joinToken,
        }),
        { params: Promise.resolve({ slug: "new-slug" }) }
      );
      expect(newJoinRes.status).toBe(200);
      expect(await newJoinRes.json()).toEqual({ ok: true, meetLink: SECRET_MEET_LINK });
      expect(state.events.get("evt_renamed")!.attendedCount).toBe(1);
    });
  });

  describe("POST /api/events/[slug]/join", () => {
    it("guards join window [startAt - 30m, endAt + 120m] and tracks attendance idempotently", async () => {
      seedEvent({
        startAt: "2026-12-20T14:00:00.000Z",
        endAt: "2026-12-20T15:00:00.000Z",
        attendedCount: 0,
      });
      const reg = seedRegistration({
        joinToken: "tok_join_valid_1234567890123456",
      });

      // Before startAt - 30m (13:29 UTC) -> 403 TOO_EARLY, no mutation
      vi.setSystemTime(new Date("2026-12-20T13:29:00.000Z"));
      const earlyRes = await joinPost(
        makePostRequest("/api/events/ai-agents-live/join", { token: reg.joinToken }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(earlyRes.status).toBe(403);
      expect((await earlyRes.json()).code).toBe("TOO_EARLY");
      expect((state.registrations.get(reg.id) as unknown as EventRegistrationDoc).attended).toBe(
        false
      );
      expect(state.events.get("evt_1")!.attendedCount).toBe(0);

      // Inside window at exact boundary startAt - 30m (13:30 UTC) -> first join sets attended, timestamps, joinClickCount=1, attendedCount=1
      vi.setSystemTime(new Date("2026-12-20T13:30:00.000Z"));
      const firstJoinRes = await joinPost(
        makePostRequest("/api/events/ai-agents-live/join", { token: reg.joinToken }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(firstJoinRes.status).toBe(200);
      expect(await firstJoinRes.json()).toEqual({ ok: true, meetLink: SECRET_MEET_LINK });

      const afterFirst = state.registrations.get(reg.id) as unknown as EventRegistrationDoc;
      expect(afterFirst.attended).toBe(true);
      expect(afterFirst.joinClickCount).toBe(1);
      const firstJoinDate = timestampToDate(afterFirst.firstJoinedAt)!;
      expect(firstJoinDate.toISOString()).toBe("2026-12-20T13:30:00.000Z");
      expect(timestampToDate(afterFirst.lastJoinedAt)!.toISOString()).toBe(
        "2026-12-20T13:30:00.000Z"
      );
      expect(state.events.get("evt_1")!.attendedCount).toBe(1);

      // Second click inside window at exact boundary endAt + 120m (17:00 UTC) -> joinClickCount=2, preserves firstJoinedAt, updates lastJoinedAt, attendedCount stays 1
      vi.setSystemTime(new Date("2026-12-20T17:00:00.000Z"));
      const secondJoinRes = await joinPost(
        makePostRequest("/api/events/ai-agents-live/join", { token: reg.joinToken }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(secondJoinRes.status).toBe(200);
      expect(await secondJoinRes.json()).toEqual({ ok: true, meetLink: SECRET_MEET_LINK });

      const afterSecond = state.registrations.get(reg.id) as unknown as EventRegistrationDoc;
      expect(afterSecond.joinClickCount).toBe(2);
      expect(timestampToDate(afterSecond.firstJoinedAt)!.toISOString()).toBe(
        "2026-12-20T13:30:00.000Z"
      );
      expect(timestampToDate(afterSecond.lastJoinedAt)!.toISOString()).toBe(
        "2026-12-20T17:00:00.000Z"
      );
      expect(state.events.get("evt_1")!.attendedCount).toBe(1);

      // After endAt + 120m (17:01 UTC) -> 410 ENDED
      vi.setSystemTime(new Date("2026-12-20T17:01:00.000Z"));
      const endedRes = await joinPost(
        makePostRequest("/api/events/ai-agents-live/join", { token: reg.joinToken }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(endedRes.status).toBe(410);
      expect((await endedRes.json()).code).toBe("ENDED");
    });

    it("returns 410 when cancelled and 404 on missing meetLink or invalid token", async () => {
      seedEvent({
        status: "cancelled",
        startAt: "2026-12-20T14:00:00.000Z",
        endAt: "2026-12-20T15:00:00.000Z",
      });
      const reg = seedRegistration({ joinToken: "tok_join_cancel_123456789012345" });

      vi.setSystemTime(new Date("2026-12-20T14:10:00.000Z"));
      const cancelledRes = await joinPost(
        makePostRequest("/api/events/ai-agents-live/join", { token: reg.joinToken }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(cancelledRes.status).toBe(410);

      seedEvent({
        status: "published",
        meetLink: null,
        startAt: "2026-12-20T14:00:00.000Z",
        endAt: "2026-12-20T15:00:00.000Z",
      });
      const missingLinkRes = await joinPost(
        makePostRequest("/api/events/ai-agents-live/join", { token: reg.joinToken }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(missingLinkRes.status).toBe(404);

      const invalidTokRes = await joinPost(
        makePostRequest("/api/events/ai-agents-live/join", { token: "nonexistent" }),
        { params: Promise.resolve({ slug: "ai-agents-live" }) }
      );
      expect(invalidTokRes.status).toBe(404);
    });
  });

  describe("Bot-safe SSR pages (GET zero Firestore writes)", () => {
    it("rsvp/page.tsx never mutates Firestore on GET", async () => {
      seedEvent();
      const reg = seedRegistration();
      resetWriteCounters();

      const element = await RsvpPage({
        params: Promise.resolve({ "event-slug": "ai-agents-live" }),
        searchParams: Promise.resolve({ t: reg.rsvpToken, choice: "declined" }),
      });
      const html = renderToStaticMarkup(element);

      expect(html).toContain("Building AI Agents Live");
      expect(state.writes).toEqual({
        setCount: 0,
        updateCount: 0,
        deleteCount: 0,
        transactionCount: 0,
      });
      expect((state.registrations.get(reg.id) as unknown as EventRegistrationDoc).rsvpStatus).toBe(
        "registered"
      );
    });

    it("join/page.tsx never mutates Firestore on GET and never exposes meetLink in SSR HTML", async () => {
      seedEvent({
        startAt: "2026-12-20T14:00:00.000Z",
        endAt: "2026-12-20T15:00:00.000Z",
      });
      const reg = seedRegistration();

      // Waiting room state (before startAt - 30m)
      vi.setSystemTime(new Date("2026-12-20T12:00:00.000Z"));
      resetWriteCounters();
      const waitingEl = await JoinPage({
        params: Promise.resolve({ "event-slug": "ai-agents-live" }),
        searchParams: Promise.resolve({ t: reg.joinToken }),
      });
      const waitingHtml = renderToStaticMarkup(waitingEl);
      expect(waitingHtml).toContain("30 minutes before");
      expect(waitingHtml).not.toContain(SECRET_MEET_LINK);
      expect(state.writes).toEqual({
        setCount: 0,
        updateCount: 0,
        deleteCount: 0,
        transactionCount: 0,
      });

      // Active join window state (13:45 UTC) - still zero writes and no meetLink in SSR HTML
      vi.setSystemTime(new Date("2026-12-20T13:45:00.000Z"));
      resetWriteCounters();
      const activeEl = await JoinPage({
        params: Promise.resolve({ "event-slug": "ai-agents-live" }),
        searchParams: Promise.resolve({ t: reg.joinToken }),
      });
      const activeHtml = renderToStaticMarkup(activeEl);
      expect(activeHtml).toContain("Joining Google Meet");
      expect(activeHtml).not.toContain(SECRET_MEET_LINK);
      expect(state.writes).toEqual({
        setCount: 0,
        updateCount: 0,
        deleteCount: 0,
        transactionCount: 0,
      });
      expect((state.registrations.get(reg.id) as unknown as EventRegistrationDoc).attended).toBe(
        false
      );

      // Ended state (17:15 UTC) - includes AudienceMeter link
      vi.setSystemTime(new Date("2026-12-20T17:15:00.000Z"));
      resetWriteCounters();
      const endedEl = await JoinPage({
        params: Promise.resolve({ "event-slug": "ai-agents-live" }),
        searchParams: Promise.resolve({ t: reg.joinToken }),
      });
      const endedHtml = renderToStaticMarkup(endedEl);
      expect(endedHtml).toContain("ended");
      expect(endedHtml).toContain("https://app.audiencemeter.pro/s/554433");
      expect(state.writes).toEqual({
        setCount: 0,
        updateCount: 0,
        deleteCount: 0,
        transactionCount: 0,
      });

      // Missing meetLink, cancelled, and invalid token states
      vi.setSystemTime(new Date("2026-12-20T14:00:00.000Z"));
      seedEvent({
        meetLink: null,
        startAt: "2026-12-20T14:00:00.000Z",
        endAt: "2026-12-20T15:00:00.000Z",
      });
      const missingHtml = renderToStaticMarkup(
        await JoinPage({
          params: Promise.resolve({ "event-slug": "ai-agents-live" }),
          searchParams: Promise.resolve({ t: reg.joinToken }),
        })
      );
      expect(missingHtml).toContain("hasn&#x27;t been posted yet");

      seedEvent({
        status: "cancelled",
        startAt: "2026-12-20T14:00:00.000Z",
        endAt: "2026-12-20T15:00:00.000Z",
      });
      const cancelledHtml = renderToStaticMarkup(
        await JoinPage({
          params: Promise.resolve({ "event-slug": "ai-agents-live" }),
          searchParams: Promise.resolve({ t: reg.joinToken }),
        })
      );
      expect(cancelledHtml).toContain("cancelled");

      const invalidHtml = renderToStaticMarkup(
        await JoinPage({
          params: Promise.resolve({ "event-slug": "ai-agents-live" }),
          searchParams: Promise.resolve({ t: "bad-token" }),
        })
      );
      expect(invalidHtml).toContain("invalid");
      expect(state.writes).toEqual({
        setCount: 0,
        updateCount: 0,
        deleteCount: 0,
        transactionCount: 0,
      });
    });

    it("WebinarRegistrationCard renders cleanly on SSR with required inputs and hidden honeypot", () => {
      const html = renderToStaticMarkup(
        createElement(WebinarRegistrationCard, {
          slug: "ai-agents-live",
          eventTitle: "Building AI Agents Live",
          spotsRemaining: 12,
        })
      );

      expect(html).toContain('name="name"');
      expect(html).toContain('name="email"');
      expect(html).toContain('name="speakerQuestion"');
      expect(html).toContain('name="website"');
      expect(html).toContain("Register for Webinar");
    });
  });
});
