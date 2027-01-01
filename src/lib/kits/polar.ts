import { createPolar, type Environment, type Polar } from "@polar-sh/sdk/2026-10";

export type { Polar };

let cachedClient: Polar | null = null;
let cachedCacheKey: string | null = null;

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

  const environment: Environment =
    process.env.POLAR_SERVER?.trim().toLowerCase() === "sandbox" ? "sandbox" : "production";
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
