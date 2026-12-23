import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import HomeFAQ, {
  formatCommunityMemberCount,
  getNextOpenAccordionIndex,
} from "@/components/HomeFAQ";

describe("HomeFAQ", () => {
  describe("formatCommunityMemberCount", () => {
    it("formats count floored to nearest 100", () => {
      expect(formatCommunityMemberCount(5280)).toBe("5,200+");
      expect(formatCommunityMemberCount(5400)).toBe("5,400+");
    });

    it("handles fallback if invalid count provided", () => {
      const result = formatCommunityMemberCount(null);
      expect(result).toMatch(/\d+\+/);
    });
  });

  describe("getNextOpenAccordionIndex", () => {
    it("opens a closed item, collapses on second click, and switches when clicking another item", () => {
      expect(getNextOpenAccordionIndex(null, 0)).toBe(0);
      expect(getNextOpenAccordionIndex(0, 0)).toBeNull();
      expect(getNextOpenAccordionIndex(0, 2)).toBe(2);
    });
  });

  describe("Accordion markup", () => {
    it("renders full-width accessible button triggers and matching hidden panels instead of radio inputs", () => {
      const html = renderToStaticMarkup(<HomeFAQ />);

      expect(html).not.toContain('type="radio"');

      const buttons = html.match(/<button\b[^>]*>/g) ?? [];
      expect(buttons.length).toBe(5);

      buttons.forEach((buttonTag, index) => {
        expect(buttonTag).toContain('type="button"');
        expect(buttonTag).toContain(`id="faq-question-${index}"`);
        expect(buttonTag).toContain('aria-expanded="false"');
        expect(buttonTag).toContain(`aria-controls="faq-answer-${index}"`);
        expect(buttonTag).toContain("w-full");
        expect(buttonTag).toContain("cursor-pointer");
      });

      for (let index = 0; index < buttons.length; index++) {
        expect(html).toContain(
          `id="faq-answer-${index}" role="region" aria-labelledby="faq-question-${index}" hidden=""`
        );
      }
    });
  });
});
