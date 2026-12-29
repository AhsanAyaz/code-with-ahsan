import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/firebaseAdmin";
import {
  CERTIFICATES_COLLECTION,
  CERTIFICATE_ID_REGEX,
  certificateUrls,
  type CertificateDoc,
} from "@/lib/certificates";
import { renderCertificatePng } from "@/lib/certificates/render";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Public PNG of an issued certificate. `?download=1` serves it as an attachment. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!CERTIFICATE_ID_REGEX.test(id)) {
    return NextResponse.json({ error: "Certificate not found" }, { status: 404 });
  }
  const snap = await db.collection(CERTIFICATES_COLLECTION).doc(id).get();
  if (!snap.exists) {
    return NextResponse.json({ error: "Certificate not found" }, { status: 404 });
  }
  const cert = snap.data() as CertificateDoc;
  const png = await renderCertificatePng({ ...cert, verifyUrl: certificateUrls(id).page });

  const headers: Record<string, string> = {
    "Content-Type": "image/png",
    // Short cache: an admin may re-issue with a corrected name.
    "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400",
  };
  if (request.nextUrl.searchParams.get("download")) {
    headers["Content-Disposition"] =
      `attachment; filename="${cert.name.replace(/[^\w.-]+/g, "_")}_certificate.png"`;
  }
  return new NextResponse(new Uint8Array(png), { headers });
}
