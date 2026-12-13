import { describe, expect, it } from "vitest";
import {
  CERTIFICATE_ID_REGEX,
  buildCertificateEmail,
  certificateId,
  type CertificateDoc,
} from "..";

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
