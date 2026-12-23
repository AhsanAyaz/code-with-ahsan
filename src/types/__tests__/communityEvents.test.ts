import { createHash } from "node:crypto";
import { describe, it, expect } from "vitest";
import { isValidIanaTimezone as isValidTzFromHelper } from "@/lib/events/timezone";
import {
  normalizeEmail,
  collectSpeakerInviteEmails,
  registrationDocId,
  slugifyTitle,
  resolveAudienceMeterUrl,
  computeSpotsRemaining,
  toPublicEvent,
  escapeCsvCell,
  isValidIanaTimezone,
  CreateEventSchema,
  UpdateEventSchema,
  EventScreenshotSchema,
  RegisterPayloadSchema,
  RsvpPayloadSchema,
  JoinPayloadSchema,
  CancelEventSchema,
  ManualEmailSchema,
  MediaUploadUrlSchema,
  FinalizeMediaSchema,
  type CommunityEventDoc,
} from "../communityEvents";

function makeBaseEventDoc(overrides: Partial<CommunityEventDoc> = {}): CommunityEventDoc {
  return {
    id: "evt_123",
    slug: "ai-agents-workshop",
    title: "Building AI Agents",
    description: "Hands-on session on agentic workflows.",
    type: "webinar",
    status: "published",
    isVisible: true,
    visibilityOrder: 0,
    startAt: "2026-12-15T14:00:00.000Z",
    endAt: "2026-12-15T15:00:00.000Z",
    timezone: "Asia/Karachi",
    durationMinutes: 60,
    location: "Online — Google Meet",
    speaker: "Ahsan Ayaz",
    speakers: [{ name: "Ahsan Ayaz", role: "GDE Angular & AI" }],
    speakerProposalId: null,
    bannerImageUrl: "https://example.com/banner.png",
    bannerStoragePath: "community-events/evt_123/banner.png",
    bodyMarkdown: "# Welcome",
    recapSummaryMarkdown: null,
    screenshots: [],
    recordingUrls: [],
    meetLink: "https://meet.google.com/abc-defg-hij",
    googleCalendarEventId: "gcal_999",
    hostCalendarEmail: "host@example.com",
    registrationEnabled: true,
    registrationClosedAt: null,
    capacity: 100,
    registrationCount: 12,
    confirmedCount: 8,
    declinedCount: 2,
    attendedCount: 0,
    formSchema: null,
    audienceMeterPin: "123456",
    audienceMeterUrl: null,
    remindersEnabled: { h24: true, h1: true, postEvent: true },
    remindersSent: { h24At: "2026-12-14T14:00:00.000Z" },
    createdBy: "admin_uid_1",
    updatedBy: "admin_uid_2",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-02T10:00:00.000Z",
    ...overrides,
  };
}

describe("normalizeEmail and registrationDocId", () => {
  it("normalizes case and surrounding whitespace", () => {
    expect(normalizeEmail("  Alice.Smith@Example.COM \n")).toBe("alice.smith@example.com");
  });

  it("produces deterministic ${eventId}_${hex16} IDs regardless of email casing/whitespace", () => {
    const id1 = registrationDocId("evt_1", "user@example.com");
    const id2 = registrationDocId("evt_1", "  USER@Example.COM  ");
    const expectedHash = createHash("sha256").update("user@example.com").digest("hex").slice(0, 16);

    expect(id1).toBe(`evt_1_${expectedHash}`);
    expect(id2).toBe(id1);
    expect(id1).toMatch(/^evt_1_[0-9a-f]{16}$/);
  });

  it("handles Unicode emails identically to Node sha256", () => {
    const email = "  Üser+tag@Exämple.org ";
    const expectedHash = createHash("sha256")
      .update(email.trim().toLowerCase(), "utf8")
      .digest("hex")
      .slice(0, 16);
    expect(registrationDocId("evt_u", email)).toBe(`evt_u_${expectedHash}`);
  });
});

describe("slugifyTitle", () => {
  it("generates URL-safe lowercase hyphenated slugs", () => {
    expect(slugifyTitle("Intro to AI Agents (2026)!")).toBe("intro-to-ai-agents-2026");
    expect(slugifyTitle("  Café & Code — Workshop #1  ")).toBe("cafe-code-workshop-1");
  });
});

describe("resolveAudienceMeterUrl", () => {
  it("returns explicit url when both pin and url are provided", () => {
    expect(resolveAudienceMeterUrl("123456", " https://custom.example/poll ")).toBe(
      "https://custom.example/poll"
    );
  });

  it("resolves trimmed pin to AudienceMeter URL when url is empty", () => {
    expect(resolveAudienceMeterUrl(" 123456 ", "")).toBe("https://app.audiencemeter.pro/s/123456");
    expect(resolveAudienceMeterUrl(" 123456 ", null)).toBe(
      "https://app.audiencemeter.pro/s/123456"
    );
    expect(resolveAudienceMeterUrl(" 123456 ", "   ")).toBe(
      "https://app.audiencemeter.pro/s/123456"
    );
  });

  it("returns null when both pin and url are empty or nullish", () => {
    expect(resolveAudienceMeterUrl(null, null)).toBeNull();
    expect(resolveAudienceMeterUrl("   ", "")).toBeNull();
    expect(resolveAudienceMeterUrl()).toBeNull();
  });
});

describe("computeSpotsRemaining", () => {
  it("subtracts active (registered - declined) from capacity", () => {
    expect(computeSpotsRemaining(100, 12, 2)).toBe(90);
  });

  it("returns null when capacity is null (unlimited)", () => {
    expect(computeSpotsRemaining(null, 50, 5)).toBeNull();
  });

  it("floors at 0 when over-subscribed", () => {
    expect(computeSpotsRemaining(10, 15, 2)).toBe(0);
  });
});

describe("toPublicEvent", () => {
  it("strips all private fields including speaker emails and computes spotsRemaining + audienceMeterFeedbackUrl", () => {
    const pub = toPublicEvent(
      makeBaseEventDoc({
        speakers: [
          {
            name: "Ahsan Ayaz",
            role: "GDE Angular & AI",
            email: "private-speaker@example.com",
            profileUrl: "https://codewithahsan.dev",
          },
        ],
        speakerEmails: ["cohost@example.com"],
        calendarInvitedEmails: ["private-speaker@example.com", "cohost@example.com"],
        recordingUrls: [
          { label: "Public Clip", url: "https://youtube.com/watch?v=pub1", isPublic: true },
          { label: "Legacy Public", url: "https://youtube.com/watch?v=legacy" },
          {
            label: "Private Full Session",
            url: "https://drive.google.com/file/d/secret/view",
            isPublic: false,
          },
        ],
      })
    );

    expect(pub).not.toHaveProperty("meetLink");
    expect(pub).not.toHaveProperty("googleCalendarEventId");
    expect(pub).not.toHaveProperty("hostCalendarEmail");
    expect(pub).not.toHaveProperty("speakerEmails");
    expect(pub).not.toHaveProperty("calendarInvitedEmails");
    expect(pub).not.toHaveProperty("bannerStoragePath");
    expect(pub).not.toHaveProperty("createdBy");
    expect(pub).not.toHaveProperty("updatedBy");
    expect(pub).not.toHaveProperty("remindersSent");
    expect(pub.recordingUrls).toEqual([
      { label: "Public Clip", url: "https://youtube.com/watch?v=pub1" },
      { label: "Legacy Public", url: "https://youtube.com/watch?v=legacy" },
    ]);
    expect(JSON.stringify(pub)).not.toContain("drive.google.com/file/d/secret");
    expect(pub.speakers).toEqual([
      {
        name: "Ahsan Ayaz",
        role: "GDE Angular & AI",
        profileUrl: "https://codewithahsan.dev",
      },
    ]);
    expect(pub.speakers[0]).not.toHaveProperty("email");

    expect(pub.spotsRemaining).toBe(90);
    expect(pub.audienceMeterFeedbackUrl).toBe("https://app.audiencemeter.pro/s/123456");
    expect(pub.title).toBe("Building AI Agents");
    expect(pub.startAt).toBe("2026-12-15T14:00:00.000Z");
    expect(pub.endAt).toBe("2026-12-15T15:00:00.000Z");
  });

  it("collectSpeakerInviteEmails merges, deduplicates, and excludes host email", () => {
    expect(
      collectSpeakerInviteEmails({
        speakers: [{ email: "  Alice@Example.com " }, { email: "" }, { email: "host@example.com" }],
        speakerEmails: ["bob@example.com", "alice@example.com"],
        extraEmails: ["BOB@example.com", "charlie@example.com"],
        excludeEmail: "HOST@Example.com",
      })
    ).toEqual(["alice@example.com", "bob@example.com", "charlie@example.com"]);
  });

  it("handles unlimited capacity and over-subscribed capacity", () => {
    expect(toPublicEvent(makeBaseEventDoc({ capacity: null })).spotsRemaining).toBeNull();
    expect(
      toPublicEvent(makeBaseEventDoc({ capacity: 10, registrationCount: 14, declinedCount: 1 }))
        .spotsRemaining
    ).toBe(0);
  });

  it("accepts Firestore Timestamp-like objects and serializes them to ISO strings", () => {
    const ts = (iso: string) => ({ toDate: () => new Date(iso) });
    const pub = toPublicEvent(
      makeBaseEventDoc({
        startAt: ts("2026-12-20T16:30:00.000Z"),
        endAt: ts("2026-12-20T17:30:00.000Z"),
        registrationClosedAt: ts("2026-12-20T16:00:00.000Z"),
        createdAt: ts("2026-12-01T00:00:00.000Z"),
        updatedAt: ts("2026-12-02T00:00:00.000Z"),
      })
    );

    expect(pub.startAt).toBe("2026-12-20T16:30:00.000Z");
    expect(pub.endAt).toBe("2026-12-20T17:30:00.000Z");
    expect(pub.registrationClosedAt).toBe("2026-12-20T16:00:00.000Z");
    expect(pub.createdAt).toBe("2026-12-01T00:00:00.000Z");
    expect(pub.updatedAt).toBe("2026-12-02T00:00:00.000Z");
  });
});

describe("escapeCsvCell", () => {
  it("neutralizes formula-injection prefixes with a leading single quote", () => {
    expect(escapeCsvCell('=HYPERLINK("https://evil.com","click")')).toBe(
      `"'=HYPERLINK(""https://evil.com"",""click"")"`
    );
    expect(escapeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell("+1")).toBe("'+1");
    expect(escapeCsvCell("-2")).toBe("'-2");
    expect(escapeCsvCell("@SUM")).toBe("'@SUM");
    expect(escapeCsvCell("\t=1")).toBe("'\t=1");
    expect(escapeCsvCell("\r=1")).toBe(`"'\r=1"`);
  });

  it("properly quotes commas, quotes, and newlines", () => {
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(undefined)).toBe("");
    expect(escapeCsvCell("1234")).toBe("1234");
    expect(escapeCsvCell("Jane Doe")).toBe("Jane Doe");
    expect(escapeCsvCell('Doe, "Jane"')).toBe('"Doe, ""Jane"""');
    expect(escapeCsvCell("Line 1\nLine 2")).toBe('"Line 1\nLine 2"');
  });

  it("formats valid Dates/Timestamps and returns empty string for invalid Dates instead of throwing", () => {
    const validIso = "2026-12-15T14:00:00.000Z";
    expect(escapeCsvCell(new Date(validIso))).toBe(validIso);
    expect(escapeCsvCell({ toDate: () => new Date(validIso) })).toBe(validIso);
    expect(escapeCsvCell(new Date("not-a-date"))).toBe("");
    expect(escapeCsvCell({ toDate: () => new Date("not-a-date") })).toBe("");
  });
});

describe("Zod schemas", () => {
  it("CreateEventSchema enforces slug regex and applies defaults", () => {
    const parsed = CreateEventSchema.parse({
      title: "AI Workshop",
      slug: "ai-workshop-2026",
      description: "Learn AI workflows.",
      startAt: "2026-12-15T14:00:00Z",
      timezone: "Asia/Karachi",
    });

    expect(parsed.type).toBe("webinar");
    expect(parsed.status).toBe("draft");
    expect(parsed.capacity).toBe(100);
    expect(parsed.durationMinutes).toBe(60);
    expect(parsed.registrationEnabled).toBe(true);
    expect(parsed.isVisible).toBe(true);
    expect(parsed.remindersEnabled).toEqual({ h24: true, h1: true, postEvent: true });

    expect(
      CreateEventSchema.safeParse({
        title: "Bad Slug",
        slug: "Bad_Slug!",
        description: "desc",
        startAt: "2026-12-15T14:00:00Z",
        timezone: "UTC",
      }).success
    ).toBe(false);

    expect(
      CreateEventSchema.safeParse({
        title: "Trailing hyphen",
        slug: "bad-slug-",
        description: "desc",
        startAt: "2026-12-15T14:00:00Z",
        timezone: "UTC",
      }).success
    ).toBe(false);
  });

  it("UpdateEventSchema supports partial updates without injecting create defaults", () => {
    const parsed = UpdateEventSchema.parse({ title: "Updated Title" });
    expect(parsed).toEqual({ title: "Updated Title" });
    expect(parsed).not.toHaveProperty("capacity");
    expect(parsed).not.toHaveProperty("type");
  });

  it("validates and normalizes speaker emails on speakers[] and speakerEmails", () => {
    const parsed = CreateEventSchema.parse({
      title: "Speaker Invite Test",
      slug: "speaker-invite-test",
      startAt: "2026-12-15T14:00:00Z",
      timezone: "UTC",
      speakers: [
        { name: "Jane Doe", email: "  Jane@Example.COM " },
        { name: "No Email Speaker", email: "   " },
      ],
      speakerEmails: ["CoHost@Example.com", "cohost@example.com"],
    });

    expect(parsed.speakers).toEqual([
      { name: "Jane Doe", email: "jane@example.com" },
      { name: "No Email Speaker" },
    ]);
    expect(parsed.speakerEmails).toEqual(["cohost@example.com"]);

    expect(
      UpdateEventSchema.safeParse({
        speakers: [{ name: "Bad Email", email: "not-an-email" }],
      }).success
    ).toBe(false);

    expect(
      UpdateEventSchema.safeParse({
        speakerEmails: ["not-an-email"],
      }).success
    ).toBe(false);
  });

  it("validates registration, RSVP, join, cancel, manual email, and media schemas", () => {
    expect(
      RegisterPayloadSchema.safeParse({
        name: "Ada Lovelace",
        email: "ada@example.com",
        answers: { speakerQuestion: "How do agents handle memory?" },
        website: "",
      }).success
    ).toBe(true);

    expect(RsvpPayloadSchema.safeParse({ token: "abc", choice: "confirmed" }).success).toBe(true);
    expect(RsvpPayloadSchema.safeParse({ token: "abc", choice: "maybe" }).success).toBe(false);

    expect(JoinPayloadSchema.safeParse({ token: "join-tok" }).success).toBe(true);

    expect(CancelEventSchema.parse({})).toEqual({
      deleteCalendarEvent: false,
      sendCancellationEmail: true,
    });

    expect(ManualEmailSchema.parse({ kind: "recap" })).toEqual({
      kind: "recap",
      forceResend: false,
      dryRun: false,
    });

    expect(
      MediaUploadUrlSchema.safeParse({
        kind: "banner",
        contentType: "image/png",
        fileSizeBytes: 1024,
      }).success
    ).toBe(true);
    expect(
      MediaUploadUrlSchema.safeParse({
        kind: "banner",
        contentType: "application/pdf",
        fileSizeBytes: 1024,
      }).success
    ).toBe(false);
    expect(
      MediaUploadUrlSchema.safeParse({
        kind: "screenshot",
        contentType: "image/jpeg",
        fileSizeBytes: 11 * 1024 * 1024,
      }).success
    ).toBe(false);

    expect(
      FinalizeMediaSchema.safeParse({
        kind: "screenshot",
        storagePath: "community-events/evt1/asset1.png",
        caption: "Opening slide",
      }).success
    ).toBe(true);
  });

  it("rejects protocol-relative // and backslash /\\ media URLs while allowing safe https and / paths", () => {
    const baseEvent = {
      title: "Media Validation",
      slug: "media-validation",
      startAt: "2026-12-15T14:00:00Z",
      timezone: "UTC",
    };

    expect(
      CreateEventSchema.safeParse({
        ...baseEvent,
        bannerImageUrl: "/api/dev/storage-download?path=community-events%2F1%2Fbanner.png",
      }).success
    ).toBe(true);
    expect(
      CreateEventSchema.safeParse({
        ...baseEvent,
        bannerImageUrl: "https://storage.googleapis.com/bucket/banner.png",
      }).success
    ).toBe(true);
    expect(
      CreateEventSchema.safeParse({
        ...baseEvent,
        bannerImageUrl: "//evil.example.com/banner.png",
      }).success
    ).toBe(false);
    expect(
      CreateEventSchema.safeParse({
        ...baseEvent,
        bannerImageUrl: "/\\evil.example.com/banner.png",
      }).success
    ).toBe(false);
    expect(
      UpdateEventSchema.safeParse({
        bannerImageUrl: "//evil.example.com/banner.png",
      }).success
    ).toBe(false);
    expect(
      UpdateEventSchema.safeParse({
        bannerImageUrl: "/\\evil.example.com/banner.png",
      }).success
    ).toBe(false);

    const baseShot = {
      id: "shot-1",
      storagePath: "community-events/evt-1/shot-1.png",
      uploadedAt: "2026-12-01T10:00:00.000Z",
    };
    expect(
      EventScreenshotSchema.safeParse({ ...baseShot, url: "/api/dev/storage-download?path=x" })
        .success
    ).toBe(true);
    expect(
      EventScreenshotSchema.safeParse({ ...baseShot, url: "//evil.example.com/shot.png" }).success
    ).toBe(false);
    expect(
      EventScreenshotSchema.safeParse({ ...baseShot, url: "/\\evil.example.com/shot.png" }).success
    ).toBe(false);
    expect(
      EventScreenshotSchema.safeParse({ ...baseShot, url: "javascript:alert(1)" }).success
    ).toBe(false);
  });

  it("shares isValidIanaTimezone between @/lib/events/timezone and @/types/communityEvents", () => {
    expect(isValidIanaTimezone).toBe(isValidTzFromHelper);
    expect(isValidIanaTimezone("Asia/Karachi")).toBe(true);
    expect(isValidIanaTimezone("Invalid/Zone")).toBe(false);
  });
});
