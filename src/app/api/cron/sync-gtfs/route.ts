import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import { syncPolishRailNetwork } from "@/lib/rail/import-rail";
import { checkRateLimit } from "@/lib/rate-limit";
import { syncZditmNetwork } from "@/lib/zditm/import-network";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Porównanie w stałym czasie bez wycieku długości sekretu (oba ciągi sprowadzane do 32-bajtowego skrótu SHA-256).
 */
function safeEqual(a: string, b: string): boolean {
  const digestA = createHash("sha256").update(a, "utf8").digest();
  const digestB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(digestA, digestB);
}

/**
 * Autoryzacja wyłącznie przez nagłówek `Authorization: Bearer <CRON_SECRET>`
 * w stałym czasie (nigdy przez query string URL, żeby sekret nie trafiał do logów HTTP).
 */
function isAuthorized(request: NextRequest): boolean {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) return false;
  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
  const provided = authHeader.slice("Bearer ".length).trim();
  if (!provided) return false;
  return safeEqual(provided, expected);
}

async function handleSync(request: NextRequest) {
  const rl = checkRateLimit(request, "cron-sync-gtfs", 10, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Zbyt wiele prób autoryzacji synchronizacji." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec), "Cache-Control": "no-store" } },
    );
  }
  if (!process.env.CRON_SECRET?.trim()) {
    return NextResponse.json(
      { error: "Synchronizacja cron nie jest skonfigurowana." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Brak autoryzacji." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  const force = request.nextUrl.searchParams.get("force") === "1";
  const includeRail = request.nextUrl.searchParams.get("includeRail") === "1";
  try {
    const result = await syncZditmNetwork({ force });
    const railResult = includeRail ? await syncPolishRailNetwork({ force }) : null;
    return NextResponse.json({ ok: true, result, railResult }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[cron/sync-gtfs] Błąd synchronizacji GTFS:", error);
    return NextResponse.json(
      { ok: false, error: "Nie udało się zsynchronizować rozkładu GTFS ZDiTM." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function GET(request: NextRequest) {
  return handleSync(request);
}

export async function POST(request: NextRequest) {
  return handleSync(request);
}
