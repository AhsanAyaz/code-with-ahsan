import { NextRequest, NextResponse } from "next/server";
import { webhooks } from "@polar-sh/sdk/2026-10";
import { getKitBySlug } from "@/lib/kits/catalog";
import { upsertGhostMember } from "@/lib/ghost/admin";
import { createLogger } from "@/lib/logger";

export const maxDuration = 30;
export const dynamic = "force-dynamic";

const logger = createLogger("polar-webhook");

function serializeError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return { name: error.name, message: error.message };
  }
  return { value: String(error) };
}

function isMarketingOptIn(value: unknown): boolean {
  return value === true || value === "true";
}

export async function POST(request: NextRequest) {
  const webhookSecret = process.env.POLAR_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    logger.error("POLAR_WEBHOOK_SECRET is not configured");
    return NextResponse.json({ error: "Webhook secret not configured" }, { status: 500 });
  }

  const rawBody = await request.text();
  const headers = Object.fromEntries(request.headers.entries());

  let event: Awaited<ReturnType<typeof webhooks.validateEvent>>;
  try {
    event = await webhooks.validateEvent(rawBody, headers, webhookSecret);
  } catch (error) {
    if (error instanceof webhooks.PolarWebhookUnknownTypeError) {
      logger.info("Ignored unknown Polar webhook event type", {
        eventType: error.eventType,
      });
      return NextResponse.json({ received: true }, { status: 200 });
    }

    if (error instanceof webhooks.PolarWebhookVerificationError) {
      logger.warn("Polar webhook signature verification failed", {
        error: serializeError(error),
      });
      return NextResponse.json({ error: "Invalid webhook signature" }, { status: 403 });
    }

    logger.warn("Polar webhook payload validation failed", {
      error: serializeError(error),
    });
    return NextResponse.json({ error: "Invalid webhook payload" }, { status: 400 });
  }

  if (event.type !== "order.paid") {
    logger.info("Ignored Polar webhook event", { type: event.type });
    return NextResponse.json({ received: true }, { status: 200 });
  }

  const metadata = event.data.metadata ?? {};
  const kitSlug = typeof metadata.kit_slug === "string" ? metadata.kit_slug.trim() : "";

  if (!isMarketingOptIn(metadata.marketing_opt_in)) {
    logger.info("Skipping Ghost sync for Polar order without marketing opt-in", {
      orderId: event.data.id,
      kitSlug: kitSlug || null,
    });
    return NextResponse.json({ received: true }, { status: 200 });
  }

  const kit = kitSlug ? getKitBySlug(kitSlug) : null;
  if (!kit) {
    logger.warn("Polar order.paid metadata references unknown or missing kit_slug", {
      orderId: event.data.id,
      kitSlug: kitSlug || null,
    });
    return NextResponse.json({ received: true }, { status: 200 });
  }

  const email = event.data.customer?.email?.trim();
  if (!email) {
    logger.warn("Polar order.paid missing customer email; skipping Ghost sync", {
      orderId: event.data.id,
      kitSlug: kit.slug,
    });
    return NextResponse.json({ received: true }, { status: 200 });
  }

  const name = event.data.customer?.name?.trim() || event.data.billing_name?.trim() || null;

  try {
    const syncResult = await upsertGhostMember({
      email,
      name,
      labels: [...kit.ghostLabels],
    });

    if (!syncResult.ok) {
      logger.error("Non-blocking Ghost member sync failed for Polar order", {
        orderId: event.data.id,
        kitSlug: kit.slug,
        action: syncResult.action,
        error: syncResult.error,
      });
    } else {
      logger.info("Synced Polar kit buyer to Ghost", {
        orderId: event.data.id,
        kitSlug: kit.slug,
        action: syncResult.action,
      });
    }
  } catch (error) {
    logger.error("Non-blocking Ghost member sync threw unexpectedly", {
      orderId: event.data.id,
      kitSlug: kit.slug,
      error: serializeError(error),
    });
  }

  return NextResponse.json({ received: true }, { status: 200 });
}
