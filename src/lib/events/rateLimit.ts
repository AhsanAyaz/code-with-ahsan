const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_MAX_REQUESTS = 10;
const MAX_TRACKED_KEYS = 500;

const requestBuckets = new Map<string, number[]>();

export interface RateLimitOptions {
  windowMs?: number;
  maxRequests?: number;
  now?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Extracts a best-effort client IP from standard proxy headers.
 */
export function getClientIp(request: Request): string {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;

  return "unknown";
}

function pruneExpiredBuckets(cutoff: number): void {
  for (const [key, timestamps] of requestBuckets.entries()) {
    const recent = timestamps.filter((ts) => ts > cutoff);
    if (recent.length === 0) {
      requestBuckets.delete(key);
    } else if (recent.length !== timestamps.length) {
      requestBuckets.set(key, recent);
    }
  }
}

/**
 * In-memory sliding-window rate limiter (defaults to 10 requests per 15 minutes).
 */
export function checkRateLimit(key: string, options: RateLimitOptions = {}): RateLimitResult {
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const maxRequests = options.maxRequests ?? DEFAULT_MAX_REQUESTS;
  const now = options.now ?? Date.now();
  const cutoff = now - windowMs;

  if (requestBuckets.size > MAX_TRACKED_KEYS) {
    pruneExpiredBuckets(cutoff);
  }

  const existing = requestBuckets.get(key) ?? [];
  const recent = existing.filter((ts) => ts > cutoff);

  if (recent.length >= maxRequests) {
    requestBuckets.set(key, recent);
    const oldest = recent[0] ?? now;
    const retryAfterMs = Math.max(1000, oldest + windowMs - now);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    };
  }

  recent.push(now);
  requestBuckets.set(key, recent);

  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - recent.length),
    retryAfterSeconds: 0,
  };
}

/**
 * Clears all sliding-window buckets. Intended for unit tests.
 */
export function resetRateLimitForTests(): void {
  requestBuckets.clear();
}
