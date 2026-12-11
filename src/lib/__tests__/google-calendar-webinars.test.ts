import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCipheriv, randomBytes } from "crypto";

const ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function encryptTestToken(token: string): string {
  const key = Buffer.from(ENCRYPTION_KEY, "hex");
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  let encrypted = cipher.update(token, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag().toString("hex");
  return `${iv.toString("hex")}:${authTag}:${encrypted}`;
}

interface MockProfile {
  id: string;
  uid?: string;
  email?: string;
  isAdmin?: boolean;
  googleCalendarConnected?: boolean;
  googleCalendarRefreshToken?: string;
}

const {
  mockProfiles,
  mockWhereSpy,
  mockSetCredentials,
  mockOn,
  mockEventsInsert,
  mockEventsPatch,
  mockEventsDelete,
  mockOAuth2Instances,
} = vi.hoisted(() => ({
  mockProfiles: [] as MockProfile[],
  mockWhereSpy: vi.fn(),
  mockSetCredentials: vi.fn(),
  mockOn: vi.fn(),
  mockEventsInsert: vi.fn(),
  mockEventsPatch: vi.fn(),
  mockEventsDelete: vi.fn(),
  mockOAuth2Instances: [] as Array<{
    setCredentials: ReturnType<typeof vi.fn>;
    on: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock("googleapis", () => {
  class MockOAuth2 {
    setCredentials = mockSetCredentials;
    on = mockOn;
    constructor() {
      mockOAuth2Instances.push(this);
    }
  }

  return {
    google: {
      auth: {
        OAuth2: MockOAuth2,
      },
      calendar: vi.fn(() => ({
        events: {
          insert: mockEventsInsert,
          patch: mockEventsPatch,
          delete: mockEventsDelete,
        },
      })),
    },
  };
});

vi.mock("@/lib/firebaseAdmin", () => {
  const makeSnapshot = (matches: MockProfile[]) => ({
    empty: matches.length === 0,
    docs: matches.map((profile) => ({
      id: profile.id,
      data: () => ({ ...profile }),
      ref: { update: vi.fn() },
    })),
  });

  return {
    db: {
      collection: vi.fn((collectionName: string) => {
        if (collectionName !== "mentorship_profiles") {
          throw new Error(`Unexpected collection: ${collectionName}`);
        }
        return {
          doc: vi.fn((docId: string) => ({
            get: vi.fn(async () => {
              const found = mockProfiles.find((p) => p.id === docId);
              return found
                ? {
                    exists: true,
                    id: found.id,
                    data: (): MockProfile | undefined => ({ ...found }),
                    ref: { update: vi.fn() },
                  }
                : {
                    exists: false,
                    id: docId,
                    data: (): MockProfile | undefined => undefined,
                  };
            }),
          })),
          where: vi.fn((field: string, op: string, value: unknown) => {
            mockWhereSpy(field, op, value);
            return {
              limit: vi.fn((n: number) => ({
                get: vi.fn(async () => {
                  const matches = mockProfiles
                    .filter((p) => Reflect.get(p, field) === value)
                    .slice(0, n);
                  return makeSnapshot(matches);
                }),
              })),
            };
          }),
        };
      }),
    },
  };
});

import {
  getAdminCalendarClient,
  createConsultingCalendarEvent,
  createWebinarCalendarEvent,
  updateWebinarCalendarEvent,
  deleteWebinarCalendarEvent,
} from "@/lib/google-calendar";

describe("google-calendar webinar helpers", () => {
  beforeEach(() => {
    mockProfiles.length = 0;
    mockOAuth2Instances.length = 0;
    vi.clearAllMocks();

    vi.stubEnv("GOOGLE_CALENDAR_ENCRYPTION_KEY", ENCRYPTION_KEY);
    vi.stubEnv("GOOGLE_CLIENT_ID", "test-client-id");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-client-secret");
    vi.stubEnv("GOOGLE_REDIRECT_URI", "http://localhost:3000/api/callback");
    vi.stubEnv("ADMIN_EMAIL", "admin@codewithahsan.dev");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("getAdminCalendarClient", () => {
    it("resolves canonical ADMIN_EMAIL profile first and returns authClient + hostCalendarEmail", async () => {
      const token = encryptTestToken("admin-refresh-token");
      mockProfiles.push({
        id: "admin-doc-1",
        uid: "admin-uid-1",
        email: "admin@codewithahsan.dev",
        isAdmin: true,
        googleCalendarConnected: true,
        googleCalendarRefreshToken: token,
      });

      const result = await getAdminCalendarClient();

      expect(result).not.toBeNull();
      expect(result?.hostCalendarEmail).toBe("admin@codewithahsan.dev");
      expect(mockSetCredentials).toHaveBeenCalledWith({
        refresh_token: "admin-refresh-token",
      });
    });

    it("falls back to isAdmin == true when ADMIN_EMAIL has no connected calendar", async () => {
      const token = encryptTestToken("secondary-admin-token");
      mockProfiles.push(
        {
          id: "admin-doc-1",
          uid: "admin-uid-1",
          email: "admin@codewithahsan.dev",
          isAdmin: false,
        },
        {
          id: "admin-doc-2",
          uid: "admin-uid-2",
          email: "backup-admin@codewithahsan.dev",
          isAdmin: true,
          googleCalendarConnected: true,
          googleCalendarRefreshToken: token,
        }
      );

      const result = await getAdminCalendarClient();

      expect(result).not.toBeNull();
      expect(result?.hostCalendarEmail).toBe("backup-admin@codewithahsan.dev");
      expect(mockSetCredentials).toHaveBeenCalledWith({
        refresh_token: "secondary-admin-token",
      });
    });

    it("returns null in production when neither ADMIN_EMAIL nor isAdmin == true has a connected calendar and does NOT query arbitrary mentor profiles", async () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("FIRESTORE_EMULATOR_HOST", "");

      const mentorToken = encryptTestToken("arbitrary-mentor-token");
      mockProfiles.push({
        id: "mentor-doc-1",
        uid: "mentor-uid-1",
        email: "mentor@example.com",
        isAdmin: false,
        googleCalendarConnected: true,
        googleCalendarRefreshToken: mentorToken,
      });

      const result = await getAdminCalendarClient();

      expect(result).toBeNull();
      expect(mockWhereSpy).not.toHaveBeenCalledWith("googleCalendarConnected", "==", true);
      expect(mockSetCredentials).not.toHaveBeenCalled();
    });

    it("allows the 3rd fallback in development when FIRESTORE_EMULATOR_HOST is set", async () => {
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("FIRESTORE_EMULATOR_HOST", "localhost:8080");

      const mentorToken = encryptTestToken("emulator-mentor-token");
      mockProfiles.push({
        id: "mentor-doc-1",
        uid: "mentor-uid-1",
        email: "emulator-host@example.com",
        isAdmin: false,
        googleCalendarConnected: true,
        googleCalendarRefreshToken: mentorToken,
      });

      const result = await getAdminCalendarClient();

      expect(result).not.toBeNull();
      expect(result?.hostCalendarEmail).toBe("emulator-host@example.com");
      expect(mockWhereSpy).toHaveBeenCalledWith("googleCalendarConnected", "==", true);
      expect(mockSetCredentials).toHaveBeenCalledWith({
        refresh_token: "emulator-mentor-token",
      });
    });

    it("does NOT allow the 3rd fallback in development when FIRESTORE_EMULATOR_HOST is not set", async () => {
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("FIRESTORE_EMULATOR_HOST", "");

      const mentorToken = encryptTestToken("mentor-token");
      mockProfiles.push({
        id: "mentor-doc-1",
        uid: "mentor-uid-1",
        email: "mentor@example.com",
        isAdmin: false,
        googleCalendarConnected: true,
        googleCalendarRefreshToken: mentorToken,
      });

      const result = await getAdminCalendarClient();

      expect(result).toBeNull();
      expect(mockWhereSpy).not.toHaveBeenCalledWith("googleCalendarConnected", "==", true);
    });
  });

  describe("createWebinarCalendarEvent", () => {
    it("inserts a Google Meet event with host-only attendee and sendUpdates='none' when no speakerEmails", async () => {
      mockProfiles.push({
        id: "admin-doc-1",
        uid: "admin-uid-1",
        email: "admin@codewithahsan.dev",
        isAdmin: true,
        googleCalendarRefreshToken: encryptTestToken("admin-token"),
      });

      mockEventsInsert.mockResolvedValueOnce({
        data: {
          id: "gcal-webinar-123",
          hangoutLink: "https://meet.google.com/abc-defg-hij",
        },
      });

      const startAt = new Date("2026-12-20T15:00:00.000Z");
      const endAt = new Date("2026-12-20T16:00:00.000Z");

      const result = await createWebinarCalendarEvent({
        eventId: "evt_42",
        title: "Building AI Agents",
        description: "Live community webinar",
        startAt,
        endAt,
        timezone: "UTC",
      });

      expect(result).toEqual({
        calendarEventId: "gcal-webinar-123",
        meetLink: "https://meet.google.com/abc-defg-hij",
        hostCalendarEmail: "admin@codewithahsan.dev",
      });

      expect(mockEventsInsert).toHaveBeenCalledWith({
        calendarId: "primary",
        conferenceDataVersion: 1,
        sendUpdates: "none",
        requestBody: expect.objectContaining({
          summary: "Building AI Agents",
          description: "Live community webinar",
          start: { dateTime: startAt.toISOString(), timeZone: "UTC" },
          end: { dateTime: endAt.toISOString(), timeZone: "UTC" },
          attendees: [{ email: "admin@codewithahsan.dev" }],
          conferenceData: {
            createRequest: {
              requestId: "webinar-evt_42",
              conferenceSolutionKey: { type: "hangoutsMeet" },
            },
          },
        }),
      });
    });

    it("includes speakerEmails and uses sendUpdates='all' when speakerEmails are provided", async () => {
      mockProfiles.push({
        id: "admin-doc-1",
        uid: "admin-uid-1",
        email: "admin@codewithahsan.dev",
        isAdmin: true,
        googleCalendarRefreshToken: encryptTestToken("admin-token"),
      });

      mockEventsInsert.mockResolvedValueOnce({
        data: {
          id: "gcal-webinar-456",
          conferenceData: {
            entryPoints: [
              {
                entryPointType: "video",
                uri: "https://meet.google.com/xyz-uvwx-yz1",
              },
            ],
          },
        },
      });

      const result = await createWebinarCalendarEvent({
        eventId: "evt_99",
        title: "Angular Signals Deep Dive",
        description: "With guest speaker",
        startAt: new Date("2026-12-22T17:00:00.000Z"),
        endAt: new Date("2026-12-22T18:00:00.000Z"),
        timezone: "Europe/Berlin",
        speakerEmails: ["guest@example.com"],
      });

      expect(result).toEqual({
        calendarEventId: "gcal-webinar-456",
        meetLink: "https://meet.google.com/xyz-uvwx-yz1",
        hostCalendarEmail: "admin@codewithahsan.dev",
      });

      expect(mockEventsInsert).toHaveBeenCalledWith(
        expect.objectContaining({
          conferenceDataVersion: 1,
          sendUpdates: "all",
          requestBody: expect.objectContaining({
            attendees: [{ email: "admin@codewithahsan.dev" }, { email: "guest@example.com" }],
          }),
        })
      );
    });

    it("returns null fields when host calendar is disconnected", async () => {
      vi.stubEnv("NODE_ENV", "production");

      const result = await createWebinarCalendarEvent({
        eventId: "evt_disconnected",
        title: "Disconnected Webinar",
        description: "No host calendar",
        startAt: new Date("2026-12-22T17:00:00.000Z"),
        endAt: new Date("2026-12-22T18:00:00.000Z"),
        timezone: "UTC",
      });

      expect(result).toEqual({
        calendarEventId: null,
        meetLink: null,
        hostCalendarEmail: null,
      });
      expect(mockEventsInsert).not.toHaveBeenCalled();
    });
  });

  describe("updateWebinarCalendarEvent", () => {
    it("calls calendar.events.patch and returns true", async () => {
      mockProfiles.push({
        id: "admin-doc-1",
        uid: "admin-uid-1",
        email: "admin@codewithahsan.dev",
        isAdmin: true,
        googleCalendarRefreshToken: encryptTestToken("admin-token"),
      });

      mockEventsPatch.mockResolvedValueOnce({ data: { id: "gcal-webinar-123" } });

      const startAt = new Date("2026-12-21T15:00:00.000Z");
      const endAt = new Date("2026-12-21T16:30:00.000Z");

      const ok = await updateWebinarCalendarEvent("gcal-webinar-123", {
        title: "Updated Title",
        description: "Updated description",
        startAt,
        endAt,
        timezone: "Asia/Karachi",
      });

      expect(ok).toBe(true);
      expect(mockEventsPatch).toHaveBeenCalledWith({
        calendarId: "primary",
        eventId: "gcal-webinar-123",
        sendUpdates: "none",
        requestBody: {
          summary: "Updated Title",
          description: "Updated description",
          start: { dateTime: startAt.toISOString(), timeZone: "Asia/Karachi" },
          end: { dateTime: endAt.toISOString(), timeZone: "Asia/Karachi" },
        },
      });
    });

    it("returns false when calendar is disconnected", async () => {
      vi.stubEnv("NODE_ENV", "production");

      const ok = await updateWebinarCalendarEvent("gcal-webinar-123", {
        title: "Updated Title",
        description: "Updated description",
        startAt: new Date("2026-12-21T15:00:00.000Z"),
        endAt: new Date("2026-12-21T16:30:00.000Z"),
        timezone: "UTC",
      });

      expect(ok).toBe(false);
      expect(mockEventsPatch).not.toHaveBeenCalled();
    });

    it("early-returns false for blank calendarEventId without looking up OAuth tokens", async () => {
      mockProfiles.push({
        id: "admin-doc-1",
        uid: "admin-uid-1",
        email: "admin@codewithahsan.dev",
        isAdmin: true,
        googleCalendarRefreshToken: encryptTestToken("admin-token"),
      });

      const input = {
        title: "Updated Title",
        description: "Updated description",
        startAt: new Date("2026-12-21T15:00:00.000Z"),
        endAt: new Date("2026-12-21T16:30:00.000Z"),
        timezone: "UTC",
      };

      expect(await updateWebinarCalendarEvent("", input)).toBe(false);
      expect(await updateWebinarCalendarEvent("   ", input)).toBe(false);
      expect(mockWhereSpy).not.toHaveBeenCalled();
      expect(mockSetCredentials).not.toHaveBeenCalled();
      expect(mockEventsPatch).not.toHaveBeenCalled();
    });

    it("patches attendees and sets sendUpdates='all' when speakerEmails are provided", async () => {
      mockProfiles.push({
        id: "admin-doc-1",
        uid: "admin-uid-1",
        email: "admin@codewithahsan.dev",
        isAdmin: true,
        googleCalendarRefreshToken: encryptTestToken("admin-token"),
      });

      mockEventsPatch.mockResolvedValueOnce({ data: { id: "gcal-webinar-123" } });

      const startAt = new Date("2026-12-21T15:00:00.000Z");
      const endAt = new Date("2026-12-21T16:30:00.000Z");

      const ok = await updateWebinarCalendarEvent("gcal-webinar-123", {
        title: "With Speaker",
        description: "Updated with guest speaker",
        startAt,
        endAt,
        timezone: "UTC",
        speakerEmails: [
          "speaker@example.com",
          "SPEAKER@example.com",
          "admin@codewithahsan.dev",
          "cohost@example.com",
        ],
      });

      expect(ok).toBe(true);
      expect(mockEventsPatch).toHaveBeenCalledWith({
        calendarId: "primary",
        eventId: "gcal-webinar-123",
        sendUpdates: "all",
        requestBody: {
          summary: "With Speaker",
          description: "Updated with guest speaker",
          start: { dateTime: startAt.toISOString(), timeZone: "UTC" },
          end: { dateTime: endAt.toISOString(), timeZone: "UTC" },
          attendees: [
            { email: "admin@codewithahsan.dev" },
            { email: "speaker@example.com" },
            { email: "cohost@example.com" },
          ],
        },
      });
    });

    it("supports removing all speakers with notifyAttendees=true", async () => {
      mockProfiles.push({
        id: "admin-doc-1",
        uid: "admin-uid-1",
        email: "admin@codewithahsan.dev",
        isAdmin: true,
        googleCalendarRefreshToken: encryptTestToken("admin-token"),
      });

      mockEventsPatch.mockResolvedValueOnce({ data: { id: "gcal-webinar-123" } });

      const startAt = new Date("2026-12-21T15:00:00.000Z");
      const endAt = new Date("2026-12-21T16:30:00.000Z");

      const ok = await updateWebinarCalendarEvent("gcal-webinar-123", {
        title: "Host Only Now",
        description: "Speaker removed",
        startAt,
        endAt,
        timezone: "UTC",
        speakerEmails: [],
        notifyAttendees: true,
      });

      expect(ok).toBe(true);
      expect(mockEventsPatch).toHaveBeenCalledWith({
        calendarId: "primary",
        eventId: "gcal-webinar-123",
        sendUpdates: "all",
        requestBody: {
          summary: "Host Only Now",
          description: "Speaker removed",
          start: { dateTime: startAt.toISOString(), timeZone: "UTC" },
          end: { dateTime: endAt.toISOString(), timeZone: "UTC" },
          attendees: [{ email: "admin@codewithahsan.dev" }],
        },
      });
    });
  });

  describe("deleteWebinarCalendarEvent", () => {
    it("calls calendar.events.delete with sendUpdates='none' and returns true", async () => {
      mockProfiles.push({
        id: "admin-doc-1",
        uid: "admin-uid-1",
        email: "admin@codewithahsan.dev",
        isAdmin: true,
        googleCalendarRefreshToken: encryptTestToken("admin-token"),
      });

      mockEventsDelete.mockResolvedValueOnce({});

      const ok = await deleteWebinarCalendarEvent("gcal-webinar-123");

      expect(ok).toBe(true);
      expect(mockEventsDelete).toHaveBeenCalledWith({
        calendarId: "primary",
        eventId: "gcal-webinar-123",
        sendUpdates: "none",
      });
    });

    it("treats 404 and 410 errors as success (true)", async () => {
      mockProfiles.push({
        id: "admin-doc-1",
        uid: "admin-uid-1",
        email: "admin@codewithahsan.dev",
        isAdmin: true,
        googleCalendarRefreshToken: encryptTestToken("admin-token"),
      });

      mockEventsDelete.mockRejectedValueOnce({ code: 404, message: "Not Found" });
      expect(await deleteWebinarCalendarEvent("gcal-missing-404")).toBe(true);

      mockEventsDelete.mockRejectedValueOnce({
        response: { status: 410 },
        message: "Gone",
      });
      expect(await deleteWebinarCalendarEvent("gcal-missing-410")).toBe(true);
    });

    it("returns false when calendar is disconnected", async () => {
      vi.stubEnv("NODE_ENV", "production");

      const ok = await deleteWebinarCalendarEvent("gcal-webinar-123");

      expect(ok).toBe(false);
      expect(mockEventsDelete).not.toHaveBeenCalled();
    });

    it("returns false on non-404/410 Calendar API errors", async () => {
      mockProfiles.push({
        id: "admin-doc-1",
        uid: "admin-uid-1",
        email: "admin@codewithahsan.dev",
        isAdmin: true,
        googleCalendarRefreshToken: encryptTestToken("admin-token"),
      });

      mockEventsDelete.mockRejectedValueOnce({
        response: { status: 500 },
        message: "Internal Error",
      });

      const ok = await deleteWebinarCalendarEvent("gcal-webinar-123");
      expect(ok).toBe(false);
    });

    it("calls calendar.events.delete with sendUpdates='all' when notifyAttendees is true", async () => {
      mockProfiles.push({
        id: "admin-doc-1",
        uid: "admin-uid-1",
        email: "admin@codewithahsan.dev",
        isAdmin: true,
        googleCalendarRefreshToken: encryptTestToken("admin-token"),
      });

      mockEventsDelete.mockResolvedValueOnce({});

      const ok = await deleteWebinarCalendarEvent("gcal-webinar-123", undefined, {
        notifyAttendees: true,
      });

      expect(ok).toBe(true);
      expect(mockEventsDelete).toHaveBeenCalledWith({
        calendarId: "primary",
        eventId: "gcal-webinar-123",
        sendUpdates: "all",
      });
    });

    it("early-returns false for blank calendarEventId without looking up OAuth tokens", async () => {
      mockProfiles.push({
        id: "admin-doc-1",
        uid: "admin-uid-1",
        email: "admin@codewithahsan.dev",
        isAdmin: true,
        googleCalendarRefreshToken: encryptTestToken("admin-token"),
      });

      expect(await deleteWebinarCalendarEvent("")).toBe(false);
      expect(await deleteWebinarCalendarEvent("   ")).toBe(false);
      expect(mockWhereSpy).not.toHaveBeenCalled();
      expect(mockSetCredentials).not.toHaveBeenCalled();
      expect(mockEventsDelete).not.toHaveBeenCalled();
    });
  });

  describe("strict webinar host calendar isolation", () => {
    it("does NOT fall back to another isAdmin profile when the owner calendar is disconnected", async () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("FIRESTORE_EMULATOR_HOST", "");
      vi.stubEnv("ADMIN_EMAIL", "ahsan.ubitian@gmail.com");
      vi.stubEnv("WEBINAR_HOST_CALENDAR_EMAIL", "");

      mockProfiles.push(
        {
          id: "ahsan-doc",
          uid: "ahsan-uid",
          email: "ahsan.ubitian@gmail.com",
          isAdmin: true,
          googleCalendarConnected: false,
        },
        {
          id: "other-admin-doc",
          uid: "other-admin-uid",
          email: "other-admin@gmail.com",
          isAdmin: true,
          googleCalendarConnected: true,
          googleCalendarRefreshToken: encryptTestToken("other-admin-token"),
        }
      );

      const result = await createWebinarCalendarEvent({
        eventId: "evt-strict-1",
        title: "Strict Host Webinar",
        description: "Must not use another admin's calendar",
        startAt: new Date("2026-12-20T14:00:00.000Z"),
        endAt: new Date("2026-12-20T15:00:00.000Z"),
        timezone: "UTC",
      });

      expect(result).toEqual({
        calendarEventId: null,
        meetLink: null,
        hostCalendarEmail: null,
      });
      expect(mockWhereSpy).not.toHaveBeenCalledWith("isAdmin", "==", true);
      expect(mockEventsInsert).not.toHaveBeenCalled();
    });

    it("prefers WEBINAR_HOST_CALENDAR_EMAIL over ADMIN_EMAIL when configured", async () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("FIRESTORE_EMULATOR_HOST", "");
      vi.stubEnv("ADMIN_EMAIL", "ahsan.ubitian@gmail.com");
      vi.stubEnv("WEBINAR_HOST_CALENDAR_EMAIL", "ahsan@codewithahsan.dev");

      mockProfiles.push({
        id: "workspace-doc",
        uid: "workspace-uid",
        email: "ahsan@codewithahsan.dev",
        isAdmin: true,
        googleCalendarConnected: true,
        googleCalendarRefreshToken: encryptTestToken("workspace-token"),
      });

      mockEventsInsert.mockResolvedValueOnce({
        data: {
          id: "gcal-ws-1",
          hangoutLink: "https://meet.google.com/wrk-spac-e12",
        },
      });

      const result = await createWebinarCalendarEvent({
        eventId: "evt-ws-1",
        title: "Workspace Webinar",
        description: "Uses dedicated Workspace calendar",
        startAt: new Date("2026-12-20T14:00:00.000Z"),
        endAt: new Date("2026-12-20T15:00:00.000Z"),
        timezone: "UTC",
      });

      expect(result).toEqual({
        calendarEventId: "gcal-ws-1",
        meetLink: "https://meet.google.com/wrk-spac-e12",
        hostCalendarEmail: "ahsan@codewithahsan.dev",
      });
      expect(mockSetCredentials).toHaveBeenCalledWith({
        refresh_token: "workspace-token",
      });
    });
  });

  describe("createConsultingCalendarEvent (reusing getAdminCalendarClient)", () => {
    it("creates consulting event via canonical host lookup", async () => {
      mockProfiles.push({
        id: "admin-doc-1",
        uid: "admin-uid-1",
        email: "admin@codewithahsan.dev",
        isAdmin: true,
        googleCalendarRefreshToken: encryptTestToken("admin-token"),
      });

      mockEventsInsert.mockResolvedValueOnce({
        data: {
          id: "gcal-consult-1",
          hangoutLink: "https://meet.google.com/con-sult-123",
        },
      });

      const result = await createConsultingCalendarEvent(
        {
          id: "book_1",
          packageName: "Architecture Review",
          startTime: new Date("2026-12-23T14:00:00.000Z"),
          endTime: new Date("2026-12-23T15:00:00.000Z"),
          timezone: "UTC",
          clientName: "Jane Doe",
          clientEmail: "jane@example.com",
        },
        "admin@codewithahsan.dev"
      );

      expect(result).toEqual({
        eventId: "gcal-consult-1",
        meetLink: "https://meet.google.com/con-sult-123",
      });
    });
  });
});
