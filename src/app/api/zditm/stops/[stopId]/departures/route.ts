import { NextRequest, NextResponse } from "next/server";

import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { sanitizeTextInput } from "@/lib/security";
import { isRailStopId, polishRailConfig } from "@/lib/rail/config";
import { getRailRealtimeTripUpdates, getRailTripRealtimeUpdate } from "@/lib/rail/realtime";
import { getServiceAlerts, matchServiceAlerts } from "@/lib/zditm/alerts";
import { triggerZditmAutoSyncIfStale } from "@/lib/zditm/auto-sync";
import { zditm } from "@/lib/zditm/config";
import { getRealtimeTripUpdates, resolveStopRealtime } from "@/lib/zditm/realtime";
import { getActiveServiceIds } from "@/lib/zditm/schedule";
import { formatGtfsTime, shiftDateKey, warsawClock, warsawMidnightUnix } from "@/lib/zditm/service-date";
import { getLiveVehicles, indexVehiclesByTripId } from "@/lib/zditm/vehicles";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ stopId: string }> };

// Bufor wsteczny, żeby opóźnione pojazdy nie znikały z tablicy zanim przyjadą (30 min ZDiTM, 3 h kolej PKP PLK).
const ZDITM_LATE_LOOKBACK_SECONDS = 30 * 60;
const RAIL_LATE_LOOKBACK_SECONDS = 180 * 60;
const ZDITM_NIGHT_OVERFLOW_CUTOFF_SECONDS = 4 * 3600;
// Pociągi dalekobieżne (IC/TLK) ruszające poprzedniego wieczoru mogą mieć czasy GTFS aż do ~35:00 (11:00 rano).
const RAIL_NIGHT_OVERFLOW_CUTOFF_SECONDS = 12 * 3600;

export async function GET(request: NextRequest, { params }: RouteContext) {
  const rl = checkRateLimit(request, "zditm-stop-departures", 120, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Zbyt wiele zapytań. Spróbuj ponownie za chwilę." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  try {
    const { stopId: rawExternalId } = await params;
    let externalId = rawExternalId;
    try {
      externalId = decodeURIComponent(rawExternalId);
    } catch {
      externalId = rawExternalId;
    }
    externalId = sanitizeTextInput(externalId, 120);
    if (!externalId) {
      return NextResponse.json({ error: "Nieprawidłowy identyfikator przystanku." }, { status: 400 });
    }
    const isRail = isRailStopId(externalId);
    const lineFilter = sanitizeTextInput(request.nextUrl.searchParams.get("line"), 32) || null;
    const requestedScope = request.nextUrl.searchParams.get("scope") === "all" ? "all" : "single";
    const clock = warsawClock();
    const nowSec = clock.secondsSinceMidnight;

    const feed = await db.transitFeed.findUnique({
      where: {
        provider_city: isRail
          ? { provider: polishRailConfig.provider, city: polishRailConfig.region }
          : { provider: zditm.agency, city: "Szczecin" },
      },
      select: { id: true, validUntil: true },
    });
    if (!feed) {
      if (!isRail) triggerZditmAutoSyncIfStale();
      return NextResponse.json(
        { error: isRail ? "Dane kolejowe nie zostały jeszcze zaimportowane." : "Dane ZDiTM nie zostały jeszcze zaimportowane." },
        { status: 503 },
      );
    }
    if (!isRail && feed.validUntil && feed.validUntil < clock.date) {
      triggerZditmAutoSyncIfStale();
    }

    const nightCutoff = isRail ? RAIL_NIGHT_OVERFLOW_CUTOFF_SECONDS : ZDITM_NIGHT_OVERFLOW_CUTOFF_SECONDS;
    const lookbackSec = isRail ? RAIL_LATE_LOOKBACK_SECONDS : ZDITM_LATE_LOOKBACK_SECONDS;
    const includePreviousDayOvernight = nowSec < nightCutoff;
    const previousDay = includePreviousDayOvernight ? shiftDateKey(clock.dateKey, -1) : null;
    const nextDay = shiftDateKey(clock.dateKey, 1);

    const [stop, activeServiceIds, prevActiveServiceIds, nextActiveServiceIds] = await Promise.all([
      db.stop.findUnique({
        where: { feedId_externalId: { feedId: feed.id, externalId } },
        select: { id: true, externalId: true, name: true, latitude: true, longitude: true, parentExternalId: true },
      }),
      getActiveServiceIds(feed.id, clock.date, clock.weekday),
      previousDay ? getActiveServiceIds(feed.id, previousDay.date, previousDay.weekday) : Promise.resolve(new Set<string>()),
      getActiveServiceIds(feed.id, nextDay.date, nextDay.weekday),
    ]);
    if (!stop) return NextResponse.json({ error: "Nie znaleziono przystanku." }, { status: 404 });

    // Pobierz wszystkie stanowiska (słupki/perony) tego samego zespołu przystankowego / stacji
    const siblingStops = await db.stop.findMany({
      where: { feedId: feed.id, name: { equals: stop.name, mode: "insensitive" } },
      select: { id: true, externalId: true, name: true, latitude: true, longitude: true, parentExternalId: true },
      orderBy: { externalId: "asc" },
    });
    const siblingIds = siblingStops.map((s) => s.id);
    const platformServiceIds = new Set([...activeServiceIds, ...nextActiveServiceIds]);

    const siblingRouteMeta = siblingIds.length
      ? await db.$queryRaw<{ stopId: string; shortName: string; mode: string; headsign: string | null }[]>`
          SELECT DISTINCT st."stopId", r."shortName", r."mode"::text AS "mode", t."headsign"
          FROM "StopTime" st
          JOIN "Trip" t ON t."id" = st."tripId"
          JOIN "Route" r ON r."id" = t."routeId"
          WHERE st."stopId" IN (${Prisma.join(siblingIds)})
            AND st."pickupAllowed" = true
            AND t."feedId" = ${feed.id}
            ${platformServiceIds.size ? Prisma.sql`AND t."serviceId" IN (${Prisma.join([...platformServiceIds])})` : Prisma.empty}
        `
      : [];

    // Fallback na święta/weekendy: jeśli któreś stanowisko jest obsługiwane wyłącznie przez linie
    // niekursujące dziś i jutro (np. 66, 904), dociągnij pełną listę jego linii z rozkładu,
    // żeby przystanek nie wyglądał jak pusty!
    const stopsWithActiveLines = new Set(siblingRouteMeta.map((row) => row.stopId));
    const missingLineStopIds = siblingIds.filter((id) => !stopsWithActiveLines.has(id));
    if (missingLineStopIds.length > 0 && platformServiceIds.size > 0) {
      const fallbackMeta = await db.$queryRaw<
        { stopId: string; shortName: string; mode: string; headsign: string | null }[]
      >`
        SELECT DISTINCT st."stopId", r."shortName", r."mode"::text AS "mode", t."headsign"
        FROM "StopTime" st
        JOIN "Trip" t ON t."id" = st."tripId"
        JOIN "Route" r ON r."id" = t."routeId"
        WHERE st."stopId" IN (${Prisma.join(missingLineStopIds)})
          AND st."pickupAllowed" = true
          AND t."feedId" = ${feed.id}
      `;
      siblingRouteMeta.push(...fallbackMeta);
    }

    const linesByStopId = new Map<string, Map<string, string>>();
    const headsignsByStopId = new Map<string, Set<string>>();
    for (const row of siblingRouteMeta) {
      let lineMap = linesByStopId.get(row.stopId);
      if (!lineMap) {
        lineMap = new Map();
        linesByStopId.set(row.stopId, lineMap);
      }
      lineMap.set(row.shortName, row.mode);
      if (row.headsign) {
        let hs = headsignsByStopId.get(row.stopId);
        if (!hs) {
          hs = new Set();
          headsignsByStopId.set(row.stopId, hs);
        }
        hs.add(row.headsign);
      }
    }

    const platforms = siblingStops.map((s) => {
      const lMap = linesByStopId.get(s.id);
      const lines = lMap
        ? [...lMap.entries()]
            .map(([line, mode]) => ({ line, mode }))
            .sort((a, b) => a.line.localeCompare(b.line, "pl", { numeric: true }))
        : [];
      const headsigns = [...(headsignsByStopId.get(s.id) ?? [])].slice(0, 4);
      return {
        externalId: s.externalId,
        platformCode: s.parentExternalId,
        name: s.name,
        lat: Number(s.latitude),
        lon: Number(s.longitude),
        isCurrent: s.externalId === stop.externalId,
        lines,
        headsigns,
      };
    });

    const isAllScope = requestedScope === "all" && siblingIds.length > 1;
    const targetStopIds = isAllScope ? siblingIds : [stop.id];

    const availableLines = isAllScope
      ? Array.from(
          new Map(
            platforms.flatMap((p) => p.lines).map((item) => [item.line, item]),
          ).values(),
        ).sort((a, b) => a.line.localeCompare(b.line, "pl", { numeric: true }))
      : (platforms.find((p) => p.isCurrent)?.lines ?? []);

    const todayMinSeconds = Math.max(0, nowSec - lookbackSec);
    const prevMinSeconds = 86_400 + nowSec - lookbackSec;
    const routeWhere = lineFilter
      ? { route: { feedId: feed.id, shortName: { equals: lineFilter, mode: "insensitive" as const } } }
      : {};

    const selectDeparture = {
      sequence: true,
      departureSeconds: true,
      stop: { select: { externalId: true, parentExternalId: true } },
      trip: { select: { headsign: true, externalId: true, route: { select: { externalId: true, shortName: true, mode: true } } } },
    };

    // Pobierz kroczące najbliższe 24h od TERAZ (wczorajsze nocne + reszta dziś + jutro do now+24h)
    const [todayRows, prevOvernightRows, nextDayRows, realtimeSnapshot, vehiclesSnapshot, alertsSnapshot] = await Promise.all([
      activeServiceIds.size
        ? db.stopTime.findMany({
            where: {
              stopId: { in: targetStopIds },
              pickupAllowed: true,
              departureSeconds: { gte: todayMinSeconds },
              trip: { feedId: feed.id, serviceId: { in: [...activeServiceIds] }, ...routeWhere },
            },
            select: selectDeparture,
            orderBy: { departureSeconds: "asc" },
            take: isRail ? (isAllScope ? 160 : 70) : isAllScope ? 90 : 45,
          })
        : Promise.resolve([]),
      previousDay && prevActiveServiceIds.size
        ? db.stopTime.findMany({
            where: {
              stopId: { in: targetStopIds },
              pickupAllowed: true,
              departureSeconds: { gte: prevMinSeconds },
              trip: { feedId: feed.id, serviceId: { in: [...prevActiveServiceIds] }, ...routeWhere },
            },
            select: selectDeparture,
            orderBy: { departureSeconds: "asc" },
            take: isRail ? (isAllScope ? 60 : 30) : isAllScope ? 40 : 20,
          })
        : Promise.resolve([]),
      nextActiveServiceIds.size
        ? db.stopTime.findMany({
            where: {
              stopId: { in: targetStopIds },
              pickupAllowed: true,
              departureSeconds: { lte: nowSec + 3600 },
              trip: { feedId: feed.id, serviceId: { in: [...nextActiveServiceIds] }, ...routeWhere },
            },
            select: selectDeparture,
            orderBy: { departureSeconds: "asc" },
            take: isRail ? (isAllScope ? 90 : 40) : isAllScope ? 60 : 25,
          })
        : Promise.resolve([]),
      isRail ? getRailRealtimeTripUpdates().catch(() => null) : getRealtimeTripUpdates().catch(() => null),
      isRail ? Promise.resolve(null) : getLiveVehicles().catch(() => null),
      isRail ? Promise.resolve(null) : getServiceAlerts().catch(() => null),
    ]);

    const vehiclesByTripId = indexVehiclesByTripId(vehiclesSnapshot);
    const todayMidnightUnix = warsawMidnightUnix(clock.dateKey);
    const todayDateCompact = clock.dateKey.replace(/-/g, "");
    const nextDateCompact = nextDay.dateKey.replace(/-/g, "");
    const prevDateCompact = previousDay ? previousDay.dateKey.replace(/-/g, "") : "";

    const combinedRows = [
      ...prevOvernightRows.map((row) => ({
        ...row,
        dayOffsetSeconds: -86_400,
        allowRealtime: true,
        dateCompact: prevDateCompact,
        midnightUnix: previousDay ? warsawMidnightUnix(previousDay.dateKey) : todayMidnightUnix - 86_400,
      })),
      ...todayRows.map((row) => ({
        ...row,
        dayOffsetSeconds: 0,
        allowRealtime: true,
        dateCompact: todayDateCompact,
        midnightUnix: todayMidnightUnix,
      })),
      ...nextDayRows.map((row) => ({
        ...row,
        dayOffsetSeconds: 86_400,
        allowRealtime: nowSec >= 22 * 3600,
        dateCompact: nextDateCompact,
        midnightUnix: warsawMidnightUnix(nextDay.dateKey),
      })),
    ];

    const seenKeys = new Set<string>();
    const departures = combinedRows
      .flatMap((departure) => {
        if (departure.departureSeconds === null) return [];
        const normalizedScheduledSeconds = departure.departureSeconds + departure.dayOffsetSeconds;
        const tripUpdate = departure.allowRealtime
          ? isRail
            ? getRailTripRealtimeUpdate(realtimeSnapshot?.updates, departure.trip.externalId, departure.dateCompact)
            : (realtimeSnapshot?.updates.get(`${departure.trip.externalId}:${departure.dateCompact}`) ??
              realtimeSnapshot?.updates.get(departure.trip.externalId))
          : undefined;
        const schedUnix = departure.midnightUnix + departure.departureSeconds;
        const { delaySeconds: rtDelaySeconds, cancelled } = resolveStopRealtime(
          tripUpdate,
          departure.sequence,
          isRail ? schedUnix : undefined,
          "departure",
        );
        const liveVehicle =
          !isRail && departure.allowRealtime ? (vehiclesByTripId.get(departure.trip.externalId) ?? null) : null;
        // Dla ZDiTM czas na żywo pokazujemy wyłącznie, gdy pojazd nadaje z radaru GPS;
        // dla kolei opóźnienia pochodzą bezpośrednio z oficjalnego feedu PKP PLK GTFS-RT.
        const hasLiveRadar = isRail || !vehiclesSnapshot || liveVehicle !== null;
        const delaySeconds = !hasLiveRadar ? null : (rtDelaySeconds ?? liveVehicle?.delaySeconds ?? null);
        const actualSeconds = delaySeconds === null ? null : normalizedScheduledSeconds + delaySeconds;
        const effectiveSeconds = actualSeconds ?? normalizedScheduledSeconds;

        // Odfiltruj kursy, które już faktycznie odjechały oraz te poza oknem 24h od teraz
        if (effectiveSeconds < nowSec || effectiveSeconds > nowSec + 86_400) return [];

        const dedupKey = `${departure.stop.externalId}:${departure.trip.externalId}:${normalizedScheduledSeconds}`;
        if (seenKeys.has(dedupKey)) return [];
        seenKeys.add(dedupKey);

        return [{
          sortSeconds: effectiveSeconds,
          item: {
            platformId: departure.stop.externalId,
            platformCode: departure.stop.parentExternalId,
            scheduledTime: formatGtfsTime(normalizedScheduledSeconds),
            scheduledSeconds: normalizedScheduledSeconds,
            effectiveSeconds,
            isNextDay: effectiveSeconds >= 86_400,
            actualTime: actualSeconds === null ? null : formatGtfsTime(actualSeconds),
            delayMinutes: delaySeconds === null ? null : Math.round(delaySeconds / 60),
            cancelled,
            line: departure.trip.route.shortName,
            mode: departure.trip.route.mode,
            headsign: departure.trip.headsign,
            tripId: departure.trip.externalId,
            vehicleInfo: liveVehicle,
          },
        }];
      })
      .sort((a, b) => a.sortSeconds - b.sortSeconds)
      .slice(0, isRail && isAllScope ? 40 : isAllScope ? 25 : 20)
      .map((entry) => entry.item);

    const stopAlerts = alertsSnapshot
      ? matchServiceAlerts(alertsSnapshot.alerts, {
          stopExternalIds: isAllScope ? platforms.map((p) => p.externalId) : [stop.externalId],
          routeExternalIds: combinedRows.map((row) => row.trip.route.externalId),
          lineNumbers: combinedRows.map((row) => row.trip.route.shortName),
        }).map((alert) => ({
          id: alert.id,
          header: alert.header,
          description: alert.description,
          effectLabel: alert.effectLabel,
          severity: alert.severity,
          url: alert.url,
        }))
      : [];

    return NextResponse.json(
      {
        source: isRail ? polishRailConfig.provider : zditm.agency,
        isRail,
        stop: { id: stop.externalId, name: stop.name, platformCode: stop.parentExternalId },
        scope: isAllScope ? "all" : "single",
        platforms,
        availableLines,
        selectedLine: lineFilter,
        nowSeconds: nowSec,
        generatedAt: new Date().toISOString(),
        realtimeFetchedAt: realtimeSnapshot?.fetchedAt ?? null,
        realtimeAvailable: realtimeSnapshot !== null,
        alerts: stopAlerts,
        departures,
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch {
    return NextResponse.json({ error: "Nie udało się pobrać odjazdów przystanku." }, { status: 502 });
  }
}
