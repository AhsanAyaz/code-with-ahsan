import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import BioLinksView from "@/components/links/BioLinksView";
import { getKitBySlug, resolveKitPricing } from "@/lib/kits/catalog";
import { isKitPath, isLinksPath, suppressesSiteOverlays } from "@/lib/routes/chrome";

describe("route chrome helpers", () => {
  it("matches exact /kits and /links segments without matching unrelated prefixes", () => {
    expect(isKitPath("/kits")).toBe(true);
    expect(isKitPath("/kits/ai-native-dev-2027")).toBe(true);
    expect(isKitPath("/kitshop")).toBe(false);

    expect(isLinksPath("/links")).toBe(true);
    expect(isLinksPath("/links/extra")).toBe(true);
    expect(isLinksPath("/linkstack")).toBe(false);

    expect(suppressesSiteOverlays("/kits/ai-native-dev-2027")).toBe(true);
    expect(suppressesSiteOverlays("/links")).toBe(true);
    expect(suppressesSiteOverlays("/consulting")).toBe(false);
    expect(suppressesSiteOverlays(null)).toBe(false);
  });
});

describe("BioLinksView", () => {
  const kit = getKitBySlug("ai-native-dev-2027")!;

  it("renders standard $9 pricing, featured kit UTM link, core offerings, and zero em dashes", () => {
    const pricing = resolveKitPricing(kit, "SE");
    const html = renderToStaticMarkup(
      <BioLinksView
        kitHref="/kits/ai-native-dev-2027?utm_source=bio_link&utm_medium=bio&utm_campaign=links_hub"
        kitPricing={pricing}
      />
    );

    expect(html).toContain("Muhammad Ahsan Ayaz");
    expect(html).toContain("The 2027 AI-Native Developer Kit");
    expect(html).toContain("$9");
    expect(html).not.toContain("PPP (");
    expect(html).toContain("utm_source=bio_link");
    expect(html).toContain("/books/mastering-angular-signals");
    expect(html).toContain("/consulting");
    expect(html).toContain("https://blog.codewithahsan.dev");
    expect(html).toContain("ahsan.ubitian@gmail.com");
    expect(html).not.toContain("\u2014");
    expect(html).not.toContain("&mdash;");
  });

  it("renders regional $4 PPP pricing when resolved for Pakistan", () => {
    const pricing = resolveKitPricing(kit, "PK");
    const html = renderToStaticMarkup(
      <BioLinksView kitHref="/kits/ai-native-dev-2027?utm_source=bio_link" kitPricing={pricing} />
    );

    expect(html).toContain("$4");
    expect(html).toContain("PPP (PK)");
    expect(html).toContain("line-through");
  });
});
