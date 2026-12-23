import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import HomeFAQ, { formatCommunityMemberCount } from "@/components/HomeFAQ";

describe("HomeFAQ", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ social: { discord: { count: 5400 } } }),
      })
    );
  });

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

  describe("Accordion interaction", () => {
    it("renders accordion trigger buttons with proper aria attributes", () => {
      render(<HomeFAQ />);
      const buttons = screen.getAllByRole("button", { name: /what|is|how/i });
      expect(buttons.length).toBeGreaterThan(0);

      buttons.forEach((button) => {
        expect(button).toHaveAttribute("aria-expanded", "false");
        expect(button).toHaveAttribute("aria-controls");
        expect(button.className).toContain("w-full");
      });
    });

    it("expands on click and collapses on second click", () => {
      render(<HomeFAQ />);
      const firstButton = screen.getAllByRole("button", { name: /what|is|how/i })[0];
      const panelId = firstButton.getAttribute("aria-controls");
      expect(panelId).toBeTruthy();

      const panel = document.getElementById(panelId!);
      expect(panel).toBeTruthy();
      expect(panel).toHaveAttribute("hidden");
      expect(firstButton).toHaveAttribute("aria-expanded", "false");

      // Click to expand
      fireEvent.click(firstButton);
      expect(firstButton).toHaveAttribute("aria-expanded", "true");
      expect(panel).not.toHaveAttribute("hidden");

      // Click again to collapse
      fireEvent.click(firstButton);
      expect(firstButton).toHaveAttribute("aria-expanded", "false");
      expect(panel).toHaveAttribute("hidden");
    });

    it("switches open accordion when clicking another item", () => {
      render(<HomeFAQ />);
      const buttons = screen.getAllByRole("button", { name: /what|is|how/i });
      const firstButton = buttons[0];
      const secondButton = buttons[1];

      fireEvent.click(firstButton);
      expect(firstButton).toHaveAttribute("aria-expanded", "true");
      expect(secondButton).toHaveAttribute("aria-expanded", "false");

      fireEvent.click(secondButton);
      expect(firstButton).toHaveAttribute("aria-expanded", "false");
      expect(secondButton).toHaveAttribute("aria-expanded", "true");
    });
  });
});
