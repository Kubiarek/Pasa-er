import { NextRequest, NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/rate-limit";
import { zditm } from "@/lib/zditm/config";
import { getLiveVehicles } from "@/lib/zditm/vehicles";

export const dynamic = "force-dynamic";

/**
 * Publiczny, znormalizowany widok bieżących pojazdów ZDiTM (API v2).
 * Korzysta z krótkiego serwerowego cache (6 s) i deduplikacji żądań.
 */
export async function GET(request: NextRequest) {
  const rl = checkRateLimit(request, "zditm-vehicles", 120, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Zbyt wiele zapytań. Spróbuj ponownie za chwilę." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  try {
    const snapshot = await getLiveVehicles();

    return NextResponse.json(snapshot, {
      headers: {
        // ZDiTM odświeża pozycje co ~10 s; nie buforujemy na CDN, żeby na mapie nigdy nie było zastoju!
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch {
    return NextResponse.json(
      {
        error: "Nie udało się pobrać bieżących danych pojazdów.",
        source: zditm.agency,
      },
      { status: 502 },
    );
  }
}
