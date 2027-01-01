"use client";

import { useState } from "react";
import Image from "@/components/Image";
import {
  Check,
  Minus,
  ChevronDown,
  ShieldCheck,
  Download,
  FileCode2,
  ArrowDown,
  AlertCircle,
} from "lucide-react";
import type { KitConfig, ResolvedKitPricing } from "@/lib/kits/catalog";
import KitCheckoutButton from "./KitCheckoutButton";

export interface KitLandingUtm {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
}

export interface KitLandingViewProps {
  kit: KitConfig;
  pricing: ResolvedKitPricing;
  utm: KitLandingUtm;
}

const PREVIEW_PAGE_REFS: Record<string, string> = {
  "/kits/ai-native-dev-2027/preview-01-roadmap.png": "Vol. 01 · p. 3/18",
  "/kits/ai-native-dev-2027/preview-02-architecture.png": "Vol. 02 · p. 3/14",
  "/kits/ai-native-dev-2027/preview-03-interviews.png": "Vol. 03 · p. 13/18",
  "/kits/ai-native-dev-2027/preview-04-resume-workflows.png": "Vol. 03 · p. 15/18",
};

const BUILT_FOR_ITEMS = [
  "Frontend, full-stack, and backend developers aiming for Senior or FDE roles in 2027",
  "Engineers tired of fragile prompt demos who want production architecture patterns",
  "Builders who prefer concise reference PDFs and runnable code over 40-hour video courses",
];

function formatBasePriceUsd(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
}

export default function KitLandingView({ kit, pricing, utm }: KitLandingViewProps) {
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(null);
  const [mobileBarError, setMobileBarError] = useState<string | null>(null);

  const featuredSpread = kit.previewImages[0];
  const basePriceLabel = formatBasePriceUsd(kit.basePriceCents);

  const toggleFaq = (index: number) => {
    setOpenFaqIndex((current) => (current === index ? null : index));
  };

  return (
    <div
      className="min-h-screen bg-[#0b0d12] text-slate-100 selection:bg-[#8f27e0]/40 selection:text-white pb-12"
      data-kit-slug={kit.slug}
    >
      {/* Hero section */}
      <section className="mx-auto max-w-6xl px-5 sm:px-8 pt-6 sm:pt-16 pb-14 sm:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          <div className="lg:col-span-7 space-y-5 sm:space-y-7">
            <div className="space-y-3 sm:space-y-4">
              <h1 className="text-[2.15rem] sm:text-5xl lg:text-[3.35rem] font-semibold tracking-[-0.03em] leading-[1.06] text-slate-50 text-balance">
                {kit.title}
              </h1>
              <p className="text-[15px] sm:text-lg leading-relaxed text-slate-300 max-w-[60ch]">
                {kit.subtitle}
              </p>
            </div>

            {/* Credibility bar */}
            <div className="flex items-center gap-3.5 py-2.5 sm:py-3 border-y border-white/10">
              <Image
                src="/static/images/pfp.jpeg"
                alt="Muhammad Ahsan Ayaz"
                width={40}
                height={40}
                className="h-10 w-10 rounded-full object-cover object-top ring-1 ring-white/15 shrink-0"
              />
              <p className="flex flex-col sm:flex-row sm:items-center sm:gap-2 text-sm leading-snug text-slate-200">
                <span className="font-medium text-slate-50">Muhammad Ahsan Ayaz</span>
                <span className="hidden sm:inline text-slate-500" aria-hidden="true">
                  |
                </span>
                <span className="text-slate-300 text-xs sm:text-sm">
                  Google Developer Expert &amp; Software Architect
                </span>
              </p>
            </div>

            {/* Primary offer & checkout block */}
            <div className="rounded-xl bg-[#121620] border border-white/10 p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <div className="flex flex-wrap items-baseline gap-3">
                  <span
                    className="font-mono text-4xl font-semibold tracking-tight text-slate-50 tabular-nums"
                    data-pricing-tier={pricing.pricingTier}
                  >
                    {pricing.formattedPrice}
                  </span>
                  {pricing.isPpp && (
                    <span className="font-mono text-lg text-slate-400 line-through tabular-nums">
                      {basePriceLabel}
                    </span>
                  )}
                  <span className="text-sm text-slate-300">one-time</span>
                </div>

                {pricing.isPpp ? (
                  <span className="inline-flex items-center rounded-md bg-[#1fb2a6]/15 border border-[#1fb2a6]/35 px-2.5 py-1 text-xs font-medium text-[#5eead4] tabular-nums">
                    PPP pricing applied ({pricing.country})
                  </span>
                ) : (
                  <span className="text-xs text-slate-400 tabular-nums">
                    3 A4 PDFs (50 pp) + MIT starter pack
                  </span>
                )}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <KitCheckoutButton
                  id="kit-hero-buy-btn"
                  slug={kit.slug}
                  formattedPrice={pricing.formattedPrice}
                  marketingOptIn={marketingOptIn}
                  utmSource={utm.utmSource}
                  utmMedium={utm.utmMedium}
                  utmCampaign={utm.utmCampaign}
                />
                <a
                  href="#inside-the-pdfs"
                  className="inline-flex items-center gap-1.5 text-sm text-slate-300 hover:text-slate-50 underline underline-offset-4 decoration-white/25 hover:decoration-white/60 transition-colors w-fit focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bda4f5] rounded-sm"
                >
                  <span>Inspect 4 real pages</span>
                  <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>

              <label
                htmlFor="kit-marketing-opt-in"
                className="flex items-start gap-2.5 cursor-pointer select-none pt-1"
              >
                <input
                  id="kit-marketing-opt-in"
                  type="checkbox"
                  checked={marketingOptIn}
                  onChange={(event) => setMarketingOptIn(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-500 bg-[#0b0d12] text-[#8f27e0] accent-[#8f27e0] focus:ring-[#bda4f5] focus:ring-offset-0 focus:ring-offset-transparent shrink-0"
                />
                <span className="text-xs sm:text-sm leading-snug text-slate-300">
                  Email me free 2027 kit updates and new engineering guides
                </span>
              </label>

              <ul className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-4 border-t border-white/10 text-xs text-slate-300">
                <li className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[#4fd1c5] shrink-0" aria-hidden="true" />
                  <span>14-day refund guarantee</span>
                </li>
                <li className="flex items-center gap-2">
                  <Download className="h-4 w-4 text-[#4fd1c5] shrink-0" aria-hidden="true" />
                  <span>Instant Polar ZIP delivery</span>
                </li>
                <li className="flex items-center gap-2">
                  <FileCode2 className="h-4 w-4 text-[#4fd1c5] shrink-0" aria-hidden="true" />
                  <span>MIT starter code included</span>
                </li>
              </ul>
            </div>
          </div>

          {/* Featured authentic PDF spread */}
          {featuredSpread && (
            <div className="lg:col-span-5">
              <a
                href="#inside-the-pdfs"
                className="group block focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#bda4f5] rounded-sm"
                aria-label="Scroll to all four PDF preview pages"
              >
                <div className="overflow-hidden rounded-[4px] bg-[#f6f3ec] shadow-[0_28px_64px_-20px_rgba(0,0,0,0.8)] ring-1 ring-white/15 transition-transform duration-300 ease-out group-hover:-translate-y-1">
                  <Image
                    src={featuredSpread.src}
                    alt={featuredSpread.alt}
                    width={1242}
                    height={1756}
                    priority
                    className="w-full h-auto block"
                  />
                </div>
                <div className="mt-3 flex items-center justify-between gap-4 text-xs text-slate-400">
                  <span className="text-slate-300">Vol. 01 · Roadmap &amp; Self-Assessment</span>
                  <span className="font-mono shrink-0 tabular-nums text-slate-400">
                    Page 3 of 18
                  </span>
                </div>
              </a>
            </div>
          )}
        </div>
      </section>

      {/* Real PDF preview spreads */}
      <section
        id="inside-the-pdfs"
        className="scroll-mt-24 border-t border-white/10 mx-auto max-w-6xl px-5 sm:px-8 py-16 sm:py-24"
      >
        <div className="max-w-2xl mb-10 sm:mb-12 space-y-3">
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-[-0.02em] text-slate-50 text-balance">
            Look inside before you buy
          </h2>
          <p className="text-base text-slate-300 leading-relaxed">
            Four unedited A4 spreads exported straight from the PDFs. Zoom in right in your browser.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 lg:gap-x-10 gap-y-12">
          {kit.previewImages.map((preview) => {
            const pageRef = PREVIEW_PAGE_REFS[preview.src];
            return (
              <figure key={preview.src} className="space-y-3">
                <div className="overflow-hidden rounded-[4px] bg-[#f6f3ec] shadow-[0_22px_50px_-18px_rgba(0,0,0,0.75)] ring-1 ring-white/12">
                  <Image
                    src={preview.src}
                    alt={preview.alt}
                    width={1242}
                    height={1756}
                    loading="lazy"
                    className="w-full h-auto block"
                  />
                </div>
                <figcaption className="flex flex-col gap-1 text-sm">
                  <span className="text-slate-100 leading-snug">{preview.caption}</span>
                  {pageRef && (
                    <span className="font-mono text-xs text-slate-400 tabular-nums">{pageRef}</span>
                  )}
                </figcaption>
              </figure>
            );
          })}
        </div>
      </section>

      {/* Module breakdown */}
      <section
        id="whats-included"
        className="scroll-mt-24 border-t border-white/10 mx-auto max-w-6xl px-5 sm:px-8 py-16 sm:py-24"
      >
        <div className="max-w-2xl mb-10 sm:mb-12 space-y-3">
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-[-0.02em] text-slate-50 text-balance">
            Everything inside the ZIP
          </h2>
          <p className="text-base text-slate-300 leading-relaxed">
            Three structured A4 reference volumes totaling 50 pages, plus an MIT-licensed starter
            pack ready to drop into real repositories.
          </p>
        </div>

        <div className="border-y border-white/10 divide-y divide-white/10">
          {kit.modules.map((mod) => (
            <article
              key={mod.id}
              className="grid grid-cols-1 md:grid-cols-12 gap-5 md:gap-8 py-8 sm:py-9"
            >
              <div className="md:col-span-5 space-y-2">
                <h3 className="font-mono text-sm sm:text-[15px] font-medium text-slate-50 break-words leading-snug">
                  {mod.title}
                </h3>
                <p className="inline-block font-mono text-xs text-[#5eead4]">{mod.formatLabel}</p>
              </div>
              <div className="md:col-span-7 space-y-4">
                <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-[65ch]">
                  {mod.summary}
                </p>
                <ul className="space-y-2">
                  {mod.highlights.map((item) => (
                    <li
                      key={item}
                      className="flex items-start gap-2.5 text-sm text-slate-200 leading-snug"
                    >
                      <Check
                        className="h-4 w-4 mt-0.5 text-[#4fd1c5] shrink-0"
                        aria-hidden="true"
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          ))}
        </div>

        {/* Honest fit comparison */}
        <div className="mt-14 grid grid-cols-1 md:grid-cols-2 gap-10 md:gap-14 pt-2">
          <div className="space-y-4">
            <h3 className="text-lg font-semibold text-slate-50 tracking-[-0.01em]">
              Who this is built for
            </h3>
            <ul className="space-y-3">
              {BUILT_FOR_ITEMS.map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-2.5 text-sm sm:text-base text-slate-300 leading-relaxed"
                >
                  <Check className="h-4 w-4 mt-1 text-[#4fd1c5] shrink-0" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-4">
            <h3 className="text-lg font-semibold text-slate-50 tracking-[-0.01em]">
              What this is NOT
            </h3>
            <ul className="space-y-3">
              {kit.notIncluded.map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-2.5 text-sm sm:text-base text-slate-300 leading-relaxed"
                >
                  <Minus className="h-4 w-4 mt-1 text-slate-400 shrink-0" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section
        id="faq"
        className="scroll-mt-24 border-t border-white/10 mx-auto max-w-4xl px-5 sm:px-8 py-16 sm:py-24"
      >
        <h2 className="text-2xl sm:text-3xl font-semibold tracking-[-0.02em] text-slate-50 mb-8">
          Frequently asked questions
        </h2>

        <div className="border-y border-white/10 divide-y divide-white/10">
          {kit.faqs.map((faq, index) => {
            const isOpen = openFaqIndex === index;
            return (
              <div key={faq.question}>
                <button
                  id={`kit-faq-question-${index}`}
                  type="button"
                  onClick={() => toggleFaq(index)}
                  aria-expanded={isOpen}
                  aria-controls={`kit-faq-answer-${index}`}
                  className="flex w-full items-center justify-between gap-4 py-5 text-left text-base font-medium text-slate-100 hover:text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#bda4f5] rounded-sm"
                >
                  <span>{faq.question}</span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ${
                      isOpen ? "rotate-180 text-[#bda4f5]" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>
                <div
                  id={`kit-faq-answer-${index}`}
                  role="region"
                  aria-labelledby={`kit-faq-question-${index}`}
                  hidden={!isOpen}
                  className="pb-5 pr-8 text-sm sm:text-base leading-relaxed text-slate-300 max-w-[68ch]"
                >
                  {faq.answer}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Closing purchase band */}
      <section className="border-t border-white/10 mx-auto max-w-6xl px-5 sm:px-8 pt-14 pb-8">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
          <div className="space-y-1.5">
            <h2 className="text-xl sm:text-2xl font-semibold tracking-[-0.02em] text-slate-50">
              Start building AI-native systems with clarity
            </h2>
            <p className="text-sm sm:text-base text-slate-300 tabular-nums">
              {pricing.formattedPrice} one-time
              {pricing.isPpp ? ` (PPP applied for ${pricing.country})` : ""} · 14-day refund
              guarantee · Free 2027 updates via Polar.
            </p>
          </div>
          <KitCheckoutButton
            id="kit-footer-buy-btn"
            slug={kit.slug}
            formattedPrice={pricing.formattedPrice}
            marketingOptIn={marketingOptIn}
            utmSource={utm.utmSource}
            utmMedium={utm.utmMedium}
            utmCampaign={utm.utmCampaign}
          />
        </div>
      </section>

      {/* Sticky mobile bottom Buy bar */}
      <div
        className="md:hidden fixed inset-x-0 bottom-0 z-40 bg-[#0d1016]/95 backdrop-blur-md border-t border-white/15 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        role="region"
        aria-label="Quick checkout bar"
      >
        {mobileBarError && (
          <p
            role="alert"
            className="mb-2 flex items-start gap-1.5 text-xs leading-snug text-rose-300"
          >
            <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{mobileBarError}</span>
          </p>
        )}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-xl font-semibold text-slate-50 tabular-nums">
                {pricing.formattedPrice}
              </span>
              {pricing.isPpp && (
                <span className="text-xs font-medium text-[#5eead4]">PPP ({pricing.country})</span>
              )}
            </div>
            <p className="text-xs text-slate-300 truncate">One-time · 50 pp + MIT code</p>
          </div>
          <KitCheckoutButton
            id="kit-sticky-buy-btn"
            slug={kit.slug}
            formattedPrice={pricing.formattedPrice}
            marketingOptIn={marketingOptIn}
            utmSource={utm.utmSource}
            utmMedium={utm.utmMedium}
            utmCampaign={utm.utmCampaign}
            variant="compact"
            label="Get the Kit"
            onErrorChange={setMobileBarError}
          />
        </div>
      </div>
    </div>
  );
}
