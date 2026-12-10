import { NextResponse } from "next/server";

import { zditm } from "@/lib/zditm/config";
import { getLiveVehicles } from "@/lib/zditm/vehicles";

export const dynamic = "force-dynamic";

/**
 * Publiczny, znormalizowany widok bieżących pojazdów ZDiTM (API v2).
 * Korzysta z krótkiego serwerowego cache (6 s) i deduplikacji żądań.
 */
export async function GET() {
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
