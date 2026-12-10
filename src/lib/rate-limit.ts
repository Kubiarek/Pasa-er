import type { NextRequest } from "next/server";

type Bucket = {
  count: number;
  resetAt: number;
};

const MAX_BUCKETS = 2_000;

const globalForRateLimit = globalThis as unknown as {
  __pasazerRateLimitBuckets?: Map<string, Bucket>;
};

const buckets = (globalForRateLimit.__pasazerRateLimitBuckets ??= new Map<string, Bucket>());

function clientIpFromRequest(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "local";
}

/**
 * Lekki ogranicznik żądań (in-memory sliding/fixed window) z limitem rozmiaru mapy,
 * chroniący kosztowne endpointy (/api/plan/*) przed botami i zalewem zapytań.
 */
export function checkRateLimit(
  request: NextRequest,
  scope: string,
  limit: number,
  windowMs = 60_000,
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const key = `${scope}:${clientIpFromRequest(request)}`;
  const existing = buckets.get(key);

  if (!existing || now >= existing.resetAt) {
    if (buckets.has(key)) buckets.delete(key);
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    while (buckets.size > MAX_BUCKETS) {
      const oldestKey = buckets.keys().next().value;
      if (!oldestKey) break;
      buckets.delete(oldestKey);
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  existing.count += 1;
  if (existing.count > limit) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  return { allowed: true, retryAfterSec: 0 };
}
