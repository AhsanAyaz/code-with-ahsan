import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getKitBySlug } from "@/lib/kits/catalog";
import { isInAppWebView, sanitizeCheckoutId } from "@/lib/kits/webview";
import KitSuccessView from "@/components/kits/KitSuccessView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Order Confirmed | Code with Ahsan",
  referrer: "no-referrer",
  robots: {
    index: false,
    follow: false,
  },
};

type KitSuccessPageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function KitSuccessPage({ params, searchParams }: KitSuccessPageProps) {
  const { slug } = await params;
  const kit = getKitBySlug(slug);

  if (!kit) {
    notFound();
  }

  const resolvedSearchParams = await searchParams;
  const requestHeaders = await headers();
  const userAgent = requestHeaders.get("user-agent");
  const isInAppBrowser = isInAppWebView(userAgent);
  const checkoutId = sanitizeCheckoutId(resolvedSearchParams.checkout_id);

  return <KitSuccessView kit={kit} isInAppBrowser={isInAppBrowser} checkoutId={checkoutId} />;
}
