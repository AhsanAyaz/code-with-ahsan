import { describe, it, expect } from "vitest";
import {
  PPP_COUNTRIES,
  getKitBySlug,
  resolveDisplayPricing,
  resolveKitPricing,
  sanitizeUtm,
} from "@/lib/kits/catalog";

describe("PPP_COUNTRIES", () => {
  it("contains the exact closed set of 18 ISO-2 country codes", () => {
    const expected = [
      "PK",
      "IN",
      "BD",
      "LK",
      "NP",
      "NG",
      "EG",
      "KE",
      "GH",
      "PH",
      "ID",
      "VN",
      "BR",
      "CO",
      "MX",
      "AR",
      "TR",
      "MA",
    ];
    expect(PPP_COUNTRIES.size).toBe(18);
    for (const code of expected) {
      expect(PPP_COUNTRIES.has(code)).toBe(true);
    }
    expect(PPP_COUNTRIES.has("US")).toBe(false);
    expect(PPP_COUNTRIES.has("SE")).toBe(false);
  });
});

describe("getKitBySlug", () => {
  it("returns ai-native-dev-2027 kit with expected pricing, modules, previews, and policy copy", () => {
    const kit = getKitBySlug("ai-native-dev-2027");
    expect(kit).not.toBeNull();
    expect(kit?.slug).toBe("ai-native-dev-2027");
    expect(kit?.basePriceCents).toBe(900);
    expect(kit?.pppPriceCents).toBe(400);
    expect(kit?.polarProductIdEnv).toBe("POLAR_KIT_AI_NATIVE_2027_PRODUCT_ID");
    expect(kit?.polarPppDiscountIdEnv).toBe("POLAR_KIT_AI_NATIVE_2027_PPP_DISCOUNT_ID");
    expect(kit?.ghostLabels).toEqual(["kit-buyer", "ai-native-dev-2027"]);
    expect(kit?.previewImages.map((p) => p.src)).toEqual([
      "/kits/ai-native-dev-2027/preview-01-roadmap.png",
      "/kits/ai-native-dev-2027/preview-02-architecture.png",
      "/kits/ai-native-dev-2027/preview-03-interviews.png",
      "/kits/ai-native-dev-2027/preview-04-resume-workflows.png",
    ]);
    expect(kit?.modules).toHaveLength(4);
    expect(kit?.notIncluded.length).toBeGreaterThanOrEqual(3);
    expect(kit?.faqs.length).toBeGreaterThanOrEqual(4);

    const serialized = JSON.stringify(kit);
    expect(serialized).not.toContain("\u2014");
    expect(serialized).not.toContain(["&", "mdash;"].join(""));
  });

  it("returns null for unknown slugs and prototype property names", () => {
    expect(getKitBySlug("unknown-kit")).toBeNull();
    expect(getKitBySlug("")).toBeNull();
    expect(getKitBySlug("toString")).toBeNull();
    expect(getKitBySlug("constructor")).toBeNull();
  });
});

describe("resolveKitPricing", () => {
  it("normalizes lowercase PPP country codes and applies PPP tier", () => {
    const kit = getKitBySlug("ai-native-dev-2027");
    expect(kit).not.toBeNull();

    const result = resolveKitPricing(kit!, "pk");
    expect(result).toEqual({
      country: "PK",
      pricingTier: "ppp",
      priceCents: 400,
      formattedPrice: "$4",
      isPpp: true,
    });
  });

  it("applies PPP tier for uppercase PPP country codes such as IN", () => {
    const kit = getKitBySlug("ai-native-dev-2027")!;
    const result = resolveKitPricing(kit, "IN");
    expect(result).toEqual({
      country: "IN",
      pricingTier: "ppp",
      priceCents: 400,
      formattedPrice: "$4",
      isPpp: true,
    });
  });

  it("applies standard tier for non-PPP countries such as SE", () => {
    const kit = getKitBySlug("ai-native-dev-2027")!;
    const result = resolveKitPricing(kit, "SE");
    expect(result).toEqual({
      country: "SE",
      pricingTier: "standard",
      priceCents: 900,
      formattedPrice: "$9",
      isPpp: false,
    });
  });

  it("defaults safely to US and standard tier when country is missing or malformed", () => {
    const kit = getKitBySlug("ai-native-dev-2027")!;
    const expectedStandardUs = {
      country: "US",
      pricingTier: "standard",
      priceCents: 900,
      formattedPrice: "$9",
      isPpp: false,
    };

    expect(resolveKitPricing(kit, undefined)).toEqual(expectedStandardUs);
    expect(resolveKitPricing(kit, null)).toEqual(expectedStandardUs);
    expect(resolveKitPricing(kit, "")).toEqual(expectedStandardUs);
    expect(resolveKitPricing(kit, "   ")).toEqual(expectedStandardUs);
    expect(resolveKitPricing(kit, "INVALID")).toEqual(expectedStandardUs);
  });
});

describe("resolveDisplayPricing", () => {
  it("shows PPP pricing when PPP discount env is configured", () => {
    const kit = getKitBySlug("ai-native-dev-2027")!;
    expect(resolveDisplayPricing(kit, "PK", true)).toEqual({
      country: "PK",
      pricingTier: "ppp",
      priceCents: 400,
      formattedPrice: "$4",
      isPpp: true,
    });
  });

  it("falls back to US standard $9 pricing when PPP discount env is unset", () => {
    const kit = getKitBySlug("ai-native-dev-2027")!;
    const expectedStandardUs = {
      country: "US",
      pricingTier: "standard",
      priceCents: 900,
      formattedPrice: "$9",
      isPpp: false,
    };

    expect(resolveDisplayPricing(kit, "PK", false)).toEqual(expectedStandardUs);
    expect(resolveDisplayPricing(kit, "IN", false)).toEqual(expectedStandardUs);
    expect(resolveDisplayPricing(kit, "SE", false)).toEqual(expectedStandardUs);
    expect(resolveDisplayPricing(kit, null, false)).toEqual(expectedStandardUs);
  });
});

describe("sanitizeUtm", () => {
  it("preserves valid trimmed UTM strings", () => {
    expect(sanitizeUtm("ig_dm")).toBe("ig_dm");
    expect(sanitizeUtm("aikit_launch")).toBe("aikit_launch");
    expect(sanitizeUtm("  yt-short.01  ")).toBe("yt-short.01");
    expect(sanitizeUtm("a".repeat(100))).toBe("a".repeat(100));
  });

  it("returns undefined for empty, oversized, non-string, or unsafe UTM values", () => {
    expect(sanitizeUtm("")).toBeUndefined();
    expect(sanitizeUtm("   ")).toBeUndefined();
    expect(sanitizeUtm("a".repeat(101))).toBeUndefined();
    expect(sanitizeUtm("<script>alert(1)</script>")).toBeUndefined();
    expect(sanitizeUtm("foo bar")).toBeUndefined();
    expect(sanitizeUtm(null)).toBeUndefined();
    expect(sanitizeUtm(undefined)).toBeUndefined();
    expect(sanitizeUtm(123)).toBeUndefined();
  });
});
