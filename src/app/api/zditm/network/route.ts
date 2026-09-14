import { NextRequest, NextResponse } from "next/server";

import { getTransitNetwork } from "@/lib/zditm/gtfs";
import { zditm } from "@/lib/zditm/config";
import { db } from "@/lib/db";

export async function GET(request: NextRequest) {
  try {
    const line = request.nextUrl.searchParams.get("line");
    const [stops, routes, network] = await Promise.all([
      db.stop.findMany({
        where: { feed: { provider: zditm.agency, city: "Szczecin" } },
        select: { externalId: true, name: true, latitude: true, longitude: true },
        orderBy: { name: "asc" },
      }),
      db.route.findMany({
        where: { feed: { provider: zditm.agency, city: "Szczecin" } },
        select: { shortName: true, mode: true },
        orderBy: { shortName: "asc" },
      }),
      line ? getTransitNetwork() : Promise.resolve(null),
    ]);
    const shape = line && network ? network.shapesByLine.get(line) ?? null : null;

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
