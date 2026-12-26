import { NextRequest, NextResponse } from "next/server";

import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { formatTransitMode } from "@/lib/format";
import { checkRateLimit } from "@/lib/rate-limit";
import { sanitizeTextInput } from "@/lib/security";
import { isRailStopId } from "@/lib/rail/config";
import { getRailFeedIdCached } from "@/lib/rail/shapes";
import { zditm } from "@/lib/zditm/config";
import { isOnDemandLine, peekLinesMetaCache } from "@/lib/zditm/lines-meta";
import { getStopsSearchIndex, normalizePolishSearch, type CachedStopEntry } from "@/lib/zditm/stops-index";

type StopLineRow = {
  stopId: string;
  shortName: string;
};

function rankStopName(normalizedName: string, normalizedQuery: string): number {
  if (normalizedName === normalizedQuery) return 0;
  if (normalizedName.startsWith(normalizedQuery)) return 1;
  if (normalizedName.includes(` ${normalizedQuery}`)) return 2;
  return 3;
}

export async function GET(request: NextRequest) {
  const rl = checkRateLimit(request, "zditm-search", 120, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Zbyt wiele zapytań. Spróbuj ponownie za chwilę." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  const rawQuery = request.nextUrl.searchParams.get("q");
  if (rawQuery && rawQuery.trim().length > 100) {
    return NextResponse.json({ results: [], error: "Zapytanie jest zbyt długie." }, { status: 400 });
  }
  const query = sanitizeTextInput(rawQuery, 100);
  const mode = request.nextUrl.searchParams.get("mode");
  if (!query) return NextResponse.json({ results: [] });

  try {
    const [feed, railFeedId] = await Promise.all([
      db.transitFeed.findUnique({
        where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
        select: { id: true },
      }),
      getRailFeedIdCached(),
    ]);
    if (!feed) return NextResponse.json({ results: [] });

    const normQuery = normalizePolishSearch(query);
    const queryTokens = normQuery.split(/\s+/).filter(Boolean).slice(0, 8);

    // Tryb planera: czyste, ujednolicone nazwy zespołów przystankowych ZDiTM + stacji kolejowych PKP/SKM.
    if (mode === "planner") {
      const [zditmStops, railStops] = await Promise.all([
        getStopsSearchIndex(feed.id),
        railFeedId ? getStopsSearchIndex(railFeedId) : Promise.resolve<CachedStopEntry[]>([]),
      ]);
      const inferStopMunicipality = (name: string): string => {
        const lower = name.toLocaleLowerCase("pl-PL");
        if (lower.startsWith("police")) return "Police";
        if (lower.startsWith("mierzyn")) return "Mierzyn · gm. Dobra";
        if (lower.startsWith("dobra")) return "Dobra";
        if (lower.startsWith("bezrzecze")) return "Bezrzecze · gm. Dobra";
        if (lower.startsWith("wołczkowo") || lower.startsWith("wolczkowo")) return "Wołczkowo · gm. Dobra";
        if (lower.startsWith("przecław") || lower.startsWith("przeclaw")) return "Przecław · gm. Kołbaskowo";
        if (lower.startsWith("warzymice")) return "Warzymice · gm. Kołbaskowo";
        if (lower.startsWith("kołbaskowo") || lower.startsWith("kolbaskowo")) return "Kołbaskowo";
        if (lower.startsWith("tanowo")) return "Tanowo · gm. Police";
        if (lower.startsWith("pilchowo")) return "Pilchowo · gm. Police";
        if (lower.startsWith("radziszewo")) return "Radziszewo";
        return "Szczecin";
      };

      type PlannerGroup = {
        name: string;
        normalized: string;
        count: number;
        lat: number;
        lon: number;
        isRail: boolean;
      };

      const grouped = new Map<string, PlannerGroup>();
      const addStopsToGroup = (list: CachedStopEntry[], isRail: boolean) => {
        for (const stop of list) {
          if (!queryTokens.every((token) => stop.normalized.includes(token))) continue;
          const key = `${isRail ? "rail" : "zditm"}:${stop.name.trim().toLocaleLowerCase("pl-PL")}`;
          const existing = grouped.get(key);
          if (existing) {
            existing.count += 1;
          } else {
            grouped.set(key, {
              name: stop.name.trim(),
              normalized: stop.normalized,
              count: 1,
              lat: stop.latitude,
              lon: stop.longitude,
              isRail,
            });
          }
        }
      };

      addStopsToGroup(zditmStops, false);
      addStopsToGroup(railStops, true);

      const sortedGroups = Array.from(grouped.values())
        .sort((a, b) => {
          const rankDiff = rankStopName(a.normalized, normQuery) - rankStopName(b.normalized, normQuery);
          if (rankDiff !== 0) return rankDiff;
          if (a.isRail !== b.isRail) return a.isRail ? 1 : -1;
          if (b.count !== a.count) return b.count - a.count;
          return a.name.localeCompare(b.name, "pl-PL");
        })
        .slice(0, 7);

      return NextResponse.json({
        results: sortedGroups.map((group) => {
          if (group.isRail) {
            return {
              type: "stop-group" as const,
              isRail: true,
              label: group.name,
              subtitle: "Stacja kolejowa · Polregio / SKM / PKP IC",
              stopName: group.name,
              stopCount: group.count,
              latitude: group.lat,
              longitude: group.lon,
            };
          }
          const muni = inferStopMunicipality(group.name);
          const polesLabel =
            group.count === 1 ? "1 stanowisko" : group.count < 5 ? `${group.count} stanowiska` : `${group.count} stanowisk`;
          return {
            type: "stop-group" as const,
            isRail: false,
            label: group.name,
            subtitle: `${muni} · przystanek ZDiTM (${polesLabel})`,
            stopName: group.name,
            stopCount: group.count,
            latitude: group.lat,
            longitude: group.lon,
          };
        }),
      });
    }

    // Tryb ogólnej wyszukiwarki w nagłówku:
    // - linie (np. 8, B, 75, także z prefiksem „linia 66” / „autobus 904”),
    // - ujednolicone przystanki ZDiTM i stacje kolejowe PKP/SKM,
    // - oraz bezpośrednie wyszukiwanie po 4-5-cyfrowym numerze konkretnego słupka (np. 85054).
    const strippedLineQuery = query
      .replace(/^(?:linia|linie|autobus|tramwaj|bus|nr\.?)\s+/i, "")
      .trim();
    const lineSearchTerm = strippedLineQuery || query;
    const isSingleLineQuery = lineSearchTerm.length === 1 && /^[a-z0-9]$/i.test(lineSearchTerm);
    const isPoleCodeQuery = /^\d{4,5}$/.test(query);

    const [zditmStops, railStops, routes] = await Promise.all([
      isSingleLineQuery ? Promise.resolve<CachedStopEntry[]>([]) : getStopsSearchIndex(feed.id),
      isSingleLineQuery || isPoleCodeQuery || !railFeedId
        ? Promise.resolve<CachedStopEntry[]>([])
        : getStopsSearchIndex(railFeedId),
      isPoleCodeQuery
        ? Promise.resolve([])
        : db.route.findMany({
            where: {
              feedId: feed.id,
              shortName: isSingleLineQuery
                ? { equals: lineSearchTerm, mode: "insensitive" }
                : { contains: lineSearchTerm, mode: "insensitive" },
            },
            select: { shortName: true, mode: true },
            orderBy: { shortName: "asc" },
            take: 20,
          }),
    ]);
    const allStops = [...zditmStops, ...railStops];

    const uniqueLines = Array.from(new Map(routes.map((route) => [route.shortName, route])).values())
      .sort((a, b) => {
        const exactA = a.shortName.toLowerCase() === lineSearchTerm.toLowerCase() ? 0 : 1;
        const exactB = b.shortName.toLowerCase() === lineSearchTerm.toLowerCase() ? 0 : 1;
        return exactA - exactB || a.shortName.localeCompare(b.shortName, "pl-PL", { numeric: true });
      })
      .slice(0, 5);

    // Jeśli użytkownik wpisał dokładny 4-5 cyfrowy kod stanowiska (np. 85054), zwróć ten konkretny słupek
    if (isPoleCodeQuery) {
      const matchedPoles = allStops
        .filter((stop) => stop.externalId.includes(query))
        .sort((a, b) => a.externalId.localeCompare(b.externalId))
        .slice(0, 6);

      const poleLines = matchedPoles.length
        ? await db.$queryRaw<StopLineRow[]>`
            SELECT DISTINCT st."stopId", r."shortName"
            FROM "StopTime" st
            JOIN "Trip" t ON t."id" = st."tripId"
            JOIN "Route" r ON r."id" = t."routeId"
            WHERE st."stopId" IN (${Prisma.join(matchedPoles.map((s) => s.id))})
              AND st."pickupAllowed" = true
          `
        : [];

      const linesByStop = new Map<string, string[]>();
      for (const row of poleLines) {
        let list = linesByStop.get(row.stopId);
        if (!list) {
          list = [];
          linesByStop.set(row.stopId, list);
        }
        list.push(row.shortName);
      }

      return NextResponse.json({
        results: matchedPoles.map((stop) => {
          const lines = (linesByStop.get(stop.id) ?? []).sort((a, b) => a.localeCompare(b, "pl", { numeric: true }));
          return {
            type: "stop" as const,
            label: stop.name,
            detail: lines.length
              ? `stan. ${stop.externalId} · linie ${lines.slice(0, 6).join(", ")}${lines.length > 6 ? "…" : ""}`
              : `stan. ${stop.externalId}`,
            href: `/przystanek/${encodeURIComponent(stop.externalId)}`,
          };
        }),
      });
    }

    // Normalne wyszukiwanie nazwy przystanku/stacji: grupujemy osobno ZDiTM i kolej w JEDEN czytelny wynik!
    const groupedStops = new Map<
      string,
      { name: string; normalized: string; isRail: boolean; stops: CachedStopEntry[] }
    >();

    for (const stop of allStops) {
      if (!queryTokens.every((token) => stop.normalized.includes(token))) continue;
      const isRail = isRailStopId(stop.externalId);
      const key = `${isRail ? "rail" : "zditm"}:${stop.name.trim().toLocaleLowerCase("pl-PL")}`;
      let entry = groupedStops.get(key);
      if (!entry) {
        entry = { name: stop.name.trim(), normalized: stop.normalized, isRail, stops: [] };
        groupedStops.set(key, entry);
      }
      entry.stops.push(stop);
    }

    const topGroups = Array.from(groupedStops.values())
      .sort((a, b) => {
        const rankDiff = rankStopName(a.normalized, normQuery) - rankStopName(b.normalized, normQuery);
        if (rankDiff !== 0) return rankDiff;
        if (b.stops.length !== a.stops.length) return b.stops.length - a.stops.length;
        return a.name.localeCompare(b.name, "pl-PL");
      })
      .slice(0, 7);

    const allMatchedStopIds = topGroups.flatMap((g) => g.stops.map((s) => s.id));
    const groupLinesRows = allMatchedStopIds.length
      ? await db.$queryRaw<StopLineRow[]>`
          SELECT DISTINCT st."stopId", r."shortName"
          FROM "StopTime" st
          JOIN "Trip" t ON t."id" = st."tripId"
          JOIN "Route" r ON r."id" = t."routeId"
          WHERE st."stopId" IN (${Prisma.join(allMatchedStopIds)})
            AND st."pickupAllowed" = true
        `
      : [];

    const linesByStopId = new Map<string, Set<string>>();
    for (const row of groupLinesRows) {
      let set = linesByStopId.get(row.stopId);
      if (!set) {
        set = new Set();
        linesByStopId.set(row.stopId, set);
      }
      set.add(row.shortName);
    }

    const stopResults = topGroups.map((group) => {
      // Wybierz najbardziej aktywny słupek jako główny ID (preferując realny peron zamiast _FALLBACK)
      const sortedPoles = [...group.stops].sort((a, b) => {
        const fbA = a.externalId.includes("_FALLBACK") ? 1 : 0;
        const fbB = b.externalId.includes("_FALLBACK") ? 1 : 0;
        if (fbA !== fbB) return fbA - fbB;
        const countA = linesByStopId.get(a.id)?.size ?? 0;
        const countB = linesByStopId.get(b.id)?.size ?? 0;
        if (countB !== countA) return countB - countA;
        return a.externalId.localeCompare(b.externalId);
      });
      const mainPole = sortedPoles[0];
      const allLines = new Set<string>();
      for (const s of group.stops) {
        for (const l of linesByStopId.get(s.id) ?? []) allLines.add(l);
      }
      const sortedLines = [...allLines].sort((a, b) => a.localeCompare(b, "pl", { numeric: true }));
      const polesCount = group.stops.length;
      const polesText = group.isRail
        ? "Stacja kolejowa"
        : polesCount === 1
          ? `stan. ${mainPole.externalId}`
          : polesCount < 5
            ? `${polesCount} stanowiska`
            : `${polesCount} stanowisk`;
      const linesPreview = sortedLines.length
        ? ` · ${group.isRail ? "pociągi" : "linie"} ${sortedLines.slice(0, 6).join(", ")}${sortedLines.length > 6 ? "…" : ""}`
        : "";

      return {
        type: "stop" as const,
        label: group.name,
        detail: `${polesText}${linesPreview}`,
        href:
          polesCount > 1
            ? `/przystanek/${encodeURIComponent(mainPole.externalId)}?scope=all`
            : `/przystanek/${encodeURIComponent(mainPole.externalId)}`,
      };
    });

    const linesMetaCache = peekLinesMetaCache() ?? undefined;

    return NextResponse.json({
      results: [
        ...uniqueLines.map((route) => {
          const onDemand = isOnDemandLine(route.shortName, linesMetaCache);
          const modeLabel = formatTransitMode(route.mode, false);
          return {
            type: "line" as const,
            label: `Linia ${route.shortName}`,
            detail: onDemand ? `${modeLabel} · na żądanie` : modeLabel,
            href: `/linia/${encodeURIComponent(route.shortName)}`,
          };
        }),
        ...stopResults,
      ],
    });
  } catch {
    return NextResponse.json({ error: "Nie udało się wyszukać połączeń ZDiTM." }, { status: 502 });
  }
}
