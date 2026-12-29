import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockDocGet, mockRenderCertificatePng } = vi.hoisted(() => ({
  mockDocGet: vi.fn(),
  mockRenderCertificatePng: vi.fn(),
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  db: {
    collection: () => ({
      doc: () => ({
        get: mockDocGet,
      }),
    }),
  },
}));

vi.mock("@/lib/certificates/render", () => ({
  renderCertificatePng: mockRenderCertificatePng,
}));

import { GET, maxDuration, runtime } from "../route";

describe("GET /api/certificates/[id]/image", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRenderCertificatePng.mockResolvedValue(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  });

  it("exports nodejs runtime and maxDuration = 60 to avoid Vercel 10s timeouts", () => {
    expect(runtime).toBe("nodejs");
    expect(maxDuration).toBe(60);
  });

  it("returns 404 for malformed certificate ids without querying Firestore", async () => {
    const req = new NextRequest("https://www.codewithahsan.dev/api/certificates/not-valid/image");
    const res = await GET(req, { params: Promise.resolve({ id: "not-valid" }) });

    expect(res.status).toBe(404);
    expect(mockDocGet).not.toHaveBeenCalled();
  });

  it("returns 404 when the certificate document does not exist", async () => {
    mockDocGet.mockResolvedValue({ exists: false });

    const req = new NextRequest(
      "https://www.codewithahsan.dev/api/certificates/CWA-ABCDEF123456/image"
    );
    const res = await GET(req, { params: Promise.resolve({ id: "CWA-ABCDEF123456" }) });

    expect(res.status).toBe(404);
    expect(mockRenderCertificatePng).not.toHaveBeenCalled();
  });

  it("renders a cached PNG and sets Content-Disposition when download=1", async () => {
    mockDocGet.mockResolvedValue({
      exists: true,
      data: () => ({
        id: "CWA-ABCDEF123456",
        eventId: "evt1",
        eventSlug: "ai-eng",
        eventTitle: "AI Engineering",
        eventDateLabel: "December 20, 2026",
        role: "participant",
        name: "Maham Tahir",
        email: "maham@example.com",
        issuedAt: "2026-12-20T00:00:00.000Z",
        issuedBy: "admin1",
        emailedAt: null,
      }),
    });

    const req = new NextRequest(
      "https://www.codewithahsan.dev/api/certificates/CWA-ABCDEF123456/image?download=1"
    );
    const res = await GET(req, { params: Promise.resolve({ id: "CWA-ABCDEF123456" }) });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400"
    );
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="Maham_Tahir_certificate.png"'
    );
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(bytes)).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
});
