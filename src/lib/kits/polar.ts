import { createPolar, type Environment, type Polar } from "@polar-sh/sdk/2026-10";

export type { Polar };

let cachedClient: Polar | null = null;
let cachedCacheKey: string | null = null;

export function getPolarEnvironment(): Environment {
  return process.env.POLAR_SERVER?.trim().toLowerCase() === "sandbox" ? "sandbox" : "production";
}

/**
 * Returns the public Polar Customer Portal URL for the organization.
 */
export function getPolarPortalFallbackUrl(): string {
  const orgSlug = process.env.POLAR_ORG_SLUG?.trim() || "visionwise-ab";
  const host = getPolarEnvironment() === "sandbox" ? "sandbox.polar.sh" : "polar.sh";
  return `https://${host}/${encodeURIComponent(orgSlug)}/portal`;
}

/**
 * Returns a lazy-initialized Polar SDK client for the configured environment,
 * or null when POLAR_ACCESS_TOKEN is unset.
 */
export function getPolarClient(): Polar | null {
  const accessToken = process.env.POLAR_ACCESS_TOKEN?.trim();
  if (!accessToken) {
    cachedClient = null;
    cachedCacheKey = null;
    return null;
  }

  const environment = getPolarEnvironment();
  const cacheKey = `${environment}:${accessToken}`;

  if (cachedClient && cachedCacheKey === cacheKey) {
    return cachedClient;
  }

  cachedClient = createPolar({
    accessToken,
    environment,
  });
  cachedCacheKey = cacheKey;
  return cachedClient;
}

/**
 * Best-effort resolution of a 1-tap authenticated Polar Customer Portal URL
 * for a succeeded checkout matching expectedKitSlug. Falls back cleanly to
 * the public organization portal URL if scopes are limited or checkout lookup fails.
 */
export async function resolvePolarCustomerPortalUrl(
  checkoutId: string | undefined,
  expectedKitSlug: string
): Promise<{ portalUrl: string; isAuthenticated: boolean }> {
  const fallbackUrl = getPolarPortalFallbackUrl();
  if (!checkoutId) {
    return { portalUrl: fallbackUrl, isAuthenticated: false };
  }

  const polar = getPolarClient();
  if (!polar) {
    return { portalUrl: fallbackUrl, isAuthenticated: false };
  }

  try {
    const checkout = await polar.checkouts.get(checkoutId);
    const kitSlug = checkout.metadata?.kit_slug;
    const customerId = checkout.customer_id;

    if (checkout.status !== "succeeded" || !customerId) {
      return { portalUrl: fallbackUrl, isAuthenticated: false };
    }
    if (typeof kitSlug === "string" && kitSlug !== expectedKitSlug) {
      return { portalUrl: fallbackUrl, isAuthenticated: false };
    }

    const session = await polar.customerSessions.create({ customer_id: customerId });
    if (session.customer_portal_url) {
      return { portalUrl: session.customer_portal_url, isAuthenticated: true };
    }
  } catch {
    // Non-blocking fallback when token lacks checkouts:read / customer_sessions:write
  }

  return { portalUrl: fallbackUrl, isAuthenticated: false };
}
