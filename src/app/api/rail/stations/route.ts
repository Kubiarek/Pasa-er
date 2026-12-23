import { NextRequest, NextResponse } from "next/server";

import { getRailFeedIdCached } from "@/lib/rail/shapes";
import { checkRateLimit } from "@/lib/rate-limit";
import { getStopsSearchIndex } from "@/lib/zditm/stops-index";

export const dynamic = "force-dynamic";

const PRIORITY_STATIONS = [
  "Szczecin Główny",
  "Szczecin Dąbie",
  "Stargard",
  "Goleniów",
  "Gryfino",
  "Nowogard",
  "Szczecin Podjuchy",
  "Szczecin Zdroje",
  "Szczecin Port Centralny",
  "Świnoujście",
  "Kołobrzeg",
  "Koszalin",
  "Choszczno",
  "Port Lotniczy Szczecin Goleniów",
];

export async function GET(request: NextRequest) {
  const rl = checkRateLimit(request, "rail-stations", 90, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { stations: [], error: "Zbyt wiele zapytań. Spróbuj ponownie za chwilę." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  try {
    const feedId = await getRailFeedIdCached();
    if (!feedId) {
      return NextResponse.json({ stations: [] });
    }
    const stops = await getStopsSearchIndex(feedId);
    const grouped = new Map<
      string,
      { name: string; primaryStopId: string; lat: number; lon: number; platformsCount: number }
    >();

    for (const s of stops) {
      const key = s.name.trim().toLocaleLowerCase("pl-PL");
      const existing = grouped.get(key);
      if (existing) {
        existing.platformsCount += 1;
        // Preferuj realny peron zamiast _FALLBACK jako primaryStopId
        if (existing.primaryStopId.includes("_FALLBACK") && !s.externalId.includes("_FALLBACK")) {
          existing.primaryStopId = s.externalId;
        }
      } else {
        grouped.set(key, {
          name: s.name.trim(),
          primaryStopId: s.externalId,
          lat: s.latitude,
          lon: s.longitude,
          platformsCount: 1,
        });
      }
    }

    const priorityIndex = new Map(PRIORITY_STATIONS.map((n, idx) => [n.toLocaleLowerCase("pl-PL"), idx]));
    const stations = Array.from(grouped.values()).sort((a, b) => {
      const pa = priorityIndex.get(a.name.toLocaleLowerCase("pl-PL")) ?? 999;
      const pb = priorityIndex.get(b.name.toLocaleLowerCase("pl-PL")) ?? 999;
      if (pa !== pb) return pa - pb;
      return a.name.localeCompare(b.name, "pl-PL");
    });

    return NextResponse.json(
      { stations },
      { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600" } },
    );
  } catch {
    return NextResponse.json({ stations: [], error: "Nie udało się pobrać listy dworców." }, { status: 502 });
  }
}
