"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";

type AdsenseProps = {
  pId: string;
};

export default function GoogleAdsense({ pId }: AdsenseProps) {
  const pathname = usePathname();

  if (pathname?.startsWith("/kits")) {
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
