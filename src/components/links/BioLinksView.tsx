import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  GraduationCap,
  Mail,
  MessageSquareCode,
  Newspaper,
} from "lucide-react";
import type { ResolvedKitPricing } from "@/lib/kits/catalog";

interface BioLinksViewProps {
  kitHref: string;
  kitPricing: ResolvedKitPricing;
}

interface ResourceRow {
  title: string;
  detail: string;
  href: string;
  external?: boolean;
  icon: "book" | "advisory" | "guides" | "courses" | "community";
}

const RESOURCE_ROWS: readonly ResourceRow[] = [
  {
    title: "Mastering Angular Signals",
    detail: "Updated for Angular 22 · 2,000+ copies sold",
    href: "/books/mastering-angular-signals",
    icon: "book",
  },
  {
    title: "1:1 Architecture & Career Advisory",
    detail: "System design reviews, code audits, interview prep",
    href: "/consulting",
    icon: "advisory",
  },
  {
    title: "Free Engineering Guides & Newsletter",
    detail: "4,200+ devs · Angular 22, Google ADK, Claude Code",
    href: "https://blog.codewithahsan.dev",
    external: true,
    icon: "guides",
  },
  {
    title: "Free Crash Courses",
    detail: "Zoneless Angular 22, Next.js 16, Google ADK",
    href: "/courses",
    icon: "courses",
  },
  {
    title: "Developer Community (5,900+ Devs)",
    detail: "Free Discord, mentorship, open-source projects",
    href: "https://discord.gg/J7JHsuh",
    external: true,
    icon: "community",
  },
];

const SOCIAL_LINKS = [
  { label: "YouTube", href: "https://youtube.com/@CodeWithAhsan" },
  { label: "GitHub", href: "https://github.com/ahsanayaz" },
  { label: "LinkedIn", href: "https://www.linkedin.com/in/ahsanayaz" },
  { label: "X", href: "https://x.com/codewith_ahsan" },
  { label: "Instagram", href: "https://instagram.com/code.with.ahsan" },
  { label: "GDE Profile", href: "https://g.dev/ahsanayaz" },
] as const;

function ResourceIcon({ icon }: { icon: ResourceRow["icon"] }) {
  const cls = "w-4 h-4 text-[#bda4f5] shrink-0";
  switch (icon) {
    case "book":
      return <BookOpen className={cls} strokeWidth={1.75} aria-hidden="true" />;
    case "advisory":
      return <CalendarClock className={cls} strokeWidth={1.75} aria-hidden="true" />;
    case "guides":
      return <Newspaper className={cls} strokeWidth={1.75} aria-hidden="true" />;
    case "courses":
      return <GraduationCap className={cls} strokeWidth={1.75} aria-hidden="true" />;
    case "community":
      return <MessageSquareCode className={cls} strokeWidth={1.75} aria-hidden="true" />;
  }
}

export default function BioLinksView({ kitHref, kitPricing }: BioLinksViewProps) {
  return (
    <div className="min-h-screen bg-[#0b0d12] text-slate-100 selection:bg-[#8f27e0]/40 selection:text-white">
      <div className="mx-auto max-w-[540px] px-5 py-10 sm:py-14">
        {/* Identity Header */}
        <header className="flex items-center gap-4">
          <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full border border-slate-700/80 bg-[#121620]">
            <Image
              src="/static/images/avatar.jpeg"
              alt="Muhammad Ahsan Ayaz"
              width={64}
              height={64}
              priority
              className="h-full w-full object-cover"
            />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-[-0.02em] text-white text-balance">
              Muhammad Ahsan Ayaz
            </h1>
            <p className="mt-0.5 text-sm text-slate-300">
              Google Developer Expert (AI &amp; Angular) | Software Architect
            </p>
          </div>
        </header>

        <p className="mt-4 text-sm sm:text-[15px] leading-relaxed text-slate-300">
          Practical software architecture and AI agent engineering for working developers. Real
          code, zero hype.
        </p>

        {/* Primary Featured Product */}
        <section aria-label="Featured developer kit" className="mt-7">
          <Link
            href={kitHref}
            className="group block rounded-2xl border border-slate-700/80 bg-[#121620] p-5 transition-colors hover:border-[#8f27e0]/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bda4f5]"
          >
            <div className="flex items-start gap-4">
              <div className="w-[74px] sm:w-[88px] shrink-0 overflow-hidden rounded-md border border-slate-700/60 bg-[#faf9f5] shadow-[0_10px_24px_rgba(0,0,0,0.45)]">
                <Image
                  src="/kits/ai-native-dev-2027/preview-01-roadmap.png"
                  alt="Preview of The 2027 AI-Native Developer Kit"
                  width={176}
                  height={249}
                  priority
                  className="block h-auto w-full"
                />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-base sm:text-lg font-bold tracking-[-0.015em] text-white text-balance">
                    The 2027 AI-Native Developer Kit
                  </h2>
                </div>

                <p className="mt-1.5 text-xs sm:text-sm leading-relaxed text-slate-300">
                  3 A4 PDFs (50 pages), 61 verified free courses, 55 senior &amp; FDE Q&amp;As, and
                  an MIT-licensed MCP starter pack.
                </p>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-baseline gap-2 tabular-nums">
                    <span className="text-xl font-bold text-white">
                      {kitPricing.formattedPrice}
                    </span>
                    {kitPricing.isPpp && (
                      <>
                        <span className="text-sm text-slate-400 line-through">$9</span>
                        <span className="font-mono text-[11px] font-medium text-[#5eead4]">
                          PPP ({kitPricing.country})
                        </span>
                      </>
                    )}
                    {!kitPricing.isPpp && (
                      <span className="text-xs text-slate-400">one-time · 14-day refund</span>
                    )}
                  </div>

                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#8f27e0] px-3.5 py-2 text-xs sm:text-sm font-semibold text-white transition-colors group-hover:bg-[#7b1fc4]">
                    Get the Kit
                    <ArrowRight
                      className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  </span>
                </div>
              </div>
            </div>
          </Link>
        </section>

        {/* Core Offerings Ledger (flat ruled rows, zero nested cards) */}
        <section aria-label="Resources and links" className="mt-8">
          <ul className="divide-y divide-slate-800/90 border-y border-slate-800/90">
            {RESOURCE_ROWS.map((row) => {
              const inner = (
                <div className="flex items-center justify-between gap-4 py-4">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <span className="mt-0.5">
                      <ResourceIcon icon={row.icon} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm sm:text-[15px] font-semibold text-slate-100 group-hover:text-white transition-colors">
                        {row.title}
                      </p>
                      <p className="mt-0.5 text-xs sm:text-sm text-slate-400 leading-snug">
                        {row.detail}
                      </p>
                    </div>
                  </div>
                  {row.external ? (
                    <ArrowUpRight
                      className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-slate-200"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  ) : (
                    <ArrowRight
                      className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-slate-200"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  )}
                </div>
              );

              return (
                <li key={row.title}>
                  {row.external ? (
                    <a
                      href={row.href}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="group block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bda4f5] rounded-md"
                    >
                      {inner}
                    </a>
                  ) : (
                    <Link
                      href={row.href}
                      className="group block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bda4f5] rounded-md"
                    >
                      {inner}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        {/* Social Row */}
        <nav aria-label="Social profiles" className="mt-7 flex flex-wrap gap-2">
          {SOCIAL_LINKS.map((social) => (
            <a
              key={social.label}
              href={social.href}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-[#121620] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bda4f5]"
            >
              {social.label}
              <ArrowUpRight
                className="h-3 w-3 text-slate-400"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </a>
          ))}
        </nav>

        {/* Direct Contact & Site Footer */}
        <footer className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-5 text-xs text-slate-400">
          <a
            href="mailto:ahsan.ubitian@gmail.com"
            className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white underline decoration-slate-600 underline-offset-4 transition-colors"
          >
            <Mail className="h-3.5 w-3.5 text-slate-400" strokeWidth={1.75} aria-hidden="true" />
            Collabs: ahsan.ubitian@gmail.com
          </a>
          <Link
            href="/"
            className="font-mono text-slate-400 hover:text-slate-200 transition-colors"
          >
            codewithahsan.dev
          </Link>
        </footer>
      </div>
    </div>
  );
}
