import type { NextRequest } from "next/server";

type Bucket = {
  count: number;
  resetAt: number;
};

const MAX_BUCKETS = 2_000;
const VALID_IP_RE = /^[0-9a-fA-F.:]{3,45}$/;

const globalForRateLimit = globalThis as unknown as {
  __pasazerRateLimitBuckets?: Map<string, Bucket>;
};

const buckets = (globalForRateLimit.__pasazerRateLimitBuckets ??= new Map<string, Bucket>());

function sanitizeIpCandidate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^\[|\]$/g, "");
  return VALID_IP_RE.test(trimmed) ? trimmed : null;
}

/**
 * Bezpieczna ekstrakcja adresu IP odporna na spoofing nagłówka `X-Forwarded-For`:
 * 1. Preferuje zaufane nagłówki nadpisywane wyłącznie przez brzegowy reverse proxy
 *    (`x-vercel-forwarded-for`, `cf-connecting-ip`, `x-real-ip`).
 * 2. Przy `x-forwarded-for` pobiera OSTATNI (dopisany przez zaufane proxy), a NIE pierwszy
 *    wpis, który atakujący może dowolnie podłożyć przed wysłaniem żądania.
 */
export function extractClientIp(headers: Pick<Headers, "get">): string {
  const vercelFwd = headers.get("x-vercel-forwarded-for");
  if (vercelFwd) {
    const parts = vercelFwd.split(",");
    const trusted = sanitizeIpCandidate(parts[parts.length - 1]);
    if (trusted) return trusted;
  }

  const cfIp = sanitizeIpCandidate(headers.get("cf-connecting-ip"));
  if (cfIp) return cfIp;

  const realIp = sanitizeIpCandidate(headers.get("x-real-ip"));
  if (realIp) return realIp;

  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const parts = forwarded.split(",");
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const candidate = sanitizeIpCandidate(parts[i]);
      if (candidate) return candidate;
    }
  }

  return "local";
}

function clientIpFromRequest(request: NextRequest): string {
  return extractClientIp(request.headers);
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
