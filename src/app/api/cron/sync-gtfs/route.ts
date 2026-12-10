import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import { syncPolishRailNetwork } from "@/lib/rail/import-rail";
import { syncZditmNetwork } from "@/lib/zditm/import-network";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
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
  if (!process.env.CRON_SECRET?.trim()) {
    return NextResponse.json(
      { error: "Synchronizacja cron nie jest skonfigurowana." },
      { status: 503 },
    );
  }
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Brak autoryzacji." }, { status: 401 });
  }

  const force = request.nextUrl.searchParams.get("force") === "1";
  const includeRail = request.nextUrl.searchParams.get("includeRail") === "1";
  try {
    const result = await syncZditmNetwork({ force });
    const railResult = includeRail ? await syncPolishRailNetwork({ force }) : null;
    return NextResponse.json({ ok: true, result, railResult });
  } catch (error) {
    console.error("[cron/sync-gtfs] Błąd synchronizacji GTFS:", error);
    return NextResponse.json(
      { ok: false, error: "Nie udało się zsynchronizować rozkładu GTFS ZDiTM." },
      { status: 502 },
    );
  }
}

export async function GET(request: NextRequest) {
  return handleSync(request);
}

export async function POST(request: NextRequest) {
  return handleSync(request);
}
