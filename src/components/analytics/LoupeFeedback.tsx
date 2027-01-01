"use client";

import { init, destroy } from "@loupeink/web-sdk";
import { usePathname } from "next/navigation";
import { useEffect } from "react";

export default function LoupeFeedback() {
  const apiKey = process.env.NEXT_PUBLIC_LOUPE_API_KEY;
  const pathname = usePathname();
  const isKitPage = pathname === "/kits" || (pathname?.startsWith("/kits/") ?? false);

  useEffect(() => {
    if (apiKey && !isKitPage) {
      init({
        apiKey,
        position: "bottom-right",
        // Lift the button above the bottom-right toast stack so they don't overlap.
        offset: { x: 16, y: 90 },
        showDelayMs: 3000,
      });
      return () => destroy();
    }
  }, [apiKey, isKitPage]);

  if (!apiKey || isKitPage) return null;

  return null;
}
