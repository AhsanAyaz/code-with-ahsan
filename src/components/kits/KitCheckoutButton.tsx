"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Loader2, AlertCircle } from "lucide-react";

export interface KitCheckoutButtonProps {
  slug: string;
  formattedPrice: string;
  marketingOptIn: boolean;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  variant?: "primary" | "compact";
  label?: string;
  className?: string;
  id?: string;
  onErrorChange?: (error: string | null) => void;
}

export default function KitCheckoutButton({
  slug,
  formattedPrice,
  marketingOptIn,
  utmSource,
  utmMedium,
  utmCampaign,
  variant = "primary",
  label,
  className = "",
  id,
  onErrorChange,
}: KitCheckoutButtonProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setLoading(false);
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  const setCheckoutError = (message: string | null) => {
    setError(message);
    onErrorChange?.(message);
  };

  const handleCheckout = async () => {
    if (loading) return;
    setLoading(true);
    setCheckoutError(null);

    try {
      const response = await fetch("/api/kits/create-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug,
          marketingOptIn,
          utmSource,
          utmMedium,
          utmCampaign,
        }),
      });

      const data = (await response.json().catch(() => null)) as {
        url?: string;
        error?: string;
      } | null;

      if (!response.ok) {
        const message =
          data?.error || "Could not start checkout right now. Please try again in a moment.";
        setCheckoutError(message);
        setLoading(false);
        return;
      }

      if (!data?.url) {
        setCheckoutError("Checkout link was missing from the server response. Please try again.");
        setLoading(false);
        return;
      }

      window.location.assign(data.url);
    } catch {
      setCheckoutError(
        "Network error while opening checkout. Check your connection and try again."
      );
      setLoading(false);
    }
  };

  const buttonText =
    label ??
    (variant === "compact" ? `Buy · ${formattedPrice}` : `Get the Kit · ${formattedPrice}`);

  const baseClasses =
    "inline-flex items-center justify-center gap-2 rounded-lg font-medium text-white bg-[#8f27e0] hover:bg-[#7b1fc4] active:bg-[#6d1aae] transition-colors duration-150 disabled:opacity-65 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bda4f5] tabular-nums whitespace-nowrap";

  const sizeClasses =
    variant === "compact"
      ? "px-4 py-2.5 text-sm min-h-[44px]"
      : "px-6 py-3.5 text-base min-h-[52px] w-full sm:w-auto sm:min-w-[240px]";

  return (
    <div className={variant === "compact" ? "shrink-0" : "w-full sm:w-auto"}>
      <button
        id={id}
        type="button"
        onClick={handleCheckout}
        disabled={loading}
        aria-busy={loading}
        className={`${baseClasses} ${sizeClasses} ${className}`.trim()}
      >
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Opening checkout...</span>
          </>
        ) : (
          <>
            <span>{buttonText}</span>
            <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </>
        )}
      </button>

      {error && !onErrorChange && (
        <p
          role="alert"
          className="mt-2.5 flex items-start gap-1.5 text-xs leading-snug text-rose-300"
        >
          <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
