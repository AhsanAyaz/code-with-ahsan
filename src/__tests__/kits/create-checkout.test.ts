import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const createCheckoutMock = vi.fn();
const getPolarClientMock = vi.fn();

vi.mock("@/lib/kits/polar", () => ({
  getPolarClient: (...args: unknown[]) => getPolarClientMock(...args),
}));

import { POST } from "@/app/api/kits/create-checkout/route";

function makeRequest(
  body: string | Record<string, unknown>,
  headers: Record<string, string> = {}
): NextRequest {
  const serialized = typeof body === "string" ? body : JSON.stringify(body);
  return new NextRequest("http://localhost:3000/api/kits/create-checkout", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body: serialized,
  });
}

describe("POST /api/kits/create-checkout", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = {
      ...originalEnv,
      NEXT_PUBLIC_SITE_URL: "https://codewithahsan.dev",
      POLAR_ACCESS_TOKEN: "polar_oat_test",
      POLAR_SERVER: "sandbox",
      POLAR_KIT_AI_NATIVE_2027_PRODUCT_ID: "prod_ai_native_2027",
      POLAR_KIT_AI_NATIVE_2027_PPP_DISCOUNT_ID: "disc_ppp_ai_native_2027",
    };

    createCheckoutMock.mockResolvedValue({
      id: "chk_123",
      url: "https://polar.sh/checkout/chk_123",
    });
    getPolarClientMock.mockReturnValue({
      checkouts: {
        create: createCheckoutMock,
      },
    });
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("applies PPP discount, disables discount codes, and records opt-in metadata for PK", async () => {
    const req = makeRequest(
      {
        slug: "ai-native-dev-2027",
        marketingOptIn: true,
        utmSource: "ig_dm",
        utmMedium: "reel",
        utmCampaign: "aikit_launch",
      },
      {
        "x-vercel-ip-country": "pk",
      }
    );

    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ url: "https://polar.sh/checkout/chk_123" });
    expect(createCheckoutMock).toHaveBeenCalledTimes(1);

    const payload = createCheckoutMock.mock.calls[0][0];
    expect(payload).toEqual({
      products: ["prod_ai_native_2027"],
      discount_id: "disc_ppp_ai_native_2027",
      allow_discount_codes: false,
      success_url:
        "https://codewithahsan.dev/kits/ai-native-dev-2027/success?checkout_id={CHECKOUT_ID}",
      metadata: {
        kit_slug: "ai-native-dev-2027",
        pricing_tier: "ppp",
        country: "PK",
        marketing_opt_in: "true",
        utm_source: "ig_dm",
        utm_medium: "reel",
        utm_campaign: "aikit_launch",
      },
    });
  });

  it("omits discount_id and sets standard tier metadata for SE", async () => {
    const req = makeRequest(
      {
        slug: "ai-native-dev-2027",
        marketingOptIn: false,
      },
      {
        "x-vercel-ip-country": "SE",
      }
    );

    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ url: "https://polar.sh/checkout/chk_123" });

    const payload = createCheckoutMock.mock.calls[0][0];
    expect(payload).not.toHaveProperty("discount_id");
    expect(payload).not.toHaveProperty("allow_discount_codes");
    expect(payload.metadata).toEqual({
      kit_slug: "ai-native-dev-2027",
      pricing_tier: "standard",
      country: "SE",
      marketing_opt_in: "false",
    });
  });

  it("ignores spoofed Origin and Host headers when building success_url", async () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://codewithahsan.dev/";
    const req = makeRequest(
      { slug: "ai-native-dev-2027" },
      {
        origin: "https://evil.com",
        host: "evil.com",
        "x-forwarded-host": "evil.com",
      }
    );

    const res = await POST(req);
    expect(res.status).toBe(200);

    const payload = createCheckoutMock.mock.calls[0][0];
    expect(payload.success_url).toBe(
      "https://codewithahsan.dev/kits/ai-native-dev-2027/success?checkout_id={CHECKOUT_ID}"
    );
  });

  it("strips oversized or malformed UTM values silently and omits undefined keys", async () => {
    const req = makeRequest({
      slug: "ai-native-dev-2027",
      utmSource: "x".repeat(200),
      utmMedium: "<script>alert(1)</script>",
      utmCampaign: "launch-2027",
    });

    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ url: "https://polar.sh/checkout/chk_123" });

    const payload = createCheckoutMock.mock.calls[0][0];
    expect(payload.metadata).not.toHaveProperty("utm_source");
    expect(payload.metadata).not.toHaveProperty("utm_medium");
    expect(payload.metadata.utm_campaign).toBe("launch-2027");
  });

  it("falls back cleanly to standard tier without discount_id if PPP discount env var is missing", async () => {
    delete process.env.POLAR_KIT_AI_NATIVE_2027_PPP_DISCOUNT_ID;

    const req = makeRequest({ slug: "ai-native-dev-2027" }, { "x-vercel-ip-country": "PK" });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const payload = createCheckoutMock.mock.calls[0][0];
    expect(payload).not.toHaveProperty("discount_id");
    expect(payload.metadata.pricing_tier).toBe("standard");
  });

  it("returns 404 for unknown kit slug", async () => {
    const req = makeRequest({ slug: "does-not-exist" });
    const res = await POST(req);
    expect(res.status).toBe(404);
    expect(createCheckoutMock).not.toHaveBeenCalled();
  });

  it("returns 400 for invalid JSON or invalid body", async () => {
    const badJsonRes = await POST(makeRequest("{invalid-json"));
    expect(badJsonRes.status).toBe(400);

    const missingSlugRes = await POST(makeRequest({ marketingOptIn: true }));
    expect(missingSlugRes.status).toBe(400);

    const badOptInRes = await POST(
      makeRequest({ slug: "ai-native-dev-2027", marketingOptIn: "yes" })
    );
    expect(badOptInRes.status).toBe(400);
    expect(createCheckoutMock).not.toHaveBeenCalled();
  });

  it("returns 503 when Polar client or product ID is not configured", async () => {
    getPolarClientMock.mockReturnValueOnce(null);
    const noClientRes = await POST(makeRequest({ slug: "ai-native-dev-2027" }));
    expect(noClientRes.status).toBe(503);

    delete process.env.POLAR_KIT_AI_NATIVE_2027_PRODUCT_ID;
    const noProductRes = await POST(makeRequest({ slug: "ai-native-dev-2027" }));
    expect(noProductRes.status).toBe(503);
    expect(createCheckoutMock).not.toHaveBeenCalled();
  });

  it("returns 502 when Polar SDK throws", async () => {
    createCheckoutMock.mockRejectedValueOnce(new Error("Polar API unavailable"));

    const req = makeRequest({ slug: "ai-native-dev-2027" });
    const res = await POST(req);

    expect(res.status).toBe(502);
  });
});
