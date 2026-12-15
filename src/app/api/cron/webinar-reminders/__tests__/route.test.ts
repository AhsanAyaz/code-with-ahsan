import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockRunScheduledEventReminders } = vi.hoisted(() => ({
  mockRunScheduledEventReminders: vi.fn(),
}));

vi.mock("@/lib/events/reminders", () => ({
  runScheduledEventReminders: mockRunScheduledEventReminders,
}));

import { dynamic, GET, maxDuration, POST } from "../route";

describe("/api/cron/webinar-reminders", () => {
  const originalCronSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = "super-secret-cron-token-123";
    mockRunScheduledEventReminders.mockResolvedValue({
      h24Events: 1,
      h1Events: 0,
      postEventEvents: 0,
      autoCompletedEvents: 0,
      totalSent: 12,
      totalFailed: 0,
    });
  });

  afterEach(() => {
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
    vi.restoreAllMocks();
  });

  it("exports dynamic = 'force-dynamic' and maxDuration = 300", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(maxDuration).toBe(300);
  });

  it("returns 503 when CRON_SECRET is not configured", async () => {
    delete process.env.CRON_SECRET;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const req = new NextRequest("https://www.codewithahsan.dev/api/cron/webinar-reminders", {
      method: "POST",
      headers: { authorization: "Bearer anything" },
    });
    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toEqual({ ok: false, error: "CRON_SECRET is not configured" });
    expect(mockRunScheduledEventReminders).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
  });

  it("returns 401 when Authorization header is missing, malformed, or wrong", async () => {
    const cases = [
      undefined,
      "Basic abc",
      "Bearer ",
      "Bearer wrong-secret",
      "Bearer super-secret-cron-token-124",
    ];

    for (const header of cases) {
      const req = new NextRequest("https://www.codewithahsan.dev/api/cron/webinar-reminders", {
        method: "POST",
        headers: header ? { authorization: header } : undefined,
      });
      const res = await POST(req);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ ok: false, error: "Unauthorized" });
    }

    expect(mockRunScheduledEventReminders).not.toHaveBeenCalled();
  });

  it("executes runScheduledEventReminders and returns 200 summary on POST", async () => {
    const req = new NextRequest("https://www.codewithahsan.dev/api/cron/webinar-reminders", {
      method: "POST",
      headers: { authorization: "Bearer super-secret-cron-token-123" },
    });

    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockRunScheduledEventReminders).toHaveBeenCalledTimes(1);
    expect(body).toMatchObject({
      ok: true,
      h24Events: 1,
      h1Events: 0,
      postEventEvents: 0,
      autoCompletedEvents: 0,
      totalSent: 12,
      totalFailed: 0,
    });
    expect(typeof body.timestamp).toBe("string");
  });

  it("supports GET requests with valid Bearer token (Vercel Cron compatible)", async () => {
    const req = new NextRequest("https://www.codewithahsan.dev/api/cron/webinar-reminders", {
      method: "GET",
      headers: { authorization: "Bearer super-secret-cron-token-123" },
    });

    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockRunScheduledEventReminders).toHaveBeenCalledTimes(1);
    expect(body.ok).toBe(true);
    expect(body.totalSent).toBe(12);
  });

  it("returns 500 when runScheduledEventReminders throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockRunScheduledEventReminders.mockRejectedValueOnce(new Error("Firestore unavailable"));

    const req = new NextRequest("https://www.codewithahsan.dev/api/cron/webinar-reminders", {
      method: "POST",
      headers: { authorization: "Bearer super-secret-cron-token-123" },
    });

    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body).toEqual({ ok: false, error: "Failed to run webinar reminders" });
    expect(errorSpy).toHaveBeenCalled();
  });
});
