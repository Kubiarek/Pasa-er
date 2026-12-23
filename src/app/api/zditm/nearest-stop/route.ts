import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { zditm } from "@/lib/zditm/config";
import { metersBetween } from "@/lib/zditm/raptor";
import { getStopsSearchIndex } from "@/lib/zditm/stops-index";

const WALK_DETOUR_FACTOR = 1.22;
const WALK_SPEED_MPM = 75;

export async function GET(request: NextRequest) {
  const rl = checkRateLimit(request, "zditm-nearest-stop", 90, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { nearest: null, error: "Zbyt wiele zapytań. Spróbuj ponownie za chwilę." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  const rawLat = request.nextUrl.searchParams.get("lat");
  const rawLon = request.nextUrl.searchParams.get("lon");
  if (!rawLat?.trim() || !rawLon?.trim()) {
    return NextResponse.json({ error: "Brak współrzędnych lat/lon." }, { status: 400 });
  }
  const lat = Number(rawLat);
  const lon = Number(rawLon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return NextResponse.json({ error: "Nieprawidłowe współrzędne." }, { status: 400 });
  }

  try {
    const feed = await db.transitFeed.findUnique({
      where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
      select: { id: true },
    });
    if (!feed) return NextResponse.json({ nearest: null });

    const stops = await getStopsSearchIndex(feed.id);

    let best: { externalId: string; name: string; meters: number; walkMinutes: number } | null = null;
    for (const stop of stops) {
      const meters = Math.round(
        metersBetween({ lat, lon }, { lat: stop.latitude, lon: stop.longitude }) * WALK_DETOUR_FACTOR,
      );
      if (!best || meters < best.meters) {
        best = {
          externalId: stop.externalId,
          name: stop.name,
          meters,
          walkMinutes: Math.max(1, Math.ceil(meters / WALK_SPEED_MPM)),
        };
      }
    }

    if (!best || best.meters > 1_500) {
      return NextResponse.json({ nearest: null });
    }

    return NextResponse.json({ nearest: best }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ nearest: null }, { status: 502 });
  }
}
