import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import { getKitBySlug, resolveKitPricing } from "@/lib/kits/catalog";
import { isInAppWebView, sanitizeCheckoutId } from "@/lib/kits/webview";
import KitLandingView from "@/components/kits/KitLandingView";
import KitSuccessView from "@/components/kits/KitSuccessView";

describe("kit storefront helpers and SSR rendering", () => {
  describe("isInAppWebView", () => {
    it("detects Instagram and Facebook iOS/Android in-app WebViews", () => {
      expect(
        isInAppWebView(
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 336.0.0.21.99"
        )
      ).toBe(true);
      expect(
        isInAppWebView(
          "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 [FBAN/EMA;FBLC/en_US;FBAV/410.0.0.8.110;]"
        )
      ).toBe(true);
      expect(isInAppWebView("Mozilla/5.0 FBAV/450.0.0")).toBe(true);
    });

    it("returns false for normal desktop/mobile browsers and empty values", () => {
      expect(
        isInAppWebView(
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1"
        )
      ).toBe(false);
      expect(isInAppWebView("")).toBe(false);
      expect(isInAppWebView(null)).toBe(false);
      expect(isInAppWebView(undefined)).toBe(false);
    });
  });

  describe("sanitizeCheckoutId", () => {
    it("accepts safe checkout IDs and rejects unsafe strings", () => {
      expect(sanitizeCheckoutId("chk_123e4567-e89b-12d3")).toBe("chk_123e4567-e89b-12d3");
      expect(sanitizeCheckoutId("<script>alert(1)</script>")).toBeUndefined();
      expect(sanitizeCheckoutId(["a", "b"])).toBeUndefined();
      expect(sanitizeCheckoutId(undefined)).toBeUndefined();
    });
  });

  describe("KitLandingView", () => {
    it("renders unchecked GDPR opt-in, credibility bar, 4 spreads, PPP badge, and zero em dashes", () => {
      const kit = getKitBySlug("ai-native-dev-2027");
      expect(kit).not.toBeNull();
      const pricing = resolveKitPricing(kit!, "PK");

      const html = renderToStaticMarkup(
        <KitLandingView kit={kit!} pricing={pricing} utm={{ utmSource: "ig" }} />
      );

      expect(html).toContain("Muhammad Ahsan Ayaz");
      expect(html).toContain("Google Developer Expert &amp; Software Architect");
      expect(html).toContain("PPP pricing applied (PK)");
      expect(html).toContain("$4");
      expect(html).toContain("Email me free 2027 kit updates and new engineering guides");
      expect(html).not.toContain('checked=""');
      expect(html).toContain("What this is NOT");
      expect(html).toContain("14-day refund guarantee");
      expect(html).toContain("preview-01-roadmap.png");
      expect(html).toContain("preview-04-resume-workflows.png");
      expect(html).not.toContain("bg-clip-text");
      expect(html).not.toContain("—");
      expect(html).not.toContain("&mdash;");
    });
  });

  describe("KitSuccessView", () => {
    it("shows the Safari/Chrome tip only for in-app browsers and preserves rel safety", () => {
      const kit = getKitBySlug("ai-native-dev-2027")!;

      const normalHtml = renderToStaticMarkup(
        <KitSuccessView kit={kit} isInAppBrowser={false} checkoutId="chk_abc123" />
      );
      expect(normalHtml).not.toContain("Open in Safari");
      expect(normalHtml).toContain("ahsan.ubitian@gmail.com");
      expect(normalHtml).toContain("Polar email receipt");
      expect(normalHtml).toContain("Polar Customer Portal");
      expect(normalHtml).toContain('rel="noreferrer noopener"');
      expect(normalHtml).toContain("chk_abc123");

      const igHtml = renderToStaticMarkup(<KitSuccessView kit={kit} isInAppBrowser={true} />);
      expect(igHtml).toContain("Open in Safari");
      expect(igHtml).toContain("Open in Chrome");
      expect(igHtml).not.toContain("—");
    });
  });
});
