import { describe, it, expect } from "vitest";
import { generateEventIcs, buildGoogleCalendarUrl } from "../ics";

function unfoldIcs(ics: string): string {
  return ics.replace(/\r\n[ \t]/g, "");
}

describe("generateEventIcs", () => {
  const baseParams = {
    uid: "evt_123@codewithahsan.dev",
    title: "Building AI Agents",
    description: "Hands-on workshop covering tool use and orchestration.",
    startAt: new Date("2026-12-15T14:00:00.000Z"),
    endAt: new Date("2026-12-15T15:30:00.000Z"),
    locationUrl: "https://codewithahsan.dev/events/ai-agents/join?t=tok_abc123",
  };

  it("outputs valid CRLF-delimited VCALENDAR and VEVENT with UTC dates", () => {
    const ics = generateEventIcs(baseParams);

    // Must use CRLF exclusively (no bare LF)
    expect(ics.includes("\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "").includes("\n")).toBe(false);
    expect(ics.endsWith("\r\n")).toBe(true);

    const unfolded = unfoldIcs(ics);
    expect(unfolded).toContain("BEGIN:VCALENDAR\r\n");
    expect(unfolded).toContain("VERSION:2.0\r\n");
    expect(unfolded).toContain("METHOD:REQUEST\r\n");
    expect(unfolded).toContain("BEGIN:VEVENT\r\n");
    expect(unfolded).toContain("UID:evt_123@codewithahsan.dev\r\n");
    expect(unfolded).toContain("DTSTART:20261215T140000Z\r\n");
    expect(unfolded).toContain("DTEND:20261215T153000Z\r\n");
    expect(unfolded).toMatch(/DTSTAMP:\d{8}T\d{6}Z\r\n/);
    expect(unfolded).toContain("SUMMARY:Building AI Agents\r\n");
    expect(unfolded).toContain("END:VEVENT\r\n");
    expect(unfolded).toContain("END:VCALENDAR\r\n");
  });

  it("places locationUrl in both LOCATION and URL", () => {
    const ics = generateEventIcs(baseParams);
    const unfolded = unfoldIcs(ics);

    expect(unfolded).toContain(`LOCATION:${baseParams.locationUrl}\r\n`);
    expect(unfolded).toContain(`URL:${baseParams.locationUrl}\r\n`);
  });

  it("escapes backslashes, commas, semicolons, and newlines per RFC 5545", () => {
    const ics = generateEventIcs({
      ...baseParams,
      title: "AI, ML; Agents \\ Deep Dive",
      description: "Line 1; with comma, and \\ backslash\nLine 2\r\nLine 3",
    });

    const unfolded = unfoldIcs(ics);
    expect(unfolded).toContain("SUMMARY:AI\\, ML\\; Agents \\\\ Deep Dive\r\n");
    expect(unfolded).toContain(
      "DESCRIPTION:Line 1\\; with comma\\, and \\\\ backslash\\nLine 2\\nLine 3\r\n"
    );
  });

  it("folds lines longer than 75 octets using CRLF + single space, respecting UTF-8 boundaries", () => {
    const longDescription =
      "Join us for an in-depth session on building production AI agents 🚀 with TypeScript, Next.js, and Gemini APIs — bring your questions!";
    const ics = generateEventIcs({
      ...baseParams,
      description: longDescription,
    });

    const rawLines = ics.split("\r\n").filter((l) => l.length > 0);
    for (const line of rawLines) {
      expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    }

    // Verify at least one continuation line exists and unfolds cleanly back to original text
    expect(ics).toMatch(/\r\n /);
    const unfolded = unfoldIcs(ics);
    expect(unfolded).not.toContain("\uFFFD");
    expect(unfolded).toContain(
      "DESCRIPTION:Join us for an in-depth session on building production AI agents 🚀 with TypeScript\\, Next.js\\, and Gemini APIs — bring your questions!\r\n"
    );
  });

  it("supports organizerEmail and method=CANCEL", () => {
    const ics = generateEventIcs({
      ...baseParams,
      organizerEmail: "ahsan@codewithahsan.dev",
      method: "CANCEL",
    });

    const unfolded = unfoldIcs(ics);
    expect(unfolded).toContain("METHOD:CANCEL\r\n");
    expect(unfolded).toContain("ORGANIZER:mailto:ahsan@codewithahsan.dev\r\n");
    expect(unfolded).toContain("STATUS:CANCELLED\r\n");
  });

  it("throws a RangeError if startAt or endAt is an invalid Date", () => {
    expect(() =>
      generateEventIcs({
        ...baseParams,
        startAt: new Date("not-a-date"),
      })
    ).toThrow(RangeError);
  });
});

describe("buildGoogleCalendarUrl", () => {
  it("returns a properly encoded Google Calendar template URL with UTC dates", () => {
    const urlStr = buildGoogleCalendarUrl({
      title: "AI & Agents: Q&A",
      description: "Bring questions & ideas!",
      startAt: new Date("2026-12-15T14:00:00.000Z"),
      endAt: new Date("2026-12-15T15:00:00.000Z"),
      locationUrl: "https://codewithahsan.dev/events/ai-agents/join?t=tok_123",
    });

    expect(urlStr.startsWith("https://calendar.google.com/calendar/render?action=TEMPLATE")).toBe(
      true
    );

    const parsed = new URL(urlStr);
    expect(parsed.searchParams.get("action")).toBe("TEMPLATE");
    expect(parsed.searchParams.get("dates")).toBe("20261215T140000Z/20261215T150000Z");
    expect(parsed.searchParams.get("text")).toBe("AI & Agents: Q&A");
    expect(parsed.searchParams.get("details")).toBe("Bring questions & ideas!");
    expect(parsed.searchParams.get("location")).toBe(
      "https://codewithahsan.dev/events/ai-agents/join?t=tok_123"
    );
  });
});
