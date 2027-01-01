import type { Metadata } from "next";
import { headers } from "next/headers";
import BioLinksView from "@/components/links/BioLinksView";
import { getKitBySlug, resolveDisplayPricing } from "@/lib/kits/catalog";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Links | Code with Ahsan (Muhammad Ahsan Ayaz)",
  description:
    "The 2027 AI-Native Developer Kit, Mastering Angular Signals book, 1:1 technical advisory, free engineering guides, and developer community.",
  openGraph: {
    title: "Code with Ahsan | Links & Resources",
    description:
      "Practical software architecture and AI agent engineering for working developers. Real code, zero hype.",
    images: [
      {
        url: "/kits/ai-native-dev-2027/og-card.png",
        width: 1200,
        height: 630,
        alt: "Code with Ahsan | The 2027 AI-Native Developer Kit",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Code with Ahsan | Links & Resources",
    description:
      "Practical software architecture and AI agent engineering for working developers. Real code, zero hype.",
    images: ["/kits/ai-native-dev-2027/og-card.png"],
  },
};

type SearchParamsRecord = Record<string, string | string[] | undefined>;

function readSingleParam(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return undefined;
}

export default async function LinksPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsRecord>;
}) {
  const [resolvedSearchParams, requestHeaders] = await Promise.all([searchParams, headers()]);
  const kit = getKitBySlug("ai-native-dev-2027")!;

  const devCountryOverride =
    process.env.NODE_ENV === "development"
      ? readSingleParam(resolvedSearchParams.country)?.trim() || undefined
      : undefined;

  const headerCountry = requestHeaders.get("x-vercel-ip-country");
  const rawCountry = devCountryOverride ?? headerCountry;
  const hasPppDiscount = Boolean(process.env[kit.polarPppDiscountIdEnv]?.trim());
  const kitPricing = resolveDisplayPricing(
    kit,
    rawCountry,
    hasPppDiscount || Boolean(devCountryOverride)
  );

  const kitParams = new URLSearchParams({
    utm_source: "bio_link",
    utm_medium: "bio",
    utm_campaign: "links_hub",
  });
  if (devCountryOverride) {
    kitParams.set("country", devCountryOverride);
  }

  return (
    <BioLinksView kitHref={`/kits/${kit.slug}?${kitParams.toString()}`} kitPricing={kitPricing} />
  );
}
