import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getKitBySlug, resolveKitPricing, sanitizeUtm } from "@/lib/kits/catalog";
import { getPolarClient } from "@/lib/kits/polar";
import { createLogger } from "@/lib/logger";

const logger = createLogger("api-kits-create-checkout");

const CreateKitCheckoutSchema = z.object({
  slug: z.string().trim().min(1),
  marketingOptIn: z.boolean().optional().default(false),
  utmSource: z.unknown().optional(),
  utmMedium: z.unknown().optional(),
  utmCampaign: z.unknown().optional(),
});

function resolveSiteUrl(): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const base = configured && configured.length > 0 ? configured : "https://codewithahsan.dev";
  return base.replace(/\/+$/, "");
}

function buildCheckoutMetadata(input: {
  kitSlug: string;
  pricingTier: "standard" | "ppp";
  country: string;
  marketingOptIn: boolean;
  utmSource?: unknown;
  utmMedium?: unknown;
  utmCampaign?: unknown;
}): Record<string, string> {
  const metadata: Record<string, string> = {
    kit_slug: input.kitSlug,
    pricing_tier: input.pricingTier,
    country: input.country,
    marketing_opt_in: input.marketingOptIn ? "true" : "false",
  };

  const utmEntries: Array<[string, string | undefined]> = [
    ["utm_source", sanitizeUtm(input.utmSource)],
    ["utm_medium", sanitizeUtm(input.utmMedium)],
    ["utm_campaign", sanitizeUtm(input.utmCampaign)],
  ];

  for (const [key, value] of utmEntries) {
    if (value !== undefined) {
      metadata[key] = value;
    }
  }

  return metadata;
}

export async function POST(request: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const parsed = CreateKitCheckoutSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const kit = getKitBySlug(parsed.data.slug);
  if (!kit) {
    return NextResponse.json({ error: "Kit not found" }, { status: 404 });
  }

  const polar = getPolarClient();
  const productId = process.env[kit.polarProductIdEnv]?.trim();
  if (!polar || !productId) {
    logger.error("Polar checkout requested without required server configuration", {
      slug: kit.slug,
      hasPolarClient: Boolean(polar),
      productEnv: kit.polarProductIdEnv,
      hasProductId: Boolean(productId),
    });
    return NextResponse.json({ error: "Checkout is not configured yet" }, { status: 503 });
  }

  const pricing = resolveKitPricing(kit, request.headers.get("x-vercel-ip-country"));
  const pppDiscountId =
    pricing.pricingTier === "ppp" ? process.env[kit.polarPppDiscountIdEnv]?.trim() : undefined;

  if (pricing.pricingTier === "ppp" && !pppDiscountId) {
    logger.warn("PPP discount env var is missing; proceeding without automatic PPP discount", {
      slug: kit.slug,
      discountEnv: kit.polarPppDiscountIdEnv,
    });
  }

  const effectivePricingTier: "standard" | "ppp" = pppDiscountId ? "ppp" : "standard";
  const successUrl = `${resolveSiteUrl()}/kits/${kit.slug}/success?checkout_id={CHECKOUT_ID}`;
  const metadata = buildCheckoutMetadata({
    kitSlug: kit.slug,
    pricingTier: effectivePricingTier,
    country: pricing.country,
    marketingOptIn: parsed.data.marketingOptIn,
    utmSource: parsed.data.utmSource,
    utmMedium: parsed.data.utmMedium,
    utmCampaign: parsed.data.utmCampaign,
  });

  try {
    const checkout = await polar.checkouts.create({
      products: [productId],
      success_url: successUrl,
      ...(pppDiscountId
        ? {
            discount_id: pppDiscountId,
            allow_discount_codes: false,
          }
        : {}),
      metadata,
    });

    if (!checkout?.url) {
      logger.error("Polar checkout response missing redirect URL", { slug: kit.slug });
      return NextResponse.json({ error: "Failed to create checkout session" }, { status: 502 });
    }

    return NextResponse.json({ url: checkout.url }, { status: 200 });
  } catch (error) {
    logger.error("Polar checkout creation failed", {
      slug: kit.slug,
      error: error instanceof Error ? { name: error.name, message: error.message } : error,
    });
    return NextResponse.json({ error: "Failed to create checkout session" }, { status: 502 });
  }
}
