import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockUpsertGhostMember = vi.fn();

vi.mock("@/lib/ghost/admin", () => ({
  upsertGhostMember: (...args: unknown[]) => mockUpsertGhostMember(...args),
}));

import { POST, dynamic, maxDuration } from "@/app/api/webhooks/polar/route";

const TEST_SECRET_RAW = Buffer.from("polar-test-webhook-secret-32-bytes", "utf8");
const TEST_WEBHOOK_SECRET = `whsec_${TEST_SECRET_RAW.toString("base64")}`;

function signPolarWebhook(
  body: string,
  secret: string = TEST_WEBHOOK_SECRET,
  webhookId = "msg_test_001",
  timestampSeconds = Math.floor(Date.now() / 1000)
): Record<string, string> {
  const keyBase64 = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  const key = Buffer.from(keyBase64, "base64");
  const signedContent = `${webhookId}.${timestampSeconds}.${body}`;
  const signature = createHmac("sha256", key).update(signedContent).digest("base64");

  return {
    "webhook-id": webhookId,
    "webhook-timestamp": String(timestampSeconds),
    "webhook-signature": `v1,${signature}`,
  };
}

function makeWebhookRequest(payload: unknown, headers?: Record<string, string>): NextRequest {
  const rawBody = typeof payload === "string" ? payload : JSON.stringify(payload);
  const resolvedHeaders = headers ?? signPolarWebhook(rawBody);
  return new NextRequest("http://localhost:3000/api/webhooks/polar", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...resolvedHeaders,
    },
    body: rawBody,
  });
}

function makeOrderPaidEvent(
  overrides: {
    metadata?: Record<string, unknown>;
    email?: string | null;
    name?: string | null;
  } = {}
) {
  return {
    type: "order.paid",
    timestamp: "2027-01-01T12:00:00.000Z",
    api_version: "2026-10",
    data: {
      id: "ord_123",
      paid: true,
      metadata: overrides.metadata ?? {
        kit_slug: "ai-native-dev-2027",
        pricing_tier: "standard",
        country: "US",
        marketing_opt_in: "true",
      },
      customer: {
        id: "cust_123",
        email: overrides.email === undefined ? "buyer@example.com" : overrides.email,
        name: overrides.name === undefined ? "Ada Lovelace" : overrides.name,
      },
    },
  };
}

describe("POST /api/webhooks/polar", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = {
      ...originalEnv,
      POLAR_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
    };
    mockUpsertGhostMember.mockResolvedValue({ ok: true, action: "created" });
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("exports dynamic force-dynamic and maxDuration 30", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(maxDuration).toBe(30);
  });

  it("returns 403 when webhook signature is invalid or missing", async () => {
    const event = makeOrderPaidEvent();
    const rawBody = JSON.stringify(event);

    const invalidSigReq = makeWebhookRequest(rawBody, {
      "webhook-id": "msg_bad",
      "webhook-timestamp": String(Math.floor(Date.now() / 1000)),
      "webhook-signature": "v1,aW52YWxpZHNpZ25hdHVyZQ==",
    });

    const invalidRes = await POST(invalidSigReq);
    expect(invalidRes.status).toBe(403);

    const missingHeadersReq = makeWebhookRequest(rawBody, {});
    const missingRes = await POST(missingHeadersReq);
    expect(missingRes.status).toBe(403);

    expect(mockUpsertGhostMember).not.toHaveBeenCalled();
  });

  it("returns 500 when POLAR_WEBHOOK_SECRET is missing", async () => {
    delete process.env.POLAR_WEBHOOK_SECRET;
    const req = makeWebhookRequest(makeOrderPaidEvent());
    const res = await POST(req);
    expect(res.status).toBe(500);
    expect(mockUpsertGhostMember).not.toHaveBeenCalled();
  });

  it("syncs opted-in kit buyer to Ghost on valid order.paid and returns 200", async () => {
    const event = makeOrderPaidEvent({
      metadata: {
        kit_slug: "ai-native-dev-2027",
        pricing_tier: "ppp",
        country: "PK",
        marketing_opt_in: "true",
      },
      email: "ahsan.buyer@example.com",
      name: "Bilal Khan",
    });

    const req = makeWebhookRequest(event);
    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ received: true });
    expect(mockUpsertGhostMember).toHaveBeenCalledTimes(1);
    expect(mockUpsertGhostMember).toHaveBeenCalledWith({
      email: "ahsan.buyer@example.com",
      name: "Bilal Khan",
      labels: ["kit-buyer", "ai-native-dev-2027"],
    });
  });

  it("skips Ghost sync when marketing_opt_in is false and returns 200", async () => {
    const event = makeOrderPaidEvent({
      metadata: {
        kit_slug: "ai-native-dev-2027",
        pricing_tier: "standard",
        country: "SE",
        marketing_opt_in: "false",
      },
    });

    const req = makeWebhookRequest(event);
    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ received: true });
    expect(mockUpsertGhostMember).not.toHaveBeenCalled();
  });

  it("still returns 200 when Ghost upsert fails or throws (non-blocking)", async () => {
    mockUpsertGhostMember.mockResolvedValueOnce({
      ok: false,
      action: "error",
      error: "Ghost 502",
    });

    const res1 = await POST(makeWebhookRequest(makeOrderPaidEvent()));
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({ received: true });

    mockUpsertGhostMember.mockRejectedValueOnce(new Error("Unexpected Ghost crash"));

    const res2 = await POST(makeWebhookRequest(makeOrderPaidEvent()));
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({ received: true });
  });

  it("handles unrelated Polar event types cleanly with 200", async () => {
    const event = {
      type: "checkout.created",
      timestamp: "2027-01-01T12:00:00.000Z",
      api_version: "2026-10",
      data: {
        id: "chk_123",
      },
    };

    const req = makeWebhookRequest(event);
    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ received: true });
    expect(mockUpsertGhostMember).not.toHaveBeenCalled();
  });
});
