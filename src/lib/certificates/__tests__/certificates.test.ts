import { describe, expect, it } from "vitest";
import {
  CERTIFICATE_ID_REGEX,
  buildCertificateEmail,
  certificateId,
  type CertificateDoc,
} from "..";
import { renderCertificatePng } from "../render";

describe("certificateId", () => {
  it("is stable per event/role/person and ignores case and whitespace", () => {
    const a = certificateId("evt1", "participant", "Jane@Example.com");
    expect(a).toMatch(CERTIFICATE_ID_REGEX);
    expect(certificateId("evt1", "participant", " jane@example.com ")).toBe(a);
    expect(certificateId("evt1", "speaker", "jane@example.com")).not.toBe(a);
    expect(certificateId("evt2", "participant", "jane@example.com")).not.toBe(a);
  });
});

describe("buildCertificateEmail", () => {
  it("escapes the recipient name and links the public page", () => {
    const cert: CertificateDoc = {
      id: "CWA-ABCDEF123456",
      eventId: "e",
      eventSlug: "s",
      eventTitle: "Meetup",
      eventDateLabel: "December 13, 2026",
      role: "participant",
      name: "<b>x</b>",
      email: "x@y.z",
      issuedAt: "",
      issuedBy: "",
      emailedAt: null,
    };
    const { html, subject } = buildCertificateEmail(cert);
    expect(html).not.toContain("<b>x</b>");
    expect(html).toContain("/certificates/CWA-ABCDEF123456");
    expect(subject).toContain("Meetup");
  });
});

describe("renderCertificatePng", () => {
  it("renders a valid PNG buffer using the bundled logo and fonts", async () => {
    const png = await renderCertificatePng({
      id: "CWA-ABCDEF123456",
      role: "participant",
      name: "Maham Tahir",
      eventTitle: "AI Engineering & Skills That Actually Matter",
      eventDateLabel: "December 20, 2026",
      verifyUrl: "https://www.codewithahsan.dev/certificates/CWA-ABCDEF123456",
    });

    expect(png.length).toBeGreaterThan(10_000);
    // PNG magic header: 89 50 4E 47 0D 0A 1A 0A
    expect(Array.from(png.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
  });
});
