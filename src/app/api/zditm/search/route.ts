import { NextRequest, NextResponse } from "next/server";

import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { formatTransitMode } from "@/lib/format";
import { zditm } from "@/lib/zditm/config";
import { getStopsSearchIndex, normalizePolishSearch, type CachedStopEntry } from "@/lib/zditm/stops-index";

type StopDirectionRow = {
  stopId: string;
  shortName: string;
  headsign: string | null;
};

function rankStopName(normalizedName: string, normalizedQuery: string): number {
  if (normalizedName === normalizedQuery) return 0;
  if (normalizedName.startsWith(normalizedQuery)) return 1;
  if (normalizedName.includes(` ${normalizedQuery}`)) return 2;
  return 3;
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("q")?.trim();
  const mode = request.nextUrl.searchParams.get("mode");
  if (!query) return NextResponse.json({ results: [] });

  try {
    const feed = await db.transitFeed.findUnique({
      where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
      select: { id: true },
    });
    if (!feed) return NextResponse.json({ results: [] });

    const normQuery = normalizePolishSearch(query);
    const queryTokens = normQuery.split(/\s+/).filter(Boolean);

    // Tryb planera: czyste, ujednolicone nazwy zespołów przystankowych (bez polskich znaków też działa!).
    if (mode === "planner") {
      const allStops = await getStopsSearchIndex(feed.id);
      const grouped = new Map<string, { name: string; normalized: string; count: number }>();

      for (const stop of allStops) {
        if (!queryTokens.every((token) => stop.normalized.includes(token))) continue;
        const key = stop.name.trim().toLocaleLowerCase("pl-PL");
        const existing = grouped.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          grouped.set(key, { name: stop.name.trim(), normalized: stop.normalized, count: 1 });
        }
      }

      const sortedGroups = Array.from(grouped.values())
        .sort((a, b) => {
          const rankDiff = rankStopName(a.normalized, normQuery) - rankStopName(b.normalized, normQuery);
          if (rankDiff !== 0) return rankDiff;
          if (b.count !== a.count) return b.count - a.count;
          return a.name.localeCompare(b.name, "pl-PL");
        })
        .slice(0, 8);

      return NextResponse.json({
        results: sortedGroups.map((group) => ({
          type: "stop-group" as const,
          label: group.name,
          stopName: group.name,
          stopCount: group.count,
        })),
      });
    }

    // Tryb ogólnej wyszukiwarki (linie + stanowiska przystankowe, również bez polskich znaków).
    const isSingleLineQuery = query.length === 1 && /^[a-z0-9]$/i.test(query);
    const [allStops, routes] = await Promise.all([
      isSingleLineQuery ? Promise.resolve<CachedStopEntry[]>([]) : getStopsSearchIndex(feed.id),
      db.route.findMany({
        where: {
          feedId: feed.id,
          shortName: isSingleLineQuery ? { equals: query, mode: "insensitive" } : { contains: query, mode: "insensitive" },
        },
        select: { shortName: true, mode: true },
        orderBy: { shortName: "asc" },
        take: 20,
      }),
    ]);

    const rankedStops = allStops
      .filter((stop) => queryTokens.every((token) => stop.normalized.includes(token)))
      .sort((a, b) => {
        const rankDiff = rankStopName(a.normalized, normQuery) - rankStopName(b.normalized, normQuery);
        if (rankDiff !== 0) return rankDiff;
        return a.name.localeCompare(b.name, "pl-PL") || a.externalId.localeCompare(b.externalId);
      })
      .slice(0, 12);

    const stopDirections = rankedStops.length
      ? await db.$queryRaw<StopDirectionRow[]>`
          SELECT DISTINCT st."stopId", r."shortName", t."headsign"
          FROM "StopTime" st
          JOIN "Trip" t ON t."id" = st."tripId"
          JOIN "Route" r ON r."id" = t."routeId"
          WHERE st."stopId" IN (${Prisma.join(rankedStops.map((s) => s.id))})
          ORDER BY r."shortName" ASC
        `
      : [];

    const directionsByStopId = new Map<string, StopDirectionRow[]>();
    for (const row of stopDirections) {
      let list = directionsByStopId.get(row.stopId);
      if (!list) {
        list = [];
        directionsByStopId.set(row.stopId, list);
      }
      list.push(row);
    }

    const uniqueLines = Array.from(new Map(routes.map((route) => [route.shortName, route])).values())
      .sort((a, b) => {
        const exactA = a.shortName.toLowerCase() === query.toLowerCase() ? 0 : 1;
        const exactB = b.shortName.toLowerCase() === query.toLowerCase() ? 0 : 1;
        return exactA - exactB || a.shortName.localeCompare(b.shortName, "pl-PL", { numeric: true });
      })
      .slice(0, 6);

    return NextResponse.json({
      results: [
        ...uniqueLines.map((route) => ({
          type: "line" as const,
          label: `Linia ${route.shortName}`,
          detail: formatTransitMode(route.mode, false),
          href: `/linia/${encodeURIComponent(route.shortName)}`,
        })),
        ...rankedStops.map((stop) => {
          const rows = directionsByStopId.get(stop.id) ?? [];
          const lines = Array.from(new Set(rows.map((row) => row.shortName)));
          const detail = lines.length
            ? `stan. ${stop.externalId} · linie ${lines.slice(0, 5).join(", ")}${lines.length > 5 ? "…" : ""}`
            : `stan. ${stop.externalId}`;
          return {
            type: "stop" as const,
            label: stop.name,
            detail,
            href: `/przystanek/${encodeURIComponent(stop.externalId)}`,
          };
        }),
      ],
    });
  } catch {
    return NextResponse.json({ error: "Nie udało się wyszukać połączeń ZDiTM." }, { status: 502 });
  }
}
