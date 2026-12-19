import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import WebinarRegistrationCard from "@/components/events/WebinarRegistrationCard";

describe("WebinarRegistrationCard", () => {
  it("renders 'Register' button text instead of 'Register for Webinar'", () => {
    const html = renderToStaticMarkup(
      createElement(WebinarRegistrationCard, {
        slug: "tech-talk-test",
        eventTitle: "Building Tech Talks",
        spotsRemaining: 25,
      })
    );

    expect(html).toContain("Reserve your spot");
    expect(html).toContain("Register");
    expect(html).not.toContain("Register for Webinar");
  });

  it("supports custom button text override if provided", () => {
    const html = renderToStaticMarkup(
      createElement(WebinarRegistrationCard, {
        slug: "workshop-test",
        eventTitle: "Hands-on Workshop",
        spotsRemaining: 10,
        buttonText: "Submit",
      })
    );

    expect(html).toContain("Submit");
    expect(html).not.toContain("Register for Webinar");
  });
});
