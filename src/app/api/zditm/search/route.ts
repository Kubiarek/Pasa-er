import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { zditm } from "@/lib/zditm/config";

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("q")?.trim();
  if (!query) return NextResponse.json({ results: [] });

  try {
    const feedFilter = { feed: { provider: zditm.agency, city: "Szczecin" } };
    const isSingleLineQuery = query.length === 1 && /^[a-z0-9]$/i.test(query);
    const [stops, routes] = await Promise.all([
      isSingleLineQuery ? Promise.resolve([]) : db.stop.findMany({
        where: { ...feedFilter, name: { contains: query, mode: "insensitive" } },
        select: {
          externalId: true,
          name: true,
          stopTimes: {
            select: { trip: { select: { headsign: true, route: { select: { shortName: true } } } } },
            take: 150,
          },
        },
        orderBy: { externalId: "asc" }, take: 20,
      }),
      db.route.findMany({
        where: {
          ...feedFilter,
          shortName: isSingleLineQuery ? { equals: query, mode: "insensitive" } : { contains: query, mode: "insensitive" },
        },
        select: { shortName: true, mode: true }, orderBy: { shortName: "asc" }, take: 20,
      }),
    ]);
    const uniqueLines = Array.from(new Map(routes.map((route) => [route.shortName, route])).values()).slice(0, 8);

    return NextResponse.json({ results: [
      ...uniqueLines.map((route) => ({ type: "line" as const, label: `Linia ${route.shortName}`, detail: route.mode === "TRAM" ? "tramwaj" : "autobus", href: `/linia/${encodeURIComponent(route.shortName)}` })),
      ...stops.map((stop) => {
        const directions = Array.from(new Map(stop.stopTimes.flatMap(({ trip }) => {
          const headsign = trip.headsign?.trim();
          if (!headsign || headsign === stop.name) return [];
          return [[`${trip.route.shortName}-${headsign}`, `${trip.route.shortName} → ${headsign}`] as const];
        })).values());
        const lines = Array.from(new Set(stop.stopTimes.map(({ trip }) => trip.route.shortName)));
        const directionHint = directions.slice(0, 2).join(" · ") || (lines.length ? `linie ${lines.slice(0, 5).join(", ")}` : "kierunki w rozkładzie");
        return {
          type: "stop" as const,
          label: stop.name,
          detail: `stanowisko ${stop.externalId} · ${directionHint}`,
          href: `/przystanek/${encodeURIComponent(stop.externalId)}`,
        };
      }),
    ] });
  } catch {
    return NextResponse.json({ error: "Nie udało się wyszukać połączeń ZDiTM." }, { status: 502 });
  }
}
