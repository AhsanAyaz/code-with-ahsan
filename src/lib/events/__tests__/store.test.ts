import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import type { CommunityEventDoc } from "@/types/communityEvents";
import type { EventContent } from "@/types/content";

interface MockFirestoreState {
  docs: CommunityEventDoc[];
  orderedGetError: Error | null;
  unorderedGetError: Error | null;
  slugGetError: Error | null;
  recordedWheres: Array<{ field: string; op: string; value: unknown }>;
  recordedOrderBys: Array<{ field: string; dir: string }>;
}

const { state } = vi.hoisted(() => ({
  state: {
    docs: [] as CommunityEventDoc[],
    orderedGetError: null as Error | null,
    unorderedGetError: null as Error | null,
    slugGetError: null as Error | null,
    recordedWheres: [] as Array<{ field: string; op: string; value: unknown }>,
    recordedOrderBys: [] as Array<{ field: string; dir: string }>,
  } satisfies MockFirestoreState,
}));

function matchesWhere(doc: CommunityEventDoc, field: string, op: string, value: unknown): boolean {
  const fieldVal = (doc as unknown as Record<string, unknown>)[field];
  if (op === "==") return fieldVal === value;
  if (op === "in" && Array.isArray(value)) return value.includes(fieldVal);
  return true;
}

function toMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === "string") return new Date(val).getTime();
  if (val instanceof Date) return val.getTime();
  if (
    typeof val === "object" &&
    "toDate" in val &&
    typeof (val as { toDate: () => Date }).toDate === "function"
  ) {
    return (val as { toDate: () => Date }).toDate().getTime();
  }
  return 0;
}

vi.mock("@/lib/firebaseAdmin", () => {
  const makeSnap = (docs: CommunityEventDoc[]) => ({
    empty: docs.length === 0,
    docs: docs.map((doc) => ({
      id: doc.id,
      data: () => {
        const copy: Partial<CommunityEventDoc> = { ...doc };
        delete copy.id;
        return copy;
      },
    })),
  });

  const buildQuery = (
    wheres: Array<{ field: string; op: string; value: unknown }> = [],
    orderBySpec: { field: string; dir: string } | null = null
  ) => ({
    where(field: string, op: string, value: unknown) {
      state.recordedWheres.push({ field, op, value });
      return buildQuery([...wheres, { field, op, value }], orderBySpec);
    },
    orderBy(field: string, dir = "asc") {
      state.recordedOrderBys.push({ field, dir });
      return buildQuery(wheres, { field, dir });
    },
    limit() {
      return buildQuery(wheres, orderBySpec);
    },
    async get() {
      if (orderBySpec && state.orderedGetError) {
        throw state.orderedGetError;
      }
      if (!orderBySpec && wheres.some((w) => w.field === "slug") && state.slugGetError) {
        throw state.slugGetError;
      }
      if (!orderBySpec && state.unorderedGetError) {
        throw state.unorderedGetError;
      }

      // Intentionally return raw state.docs when simulating partial/dirty reads,
      // or filter by slug when querying by slug so both real queries and JS guards get exercised.
      let result = [...state.docs];
      if (wheres.some((w) => w.field === "slug")) {
        result = result.filter((d) => wheres.every((w) => matchesWhere(d, w.field, w.op, w.value)));
      }
      if (orderBySpec) {
        result.sort((a, b) => {
          const av = toMs((a as unknown as Record<string, unknown>)[orderBySpec.field]);
          const bv = toMs((b as unknown as Record<string, unknown>)[orderBySpec.field]);
          return orderBySpec.dir === "desc" ? bv - av : av - bv;
        });
      }
      return makeSnap(result);
    },
  });

  return {
    db: {
      collection(name: string) {
        if (name !== "community_events") {
          throw new Error(`Unexpected collection: ${name}`);
        }
        return buildQuery();
      },
    },
  };
});

import {
  getPublicFirestoreEvents,
  getPublicFirestoreEventBySlug,
  publicCommunityEventToEventContent,
  isSlugTakenByMdx,
} from "../store";
import { getEvents, getEventBySlug } from "@/lib/content/contentProvider";
import { getEventDisplayStatus, isSafePublicUrl } from "@/components/events/eventUtils";
import EventLocalTime from "@/components/events/EventLocalTime";
import EventCard from "@/components/events/EventCard";
import { GET as getPublicIcs } from "@/app/api/events/[slug]/ics/route";

function makeCommunityEvent(overrides: Partial<CommunityEventDoc> = {}): CommunityEventDoc {
  return {
    id: "evt_webinar_1",
    slug: "ai-agents-live-2026",
    title: "Building AI Agents Live",
    description: "Deep dive on agent architectures.",
    type: "webinar",
    status: "published",
    isVisible: true,
    visibilityOrder: 10,
    startAt: "2026-12-20T14:00:00.000Z",
    endAt: "2026-12-20T15:00:00.000Z",
    timezone: "Asia/Karachi",
    durationMinutes: 60,
    location: "Online — Google Meet",
    speaker: "Ahsan Ayaz",
    speakers: [{ name: "Ahsan Ayaz", role: "GDE" }],
    speakerProposalId: null,
    bannerImageUrl: "https://storage.googleapis.com/bucket/banner.png",
    bannerStoragePath: "community-events/evt_webinar_1/banner.png",
    bodyMarkdown: "# Agenda\n- Intro\n- Live coding",
    recapSummaryMarkdown: null,
    screenshots: [],
    recordingUrls: [],
    meetLink: "https://meet.google.com/secret-room-xyz",
    googleCalendarEventId: "gcal_secret_123",
    hostCalendarEmail: "host-private@codewithahsan.dev",
    registrationEnabled: true,
    registrationClosedAt: null,
    capacity: 100,
    registrationCount: 25,
    confirmedCount: 15,
    declinedCount: 5,
    attendedCount: 0,
    formSchema: null,
    audienceMeterPin: "654321",
    audienceMeterUrl: null,
    remindersEnabled: { h24: true, h1: true, postEvent: true },
    remindersSent: { h24At: "2026-12-19T14:00:00.000Z" },
    createdBy: "admin_uid",
    updatedBy: "admin_uid",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("community events merged store", () => {
  beforeEach(() => {
    state.docs = [];
    state.orderedGetError = null;
    state.unorderedGetError = null;
    state.slugGetError = null;
    state.recordedWheres = [];
    state.recordedOrderBys = [];
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("getPublicFirestoreEvents", () => {
    it("queries published/completed/cancelled visible docs, excludes drafts and hidden docs, and strips private fields", async () => {
      state.docs = [
        makeCommunityEvent({
          id: "pub_1",
          slug: "public-webinar",
          status: "published",
          isVisible: true,
        }),
        makeCommunityEvent({
          id: "draft_1",
          slug: "secret-draft",
          status: "draft",
          isVisible: true,
        }),
        makeCommunityEvent({
          id: "hidden_1",
          slug: "unlisted-webinar",
          status: "published",
          isVisible: false,
        }),
        makeCommunityEvent({
          id: "comp_1",
          slug: "past-webinar",
          status: "completed",
          isVisible: true,
        }),
        makeCommunityEvent({
          id: "canc_1",
          slug: "cancelled-webinar",
          status: "cancelled",
          isVisible: true,
        }),
      ];

      const events = await getPublicFirestoreEvents();

      expect(state.recordedWheres).toEqual(
        expect.arrayContaining([
          { field: "status", op: "in", value: ["published", "completed", "cancelled"] },
          { field: "isVisible", op: "==", value: true },
        ])
      );
      expect(state.recordedOrderBys).toEqual([{ field: "startAt", dir: "desc" }]);

      expect(events.map((e) => e.slug)).toEqual([
        "public-webinar",
        "past-webinar",
        "cancelled-webinar",
      ]);

      for (const ev of events) {
        expect(ev).not.toHaveProperty("meetLink");
        expect(ev).not.toHaveProperty("googleCalendarEventId");
        expect(ev).not.toHaveProperty("hostCalendarEmail");
        expect(ev).not.toHaveProperty("bannerStoragePath");
        expect(ev).not.toHaveProperty("createdBy");
        expect(ev).not.toHaveProperty("updatedBy");
        expect(ev).not.toHaveProperty("remindersSent");
      }

      expect(events[0].spotsRemaining).toBe(80);
      expect(events[0].audienceMeterFeedbackUrl).toBe("https://app.audiencemeter.pro/s/654321");
    });

    it("falls back to unordered query + in-memory startAt DESC sort and warns when composite index is building (FAILED_PRECONDITION)", async () => {
      const ts = (iso: string) => ({ toDate: () => new Date(iso) });
      state.docs = [
        makeCommunityEvent({
          id: "older",
          slug: "older-webinar",
          startAt: ts("2026-12-05T10:00:00.000Z"),
          endAt: ts("2026-12-05T11:00:00.000Z"),
        }),
        makeCommunityEvent({
          id: "newest",
          slug: "newest-webinar",
          startAt: ts("2026-12-25T10:00:00.000Z"),
          endAt: ts("2026-12-25T11:00:00.000Z"),
        }),
        makeCommunityEvent({
          id: "middle",
          slug: "middle-webinar",
          startAt: ts("2026-12-15T10:00:00.000Z"),
          endAt: ts("2026-12-15T11:00:00.000Z"),
        }),
      ];
      state.orderedGetError = new Error("9 FAILED_PRECONDITION: The query requires an index.");
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const events = await getPublicFirestoreEvents();

      expect(events.map((e) => e.slug)).toEqual([
        "newest-webinar",
        "middle-webinar",
        "older-webinar",
      ]);
      expect(warnSpy).toHaveBeenCalled();
    });
  });

  describe("getPublicFirestoreEventBySlug", () => {
    it("returns null for draft or unknown slugs and returns sanitized event for published/unlisted slugs", async () => {
      state.docs = [
        makeCommunityEvent({ id: "draft_1", slug: "draft-slug", status: "draft" }),
        makeCommunityEvent({
          id: "unlisted_1",
          slug: "unlisted-slug",
          status: "published",
          isVisible: false,
        }),
      ];

      expect(await getPublicFirestoreEventBySlug("draft-slug")).toBeNull();
      expect(await getPublicFirestoreEventBySlug("does-not-exist")).toBeNull();

      const unlisted = await getPublicFirestoreEventBySlug("unlisted-slug");
      expect(unlisted).not.toBeNull();
      expect(unlisted?.slug).toBe("unlisted-slug");
      expect(unlisted).not.toHaveProperty("meetLink");
      expect(unlisted).not.toHaveProperty("hostCalendarEmail");
    });
  });

  describe("contentProvider merge & build-time safety", () => {
    it("fails open to legacy MDX events and logs a warning when Firestore Admin throws a credential error", async () => {
      const credError = new Error("Could not load the default credentials.");
      state.orderedGetError = credError;
      state.slugGetError = credError;
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const events = await getEvents();
      expect(events.length).toBeGreaterThan(0);
      expect(events.some((e) => e.slug === "building-resilient-uis-with-react")).toBe(true);
      expect(warnSpy).toHaveBeenCalled();

      const mdxEvent = await getEventBySlug("building-resilient-uis-with-react");
      expect(mdxEvent).not.toBeNull();
      expect(mdxEvent?.title).toContain("Building Resilient UIs with React");
    });

    it("overrides legacy MDX event on slug collision without creating duplicate cards and sorts date DESC then visibilityOrder DESC", async () => {
      state.docs = [
        makeCommunityEvent({
          id: "override_1",
          slug: "building-resilient-uis-with-react",
          title: "Building Resilient UIs with React (Live Webinar Edition)",
          startAt: "2028-01-10T18:00:00.000Z",
          endAt: "2028-01-10T19:00:00.000Z",
          visibilityOrder: 5,
        }),
        makeCommunityEvent({
          id: "tie_low",
          slug: "tie-order-low",
          startAt: "2028-02-01T10:00:00.000Z",
          endAt: "2028-02-01T11:00:00.000Z",
          visibilityOrder: 1,
        }),
        makeCommunityEvent({
          id: "tie_high",
          slug: "tie-order-high",
          startAt: "2028-02-01T10:00:00.000Z",
          endAt: "2028-02-01T11:00:00.000Z",
          visibilityOrder: 50,
        }),
      ];

      const events = await getEvents();
      const matching = events.filter((e) => e.slug === "building-resilient-uis-with-react");
      expect(matching).toHaveLength(1);
      expect(matching[0].title).toBe("Building Resilient UIs with React (Live Webinar Edition)");
      expect(matching[0].source).toBe("firestore");

      // tie_high and tie_low share 2028-02-01, so visibilityOrder 50 comes before 1
      expect(events[0].slug).toBe("tie-order-high");
      expect(events[1].slug).toBe("tie-order-low");
      expect(events[2].slug).toBe("building-resilient-uis-with-react");

      const bySlug = await getEventBySlug("building-resilient-uis-with-react");
      expect(bySlug?.title).toBe("Building Resilient UIs with React (Live Webinar Edition)");
      expect(bySlug?.source).toBe("firestore");
    });

    it("checks isSlugTakenByMdx and maps PublicCommunityEvent fields to EventContent", () => {
      expect(isSlugTakenByMdx("building-resilient-uis-with-react")).toBe(true);
      expect(isSlugTakenByMdx("brand-new-webinar-2027")).toBe(false);

      const content = publicCommunityEventToEventContent({
        id: "evt_99",
        slug: "completed-webinar",
        title: "Completed Webinar",
        description: "Summary",
        type: "webinar",
        status: "completed",
        isVisible: true,
        visibilityOrder: 3,
        startAt: "2026-12-01T14:00:00.000Z",
        endAt: "2026-12-01T15:00:00.000Z",
        timezone: "UTC",
        durationMinutes: 60,
        location: "Online — Google Meet",
        speaker: null,
        speakers: [{ name: "Ahsan Ayaz", role: "GDE" }],
        speakerProposalId: null,
        bannerImageUrl: "https://example.com/b.png",
        bodyMarkdown: "# Body",
        recapSummaryMarkdown: "## Key Takeaways",
        screenshots: [
          {
            id: "s1",
            url: "https://example.com/s1.png",
            storagePath: "community-events/evt_99/s1.png",
            caption: "Slide 1",
            uploadedAt: "2026-12-01T16:00:00.000Z",
          },
        ],
        recordingUrls: [{ label: "YouTube", url: "https://youtube.com/watch?v=123" }],
        registrationEnabled: false,
        registrationClosedAt: null,
        capacity: 50,
        registrationCount: 20,
        confirmedCount: 15,
        declinedCount: 2,
        attendedCount: 12,
        spotsRemaining: 32,
        formSchema: null,
        audienceMeterPin: "112233",
        audienceMeterUrl: null,
        audienceMeterFeedbackUrl: "https://app.audiencemeter.pro/s/112233",
        remindersEnabled: { h24: true, h1: true, postEvent: true },
        createdAt: "2026-11-20T10:00:00.000Z",
        updatedAt: "2026-12-01T16:00:00.000Z",
      });

      expect(content).toMatchObject({
        slug: "completed-webinar",
        source: "firestore",
        status: "completed",
        speaker: "Ahsan Ayaz (GDE)",
        bannerImage: "https://example.com/b.png",
        spotsRemaining: 32,
        recapSummaryMarkdown: "## Key Takeaways",
        audienceMeterFeedbackUrl: "https://app.audiencemeter.pro/s/112233",
      });
      expect(content.screenshots).toHaveLength(1);
      expect(content.recordingUrls).toHaveLength(1);
    });
  });

  describe("getEventDisplayStatus (timestamp-aware + MDX date-only compatibility)", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("uses exact startAt/endAt timestamps when present", () => {
      vi.useFakeTimers();

      const webinar: EventContent = {
        slug: "live-webinar",
        title: "Live Webinar",
        description: "Desc",
        type: "webinar",
        date: "2026-12-15T14:00:00.000Z",
        endDate: "2026-12-15T15:00:00.000Z",
        startAt: "2026-12-15T14:00:00.000Z",
        endAt: "2026-12-15T15:00:00.000Z",
        timezone: "UTC",
        status: "upcoming",
        source: "firestore",
        body: "",
      };

      // Day before -> upcoming
      vi.setSystemTime(new Date("2026-12-14T23:59:59.000Z"));
      expect(getEventDisplayStatus(webinar)).toBe("upcoming");

      // Same day before startAt -> happening today
      vi.setSystemTime(new Date("2026-12-15T08:00:00.000Z"));
      expect(getEventDisplayStatus(webinar)).toBe("happening today");

      // Live during session -> happening today
      vi.setSystemTime(new Date("2026-12-15T14:30:00.000Z"));
      expect(getEventDisplayStatus(webinar)).toBe("happening today");

      // 1 second after endAt on the exact same calendar day -> completed
      vi.setSystemTime(new Date("2026-12-15T15:00:01.000Z"));
      expect(getEventDisplayStatus(webinar)).toBe("completed");
    });

    it("preserves date-only behavior for MDX events without startAt", () => {
      vi.useFakeTimers();

      const mdxEvent: EventContent = {
        slug: "mdx-talk",
        title: "MDX Talk",
        description: "Desc",
        type: "tech-talk",
        date: "2026-07-17",
        endDate: null,
        status: "upcoming",
        body: "",
      };

      vi.setSystemTime(new Date("2026-07-16T22:00:00.000Z"));
      expect(getEventDisplayStatus(mdxEvent)).toBe("upcoming");

      vi.setSystemTime(new Date("2026-07-17T23:00:00.000Z"));
      expect(getEventDisplayStatus(mdxEvent)).toBe("happening today");

      vi.setSystemTime(new Date("2026-07-18T00:01:00.000Z"));
      expect(getEventDisplayStatus(mdxEvent)).toBe("completed");
    });

    it("returns cancelled regardless of timestamps and honors explicit completed status for Firestore events", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-10T10:00:00.000Z"));

      const cancelled: EventContent = {
        slug: "cancelled-talk",
        title: "Cancelled",
        description: "",
        type: "webinar",
        date: "2026-12-20T14:00:00.000Z",
        startAt: "2026-12-20T14:00:00.000Z",
        endAt: "2026-12-20T15:00:00.000Z",
        status: "cancelled",
        source: "firestore",
        body: "",
      };
      expect(getEventDisplayStatus(cancelled)).toBe("cancelled");

      const earlyCompleted: EventContent = {
        ...cancelled,
        status: "completed",
      };
      expect(getEventDisplayStatus(earlyCompleted)).toBe("completed");
    });

    it("evaluates same-day boundary in event.timezone when provided", () => {
      vi.useFakeTimers();

      // 2026-12-15T20:00:00Z is 2026-12-16 01:00 AM PKT in Asia/Karachi
      const pktEvent: EventContent = {
        slug: "pkt-webinar",
        title: "PKT Webinar",
        description: "",
        type: "webinar",
        date: "2026-12-15T20:00:00.000Z",
        startAt: "2026-12-15T20:00:00.000Z",
        endAt: "2026-12-15T21:00:00.000Z",
        timezone: "Asia/Karachi",
        status: "upcoming",
        source: "firestore",
        body: "",
      };

      // 15:00 PKT on Dec 15 -> still upcoming because event is Dec 16 PKT
      vi.setSystemTime(new Date("2026-12-15T10:00:00.000Z"));
      expect(getEventDisplayStatus(pktEvent)).toBe("upcoming");

      // 00:30 PKT on Dec 16 -> happening today in Asia/Karachi
      vi.setSystemTime(new Date("2026-12-15T19:30:00.000Z"));
      expect(getEventDisplayStatus(pktEvent)).toBe("happening today");
    });
  });

  describe("public UI helpers & rendering", () => {
    it("isSafePublicUrl allows http/https and safe relative paths, rejecting javascript: and protocol-relative URLs", () => {
      expect(isSafePublicUrl("https://example.com/banner.png")).toBe(true);
      expect(isSafePublicUrl("http://localhost:3000/img.png")).toBe(true);
      expect(isSafePublicUrl("/static/images/a.png", true)).toBe(true);
      expect(isSafePublicUrl("/static/images/a.png", false)).toBe(false);
      expect(isSafePublicUrl("//evil.com/x.png", true)).toBe(false);
      expect(isSafePublicUrl("/\\evil.com/x.png", true)).toBe(false);
      expect(isSafePublicUrl("  /\\evil.com/x.png", true)).toBe(false);
      expect(isSafePublicUrl("javascript:alert(1)", true)).toBe(false);
      expect(isSafePublicUrl("   ", true)).toBe(false);
    });

    it("EventLocalTime and EventCard render formatted timezone time, banner, and spots remaining without duplicate same-day dates", () => {
      const localTimeHtml = renderToStaticMarkup(
        createElement(EventLocalTime, {
          startAt: "2028-03-10T14:00:00.000Z",
          endAt: "2028-03-10T15:00:00.000Z",
          timezone: "Asia/Karachi",
        })
      );
      expect(localTimeHtml).toContain("Asia/Karachi");
      expect(localTimeHtml).toContain("7:00 PM");
      expect(localTimeHtml).toContain("8:00 PM");

      const cardHtml = renderToStaticMarkup(
        createElement(EventCard, {
          event: {
            slug: "webinar-card-test",
            title: "Agentic Workflows",
            description: "Build reliable agents",
            type: "webinar",
            date: "2028-03-10T14:00:00.000Z",
            endDate: "2028-03-10T15:00:00.000Z",
            startAt: "2028-03-10T14:00:00.000Z",
            endAt: "2028-03-10T15:00:00.000Z",
            timezone: "Asia/Karachi",
            bannerImage: "https://example.com/banner.png",
            registrationEnabled: true,
            spotsRemaining: 14,
            status: "upcoming",
            source: "firestore",
            body: "",
          },
        })
      );
      expect(cardHtml).toContain('src="https://example.com/banner.png"');
      expect(cardHtml).toContain("14 spots left");
      expect(cardHtml).toContain("7:00 PM");
      expect(cardHtml).toContain('href="/events/webinar-card-test"');
    });
  });

  describe("GET /api/events/[slug]/ics", () => {
    it("returns text/calendar download pointing to /events/[slug] and omits private emails/meetLink", async () => {
      state.docs = [
        makeCommunityEvent({
          id: "evt_ics_1",
          slug: "public-ics-webinar",
          title: "Public ICS Webinar",
          description: "Join us online.",
          startAt: "2026-12-20T14:00:00.000Z",
          endAt: "2026-12-20T15:00:00.000Z",
          meetLink: "https://meet.google.com/super-secret-meet",
          hostCalendarEmail: "private-host@example.com",
        }),
      ];

      const req = new NextRequest(
        "https://www.codewithahsan.dev/api/events/public-ics-webinar/ics"
      );
      const res = await getPublicIcs(req, {
        params: Promise.resolve({ slug: "public-ics-webinar" }),
      });

      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
      expect(res.headers.get("content-disposition")).toContain("public-ics-webinar.ics");

      const body = await res.text();
      const unfolded = body.replace(/\r\n[ \t]/g, "");
      expect(unfolded).toContain("BEGIN:VCALENDAR\r\n");
      expect(unfolded).toContain("DTSTART:20261220T140000Z\r\n");
      expect(unfolded).toContain("DTEND:20261220T150000Z\r\n");
      expect(unfolded).toContain("/events/public-ics-webinar\r\n");
      expect(unfolded).not.toContain("ORGANIZER");
      expect(unfolded).not.toContain("private-host@example.com");
      expect(unfolded).not.toContain("super-secret-meet");
    });

    it("returns 404 for drafts and unknown slugs", async () => {
      state.docs = [
        makeCommunityEvent({ id: "draft_ics", slug: "draft-webinar", status: "draft" }),
      ];

      const draftRes = await getPublicIcs(
        new NextRequest("https://www.codewithahsan.dev/api/events/draft-webinar/ics"),
        { params: Promise.resolve({ slug: "draft-webinar" }) }
      );
      expect(draftRes.status).toBe(404);

      const unknownRes = await getPublicIcs(
        new NextRequest("https://www.codewithahsan.dev/api/events/nonexistent-slug/ics"),
        { params: Promise.resolve({ slug: "nonexistent-slug" }) }
      );
      expect(unknownRes.status).toBe(404);
    });

    it("emits METHOD:CANCEL and STATUS:CANCELLED when the event is cancelled", async () => {
      state.docs = [
        makeCommunityEvent({
          id: "evt_ics_cancel",
          slug: "cancelled-ics-webinar",
          status: "cancelled",
          startAt: "2026-12-20T14:00:00.000Z",
          endAt: "2026-12-20T15:00:00.000Z",
        }),
      ];

      const res = await getPublicIcs(
        new NextRequest("https://www.codewithahsan.dev/api/events/cancelled-ics-webinar/ics"),
        { params: Promise.resolve({ slug: "cancelled-ics-webinar" }) }
      );

      expect(res.status).toBe(200);
      const unfolded = (await res.text()).replace(/\r\n[ \t]/g, "");
      expect(unfolded).toContain("METHOD:CANCEL\r\n");
      expect(unfolded).toContain("STATUS:CANCELLED\r\n");
    });
  });
});
