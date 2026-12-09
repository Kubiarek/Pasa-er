import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { triggerZditmAutoSyncIfStale } from "@/lib/zditm/auto-sync";
import { zditm } from "@/lib/zditm/config";
import { getRouteShape } from "@/lib/zditm/gtfs";

export async function GET(request: NextRequest) {
  try {
    const line = request.nextUrl.searchParams.get("line")?.trim() || null;
    const tripId = request.nextUrl.searchParams.get("trip")?.trim() || null;
    const shapeId = request.nextUrl.searchParams.get("shape")?.trim() || null;
    const includeStops = request.nextUrl.searchParams.get("stops") !== "0";

    const [stops, routes, shape] = await Promise.all([
      includeStops
        ? db.stop.findMany({
            where: { feed: { provider: zditm.agency, city: "Szczecin" } },
            select: { externalId: true, name: true, latitude: true, longitude: true },
            orderBy: { name: "asc" },
          })
        : Promise.resolve([]),
      includeStops
        ? db.route.findMany({
            where: { feed: { provider: zditm.agency, city: "Szczecin" } },
            select: { shortName: true, mode: true },
            orderBy: { shortName: "asc" },
          })
        : Promise.resolve([]),
      line ? getRouteShape({ line, tripId, shapeId }).catch(() => null) : Promise.resolve(null),
    ]);

    if (includeStops && stops.length === 0) {
      triggerZditmAutoSyncIfStale();
    }

    return NextResponse.json(
      {
        source: zditm.agency,
        stops: stops.map((stop) => ({
          id: stop.externalId,
          name: stop.name,
          latitude: Number(stop.latitude),
          longitude: Number(stop.longitude),
        })),
        routes: routes.map((route) => ({ line: route.shortName, type: route.mode })),
        shape,
      },
      { headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" } },
    );
  } catch {
    return NextResponse.json({ error: "Nie udało się pobrać danych sieci ZDiTM." }, { status: 502 });
  }
}
