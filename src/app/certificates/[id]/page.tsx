import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/firebaseAdmin";
import {
  CERTIFICATES_COLLECTION,
  CERTIFICATE_ID_REGEX,
  certificateUrls,
  type CertificateDoc,
} from "@/lib/certificates";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

async function loadCertificate(id: string): Promise<CertificateDoc | null> {
  if (!CERTIFICATE_ID_REGEX.test(id)) return null;
  const snap = await db.collection(CERTIFICATES_COLLECTION).doc(id).get();
  return snap.exists ? (snap.data() as CertificateDoc) : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const cert = await loadCertificate(id);
  if (!cert) return { title: "Certificate not found" };
  const title = `${cert.name}: ${cert.eventTitle} certificate`;
  const image = certificateUrls(id).image;
  return {
    title,
    description: `Certificate issued by Code with Ahsan to ${cert.name} for ${cert.eventTitle}.`,
    openGraph: { title, images: [{ url: image, width: 2000, height: 1414 }] },
    twitter: { card: "summary_large_image", title, images: [image] },
  };
}

export default async function CertificatePage({ params }: Props) {
  const { id } = await params;
  const cert = await loadCertificate(id);
  if (!cert) notFound();

  const { page, image } = certificateUrls(id);
  const linkedIn = `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(page)}`;
  const roleLabel = cert.role === "speaker" ? "Speaker" : "Participant";

  return (
    <main className="max-w-5xl mx-auto px-4 py-10 space-y-6">
      <div className="space-y-1">
        <p className="text-sm uppercase tracking-widest text-base-content/60">
          Verified certificate · {roleLabel}
        </p>
        <h1 className="text-3xl font-bold">{cert.name}</h1>
        <p className="text-base-content/70">
          <Link href={`/events/${cert.eventSlug}`} className="link">
            {cert.eventTitle}
          </Link>{" "}
          · {cert.eventDateLabel}
        </p>
      </div>

      {/* eslint-disable-next-line @next/next/no-img-element -- dynamic PNG from our own API */}
      <img
        src={image}
        alt={`Certificate for ${cert.name}, ${cert.eventTitle}`}
        width={2000}
        height={1414}
        className="w-full h-auto rounded-lg shadow-xl"
      />

      <div className="flex flex-wrap gap-3">
        <a href={`${image}?download=1`} className="btn btn-primary">
          Download PNG
        </a>
        <a href={linkedIn} target="_blank" rel="noopener noreferrer" className="btn btn-outline">
          Share on LinkedIn
        </a>
      </div>
      <p className="text-sm text-base-content/60">
        Certificate ID <span className="font-mono">{cert.id}</span>, issued by Code with Ahsan.
      </p>
    </main>
  );
}
