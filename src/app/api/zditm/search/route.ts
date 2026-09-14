import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { zditm } from "@/lib/zditm/config";

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("q")?.trim();
  if (!query || query.length < 2) return NextResponse.json({ results: [] });

  try {
    const feedFilter = { feed: { provider: zditm.agency, city: "Szczecin" } };
    const [stops, routes] = await Promise.all([
      db.stop.findMany({
        where: { ...feedFilter, name: { contains: query, mode: "insensitive" } },
        select: { externalId: true, name: true }, orderBy: { name: "asc" }, take: 8,
      }),
      db.route.findMany({
        where: { ...feedFilter, shortName: { contains: query, mode: "insensitive" } },
        select: { shortName: true, mode: true }, orderBy: { shortName: "asc" }, take: 20,
      }),
    ]);
    const uniqueLines = Array.from(new Map(routes.map((route) => [route.shortName, route])).values()).slice(0, 8);

    return NextResponse.json({ results: [
      ...uniqueLines.map((route) => ({ type: "line" as const, label: `Linia ${route.shortName}`, detail: route.mode === "TRAM" ? "tramwaj" : "autobus", href: `/linia/${encodeURIComponent(route.shortName)}` })),
      ...stops.map((stop) => ({ type: "stop" as const, label: stop.name, detail: "przystanek", href: `/przystanek/${encodeURIComponent(stop.externalId)}` })),
    ] });
  } catch {
    return NextResponse.json({ error: "Nie udało się wyszukać połączeń ZDiTM." }, { status: 502 });
  }
}
