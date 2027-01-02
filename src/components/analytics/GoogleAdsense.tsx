"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { suppressesSiteOverlays } from "@/lib/routes/chrome";

type AdsenseProps = {
  pId: string;
};

export default function GoogleAdsense({ pId }: AdsenseProps) {
  const pathname = usePathname();

  if (suppressesSiteOverlays(pathname)) {
    return null;
  }

  return (
    <Script
      async
      src={`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${pId}`}
      crossOrigin="anonymous"
      strategy="afterInteractive"
    />
  );
}
