import { NextResponse } from "next/server";

import { zditm } from "@/lib/zditm/config";
import { getLiveVehicles } from "@/lib/zditm/vehicles";

/**
 * Publiczny, znormalizowany widok bieżących pojazdów ZDiTM (API v2).
 * Korzysta z serwerowego cache (8 s) i deduplikacji żądań.
 */
export async function GET() {
  try {
    const snapshot = await getLiveVehicles();

    return NextResponse.json(snapshot, {
      headers: {
        // ZDiTM odświeża pozycje mniej więcej co 10 sekund.
        "Cache-Control": "public, s-maxage=8, stale-while-revalidate=20",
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
