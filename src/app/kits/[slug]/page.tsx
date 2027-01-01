import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getKitBySlug, resolveKitPricing, sanitizeUtm } from "@/lib/kits/catalog";
import KitLandingView from "@/components/kits/KitLandingView";

export const dynamic = "force-dynamic";

type KitPageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: KitPageProps): Promise<Metadata> {
  const { slug } = await params;
  const kit = getKitBySlug(slug);

  if (!kit) {
    return {
      title: "Kit Not Found | Code with Ahsan",
      robots: { index: false, follow: false },
    };
  }

  const ogImage = kit.previewImages[0];
  const canonicalPath = `/kits/${kit.slug}`;

  return {
    title: `${kit.title} | Code with Ahsan`,
    description: kit.subtitle,
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      title: kit.title,
      description: kit.subtitle,
      type: "website",
      url: canonicalPath,
      siteName: "Code with Ahsan",
      images: ogImage
        ? [
            {
              url: ogImage.src,
              width: 1242,
              height: 1756,
              alt: ogImage.alt,
            },
          ]
        : [],
    },
    twitter: {
      card: "summary_large_image",
      title: kit.title,
      description: kit.subtitle,
      images: ogImage ? [ogImage.src] : [],
    },
  };
}

export default async function KitPage({ params, searchParams }: KitPageProps) {
  const { slug } = await params;
  const kit = getKitBySlug(slug);

  if (!kit) {
    notFound();
  }

  const resolvedSearchParams = await searchParams;
  const requestHeaders = await headers();

  const headerCountry = requestHeaders.get("x-vercel-ip-country");
  const devCountryOverride =
    process.env.NODE_ENV === "development" && typeof resolvedSearchParams.country === "string"
      ? resolvedSearchParams.country
      : undefined;

  const pricing = resolveKitPricing(kit, devCountryOverride ?? headerCountry);

  const utm = {
    utmSource: sanitizeUtm(resolvedSearchParams.utm_source),
    utmMedium: sanitizeUtm(resolvedSearchParams.utm_medium),
    utmCampaign: sanitizeUtm(resolvedSearchParams.utm_campaign),
  };

  return <KitLandingView kit={kit} pricing={pricing} utm={utm} />;
}
