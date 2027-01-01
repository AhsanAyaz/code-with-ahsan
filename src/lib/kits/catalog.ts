export interface KitModule {
  id: string;
  title: string;
  formatLabel: string;
  summary: string;
  highlights: readonly string[];
}

export interface KitPreviewImage {
  src: string;
  alt: string;
  caption: string;
}

export interface KitFaq {
  question: string;
  answer: string;
}

export interface KitConfig {
  slug: string;
  title: string;
  subtitle: string;
  basePriceCents: number;
  pppPriceCents: number;
  polarProductIdEnv: string;
  polarPppDiscountIdEnv: string;
  ghostLabels: readonly string[];
  previewImages: readonly KitPreviewImage[];
  modules: readonly KitModule[];
  notIncluded: readonly string[];
  faqs: readonly KitFaq[];
}

export interface ResolvedKitPricing {
  country: string;
  pricingTier: "standard" | "ppp";
  priceCents: number;
  formattedPrice: string;
  isPpp: boolean;
}

export const PPP_COUNTRIES: ReadonlySet<string> = new Set([
  "PK",
  "IN",
  "BD",
  "LK",
  "NP",
  "NG",
  "EG",
  "KE",
  "GH",
  "PH",
  "ID",
  "VN",
  "BR",
  "CO",
  "MX",
  "AR",
  "TR",
  "MA",
]);

const ISO2_COUNTRY_PATTERN = /^[A-Z]{2}$/;
const UTM_SAFE_PATTERN = /^[a-zA-Z0-9._-]{1,100}$/;

function formatUsdFromCents(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
}

export const KITS: Record<string, KitConfig> = {
  "ai-native-dev-2027": {
    slug: "ai-native-dev-2027",
    title: "The 2027 AI-Native Developer Kit",
    subtitle:
      "50 pages of field-tested architecture blueprints, 55 senior & FDE interview Q&As, a 12-month roadmap with 61 verified free courses, and an MIT-licensed Production Starter Pack.",
    basePriceCents: 900,
    pppPriceCents: 400,
    polarProductIdEnv: "POLAR_KIT_AI_NATIVE_2027_PRODUCT_ID",
    polarPppDiscountIdEnv: "POLAR_KIT_AI_NATIVE_2027_PPP_DISCOUNT_ID",
    ghostLabels: ["kit-buyer", "ai-native-dev-2027"],
    previewImages: [
      {
        src: "/kits/ai-native-dev-2027/preview-01-roadmap.png",
        alt: "Preview spread of 01-12-Month-AI-Native-Roadmap-and-Courses.pdf showing quarterly schedule and projects",
        caption: "12-Month AI-Native Roadmap & 61 Verified Free Courses (18 pages)",
      },
      {
        src: "/kits/ai-native-dev-2027/preview-02-architecture.png",
        alt: "Preview spread of 02-AI-and-Frontend-System-Design-Playbook.pdf showing vector SVG multi-agent architecture",
        caption: "AI & Frontend System Design Blueprints and Production Scars (14 pages)",
      },
      {
        src: "/kits/ai-native-dev-2027/preview-03-interviews.png",
        alt: "Preview spread of 03-Senior-AI-FDE-Interview-and-Resume-Playbook.pdf showing interview Q&As and grading signals",
        caption: "55 Senior & FDE Interview Q&As + Scorecard (18 pages)",
      },
      {
        src: "/kits/ai-native-dev-2027/preview-04-resume-workflows.png",
        alt: "Preview spread showing ATS resume teardown and Claude Code / Antigravity CLI workflow prompts",
        caption: "ATS Resume Teardown & Agentic CLI Workflows",
      },
    ],
    modules: [
      {
        id: "roadmap",
        title: "01-12-Month-AI-Native-Roadmap-and-Courses.pdf",
        formatLabel: "18-page A4 PDF",
        summary:
          "A realistic 4-quarter working-developer schedule built around 6-8 hours per week, pairing 12 monthly portfolio projects with 61 live-verified free YouTube and course links embedded inline per quarter.",
        highlights: [
          "4-quarter progression for working engineers (6-8 hr/week)",
          "12 monthly portfolio projects with clear shipping milestones",
          "61 live-verified free YouTube and course links embedded inline per quarter",
        ],
      },
      {
        id: "system-design",
        title: "02-AI-and-Frontend-System-Design-Playbook.pdf",
        formatLabel: "14-page A4 PDF",
        summary:
          "Four authored vector SVG blueprints, including Ahsan's real community_assistant multi-agent system with 14 LlmAgents and 3 workflow wrappers, paired with a token/latency/cache math cheat sheet and 8 production scars with fixes.",
        highlights: [
          "4 authored vector SVG blueprints (including community_assistant: 14 LlmAgents + 3 workflow wrappers)",
          "Token, latency, and prompt-cache math cheat sheet",
          "8 real production scars with concrete fixes",
        ],
      },
      {
        id: "interviews-resume",
        title: "03-Senior-AI-FDE-Interview-and-Resume-Playbook.pdf",
        formatLabel: "18-page A4 PDF",
        summary:
          "Fifty-five deep senior and Forward Deployed Engineer (FDE) interview Q&As with model answers and grading signals grounded in 90+ Klarna interviews, plus a printable 1-page Senior Interviewer Scorecard and a 4-page ATS resume teardown.",
        highlights: [
          "55 deep senior & FDE interview Q&As with model answers and grading signals (grounded in 90+ Klarna interviews)",
          "Printable 1-page Senior Interviewer Scorecard",
          "4-page ATS resume/portfolio teardown + Claude Code / Antigravity CLI prompts",
        ],
      },
      {
        id: "starter-pack",
        title: "04-Production-Starter-Pack/",
        formatLabel: "MIT License Code & Templates",
        summary:
          "Drop-in engineering artifacts ready for commercial and employer repos: agent instruction files, an architecture PR review skill, senior templates, and a runnable TypeScript stdio MCP server starter.",
        highlights: [
          "AGENTS.md, CLAUDE.md, and skills/pr-architecture-review/SKILL.md",
          "templates/1-page-senior-rfc.md and templates/ats-resume-template.md",
          "Runnable TypeScript mcp-server-starter/ (Zod + Vitest + stdio MCP server)",
        ],
      },
    ],
    notIncluded: [
      "Not a multi-hour video course or passive lecture series",
      "Not 1-on-1 coaching, live Discord cohort calls, or resume review service",
      "Not a recurring subscription or SaaS tool",
      "No empty job-guarantee claims; you still have to build and ship the projects",
    ],
    faqs: [
      {
        question: "What is the refund policy?",
        answer:
          "Every kit comes with a 14-day no-questions-asked refund guarantee. Email ahsan.ubitian@gmail.com with your Polar order receipt within 14 days and you will get a full refund.",
      },
      {
        question: "What licenses cover the PDFs and the starter code?",
        answer:
          "The 04-Production-Starter-Pack/ directory (AGENTS.md, CLAUDE.md, skills, templates, and mcp-server-starter/) is released under the MIT License, so commercial and employer reuse is allowed. The 3 PDFs (50 pages total) are covered by a Personal Non-Redistribution License for your own study and reference.",
      },
      {
        question: "How do I receive updates during 2027?",
        answer:
          "All 2027 updates to the kit are included free of charge and delivered directly through your Polar Customer Portal and receipt email.",
      },
      {
        question: "How does Purchasing Power Parity (PPP) pricing work?",
        answer:
          "Visitors from 18 supported regions automatically see $4 PPP pricing at checkout instead of the standard $9 price, with no coupon hunting required.",
      },
      {
        question: "How is the kit delivered after checkout?",
        answer:
          "Immediately after completing checkout on Polar, you get an instant ZIP download link plus a permanent receipt in your inbox and Polar Customer Portal.",
      },
    ],
  },
};

export function getKitBySlug(slug: string): KitConfig | null {
  if (!slug || !Object.prototype.hasOwnProperty.call(KITS, slug)) {
    return null;
  }
  return KITS[slug];
}

export function resolveKitPricing(
  kit: KitConfig,
  rawCountry: string | null | undefined
): ResolvedKitPricing {
  const normalized = typeof rawCountry === "string" ? rawCountry.trim().toUpperCase() : "";
  const country = ISO2_COUNTRY_PATTERN.test(normalized) ? normalized : "US";
  const isPpp = PPP_COUNTRIES.has(country);
  const priceCents = isPpp ? kit.pppPriceCents : kit.basePriceCents;

  return {
    country,
    pricingTier: isPpp ? "ppp" : "standard",
    priceCents,
    formattedPrice: formatUsdFromCents(priceCents),
    isPpp,
  };
}

/**
 * Resolves storefront display pricing while preventing a buyer from seeing PPP
 * pricing when the Polar PPP discount env var is unset in production.
 */
export function resolveDisplayPricing(
  kit: KitConfig,
  rawCountry: string | null | undefined,
  hasPppDiscount: boolean
): ResolvedKitPricing {
  return resolveKitPricing(kit, hasPppDiscount ? rawCountry : null);
}

export function sanitizeUtm(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  if (!UTM_SAFE_PATTERN.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}
