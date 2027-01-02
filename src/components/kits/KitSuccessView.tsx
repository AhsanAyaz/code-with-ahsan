import Link from "@/components/Link";
import {
  CheckCircle2,
  Download,
  Mail,
  Smartphone,
  ArrowUpRight,
  BookOpen,
  Users,
} from "lucide-react";
import type { KitConfig } from "@/lib/kits/catalog";

export interface KitSuccessViewProps {
  kit: KitConfig;
  isInAppBrowser: boolean;
  checkoutId?: string;
  portalUrl?: string;
  isPortalAuthenticated?: boolean;
}

export default function KitSuccessView({
  kit,
  isInAppBrowser,
  checkoutId,
  portalUrl,
  isPortalAuthenticated = false,
}: KitSuccessViewProps) {
  return (
    <div className="min-h-[calc(100vh-84px)] bg-[#0b0d12] text-slate-100 selection:bg-[#8f27e0]/40 selection:text-white px-5 sm:px-8 py-12 sm:py-20">
      <div className="mx-auto max-w-2xl space-y-8">
        <header className="space-y-4">
          <div className="flex items-start gap-3.5">
            <CheckCircle2
              className="h-7 w-7 sm:h-8 sm:w-8 text-[#4fd1c5] shrink-0 mt-1"
              aria-hidden="true"
            />
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-[-0.025em] leading-[1.1] text-slate-50 text-balance">
              You&apos;re in. Your kit is ready.
            </h1>
          </div>
          <p className="text-base text-slate-300 leading-relaxed max-w-[60ch]">
            Thank you for purchasing{" "}
            <strong className="font-medium text-slate-100">{kit.title}</strong>. Your download and
            receipt are handled securely by Polar.
          </p>
        </header>

        {isInAppBrowser && (
          <div
            role="note"
            className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-5 flex items-start gap-3.5"
          >
            <Smartphone className="h-5 w-5 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1.5 text-sm leading-relaxed text-amber-100">
              <p className="font-medium text-amber-50">
                Using Instagram or Facebook&apos;s in-app browser?
              </p>
              <p>
                Mobile in-app browsers often block or lose ZIP downloads. Tap the menu icon (•••)
                and choose <strong className="font-semibold text-amber-50">Open in Safari</strong>{" "}
                or <strong className="font-semibold text-amber-50">Open in Chrome</strong>, or click
                the download link directly from your Polar email receipt.
              </p>
            </div>
          </div>
        )}

        <section
          aria-labelledby="download-instructions-heading"
          className="rounded-xl bg-[#121620] border border-white/10 p-6 sm:p-7 space-y-5"
        >
          <div className="flex items-start gap-3.5">
            <Download className="h-5 w-5 text-[#4fd1c5] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-2">
              <h2
                id="download-instructions-heading"
                className="text-lg font-semibold text-slate-50"
              >
                Grab your instant ZIP download
              </h2>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                Open your{" "}
                <strong className="font-medium text-slate-100">Polar email receipt</strong> or visit
                your <strong className="font-medium text-slate-100">Polar Customer Portal</strong>{" "}
                to download the complete ZIP archive containing all 3 A4 PDFs (50 pages) and the
                MIT-licensed{" "}
                <code className="font-mono text-xs sm:text-sm text-[#bda4f5]">
                  04-Production-Starter-Pack/
                </code>{" "}
                folder.
              </p>
            </div>
          </div>

          {portalUrl && (
            <div className="pt-1">
              <a
                href={portalUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#8f27e0] hover:bg-[#7b1fc4] px-5 py-3 text-sm sm:text-base font-semibold text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bda4f5]"
              >
                <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {isPortalAuthenticated ? "Download Your Kit Now" : "Open Polar Downloads Portal"}
                </span>
                <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </a>
            </div>
          )}

          <div className="border-t border-white/10 pt-4 text-sm text-slate-300 space-y-2">
            <p>
              <strong className="font-medium text-slate-100">Free 2027 updates included:</strong>{" "}
              whenever new pages, Q&amp;As, or starter-pack improvements ship during 2027, the
              updated ZIP appears automatically in your Polar Customer Portal and receipt email.
            </p>
            {checkoutId && (
              <p className="font-mono text-xs text-slate-400 break-all pt-1">
                Reference ID: {checkoutId}
              </p>
            )}
          </div>
        </section>

        <section className="flex items-start gap-3 text-sm text-slate-300 leading-relaxed border-t border-white/10 pt-6">
          <Mail className="h-4 w-4 text-slate-400 shrink-0 mt-1" aria-hidden="true" />
          <p>
            Need help finding your download, or want to use the 14-day no-questions-asked refund
            guarantee? Email{" "}
            <a
              href="mailto:ahsan.ubitian@gmail.com"
              className="text-[#bda4f5] hover:text-white underline underline-offset-4 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bda4f5] rounded-sm"
            >
              ahsan.ubitian@gmail.com
            </a>{" "}
            with your receipt email address.
          </p>
        </section>

        <nav aria-label="Next steps" className="border-t border-white/10 pt-6 space-y-3">
          <p className="text-xs font-medium text-slate-400">More from Code with Ahsan</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Link
              href="/books/mastering-angular-signals"
              rel="noreferrer noopener"
              className="group flex items-center justify-between gap-3 rounded-lg bg-[#121620] border border-white/10 hover:border-white/25 px-4 py-3.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bda4f5]"
            >
              <span className="flex items-center gap-2.5 text-sm font-medium text-slate-100 group-hover:text-white">
                <BookOpen className="h-4 w-4 text-[#bda4f5] shrink-0" aria-hidden="true" />
                <span>Mastering Angular Signals</span>
              </span>
              <ArrowUpRight
                className="h-4 w-4 text-slate-400 group-hover:text-slate-100 shrink-0"
                aria-hidden="true"
              />
            </Link>

            <Link
              href="/consulting"
              rel="noreferrer noopener"
              className="group flex items-center justify-between gap-3 rounded-lg bg-[#121620] border border-white/10 hover:border-white/25 px-4 py-3.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bda4f5]"
            >
              <span className="flex items-center gap-2.5 text-sm font-medium text-slate-100 group-hover:text-white">
                <Users className="h-4 w-4 text-[#4fd1c5] shrink-0" aria-hidden="true" />
                <span>1:1 Technical Advisory</span>
              </span>
              <ArrowUpRight
                className="h-4 w-4 text-slate-400 group-hover:text-slate-100 shrink-0"
                aria-hidden="true"
              />
            </Link>
          </div>
        </nav>
      </div>
    </div>
  );
}
