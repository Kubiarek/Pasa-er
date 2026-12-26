import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { sanitizeTextInput } from "@/lib/security";
import { getServiceAlerts, matchServiceAlerts } from "@/lib/zditm/alerts";
import { triggerZditmAutoSyncIfStale } from "@/lib/zditm/auto-sync";
import { zditm } from "@/lib/zditm/config";
import {
  getLinesMeta,
  isOnDemandLine,
  ZDITM_ON_DEMAND_LEAD_MINUTES,
  ZDITM_ON_DEMAND_PHONE,
} from "@/lib/zditm/lines-meta";
import { getRealtimeTripUpdates, resolveStopRealtime } from "@/lib/zditm/realtime";
import { findNextOperatingDayForServices, getActiveServiceIds } from "@/lib/zditm/schedule";
import { formatGtfsTime, shiftDateKey, warsawClock } from "@/lib/zditm/service-date";
import { getLiveVehicles, indexVehiclesByTripId } from "@/lib/zditm/vehicles";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ line: string }> };

const LATE_LOOKBACK_SECONDS = 30 * 60;
const NIGHT_OVERFLOW_CUTOFF_SECONDS = 4 * 3600;

export async function GET(request: NextRequest, { params }: RouteContext) {
  const rl = checkRateLimit(request, "zditm-line-departures", 120, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Zbyt wiele zapytań. Spróbuj ponownie za chwilę." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  try {
    const { line: rawLine } = await params;
    let decodedLine = rawLine;
    try {
      decodedLine = decodeURIComponent(rawLine);
    } catch {
      decodedLine = rawLine;
    }
    const line = sanitizeTextInput(decodedLine, 32);
    if (!line) {
      return NextResponse.json({ error: "Nieprawidłowy numer linii." }, { status: 400 });
    }
    const requestedTripId = sanitizeTextInput(request.nextUrl.searchParams.get("trip"), 128) || null;
    const requestedStopId = sanitizeTextInput(request.nextUrl.searchParams.get("stop"), 120) || null;
    const clock = warsawClock();

    const feed = await db.transitFeed.findUnique({
      where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
      select: { id: true, validUntil: true },
    });
    if (!feed) {
      triggerZditmAutoSyncIfStale();
      return NextResponse.json({ error: "Dane ZDiTM nie zostały jeszcze zaimportowane." }, { status: 503 });
    }
    if (feed.validUntil && feed.validUntil < clock.date) {
      triggerZditmAutoSyncIfStale();
    }

    const includePreviousDayOvernight = clock.secondsSinceMidnight < NIGHT_OVERFLOW_CUTOFF_SECONDS;
    const previousDay = includePreviousDayOvernight ? shiftDateKey(clock.dateKey, -1) : null;
    const nextDay = shiftDateKey(clock.dateKey, 1);

    const [route, activeServiceIds, prevActiveServiceIds, nextActiveServiceIds, alertsSnapshot, linesMeta] =
      await Promise.all([
        db.route.findFirst({
          where: { feedId: feed.id, shortName: { equals: line, mode: "insensitive" } },
          select: { externalId: true, shortName: true, mode: true, color: true },
        }),
        getActiveServiceIds(feed.id, clock.date, clock.weekday),
        previousDay
          ? getActiveServiceIds(feed.id, previousDay.date, previousDay.weekday)
          : Promise.resolve(new Set<string>()),
        getActiveServiceIds(feed.id, nextDay.date, nextDay.weekday),
        getServiceAlerts().catch(() => null),
        getLinesMeta(),
      ]);
    if (!route) return NextResponse.json({ error: "Nie znaleziono linii." }, { status: 404 });

    const canonicalLine = route.shortName;
    const onDemand = isOnDemandLine(route.shortName, linesMeta);
    const variantServiceIds = new Set([...activeServiceIds, ...prevActiveServiceIds, ...nextActiveServiceIds]);

    const activeTrips = variantServiceIds.size
      ? await db.trip.findMany({
          where: {
            feedId: feed.id,
            route: { feedId: feed.id, shortName: canonicalLine },
            serviceId: { in: [...variantServiceIds] },
          },
          select: { externalId: true, headsign: true, directionId: true, shapeExternalId: true, serviceId: true },
          orderBy: { externalId: "asc" },
          take: 2_000,
        })
      : [];

    const operatingToday = activeTrips.some(
      (trip) => activeServiceIds.has(trip.serviceId) || prevActiveServiceIds.has(trip.serviceId),
    );
    const operatingIn24h = activeTrips.length > 0;

    // Gdy linia nie kursuje dziś ani jutro (np. linia 66 lub 904 w święta/weekend),
    // NIE zwracaj błędu 404 — pokaż jej pełną trasę, mapę, przystanki i najbliższy dzień kursowania!
    let candidateTrips = activeTrips;
    let nextOperatingDay: Awaited<ReturnType<typeof findNextOperatingDayForServices>> = null;

    if (!operatingIn24h) {
      const allLineTrips = await db.trip.findMany({
        where: { feedId: feed.id, route: { feedId: feed.id, shortName: canonicalLine } },
        select: { externalId: true, headsign: true, directionId: true, shapeExternalId: true, serviceId: true },
        orderBy: { externalId: "asc" },
        take: 2_000,
      });
      candidateTrips = allLineTrips;

      if (allLineTrips.length > 0) {
        const allServiceIds = new Set(allLineTrips.map((t) => t.serviceId));
        nextOperatingDay = await findNextOperatingDayForServices(feed.id, allServiceIds, clock.dateKey, 2, 14);
      }
    }

    const variants = Array.from(
      new Map(
        candidateTrips.map((trip) => [
          `${trip.directionId ?? "x"}-${trip.headsign ?? "x"}-${trip.shapeExternalId ?? "x"}`,
          trip,
        ]),
      ).values(),
    );
    const selectedVariant = variants.find((variant) => variant.externalId === requestedTripId) ?? variants[0] ?? null;

    // Przypadek brzegowy: linia figuruje w routes.txt, ale aktualny feed GTFS nie zawiera żadnych jej kursów (np. zawieszona / sezonowa)
    if (!selectedVariant) {
      const lineAlerts = alertsSnapshot
        ? matchServiceAlerts(alertsSnapshot.alerts, {
            routeExternalIds: [route.externalId],
            lineNumbers: [route.shortName],
            stopExternalIds: [],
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
          source: zditm.agency,
          generatedAt: new Date().toISOString(),
          realtimeFetchedAt: null,
          realtimeAvailable: false,
          line: route.shortName,
          mode: route.mode,
          color: route.color,
          operatingToday: false,
          operatingIn24h: false,
          noTripsInFeed: true,
          nextOperatingDate: null,
          nextOperatingLabel: null,
          departuresDateLabel: null,
          onDemand: onDemand
            ? { phone: ZDITM_ON_DEMAND_PHONE, leadMinutes: ZDITM_ON_DEMAND_LEAD_MINUTES }
            : null,
          alerts: lineAlerts,
          variants: [],
          selectedVariant: null,
          stops: [],
          selectedStop: null,
          departures: [],
        },
        { headers: { "Cache-Control": "no-store, max-age=0" } },
      );
    }

    const routeStops = await db.stopTime.findMany({
      where: { trip: { feedId: feed.id, externalId: selectedVariant.externalId } },
      select: {
        sequence: true,
        stop: { select: { id: true, externalId: true, name: true, latitude: true, longitude: true } },
      },
      orderBy: { sequence: "asc" },
    });

    const selectedStopEntry = requestedStopId
      ? routeStops.find(({ stop }) => stop.externalId === requestedStopId)
      : null;
    const selectedDbStopId = selectedStopEntry?.stop.id ?? null;

    const todayMinSeconds = Math.max(0, clock.secondsSinceMidnight - LATE_LOOKBACK_SECONDS);
    const prevMinSeconds = 86_400 + clock.secondsSinceMidnight - LATE_LOOKBACK_SECONDS;

    let departures: {
      scheduledTime: string;
      effectiveSeconds: number;
      isNextDay: boolean;
      isFutureOperatingDay?: boolean;
      actualTime: string | null;
      delayMinutes: number | null;
      cancelled: boolean;
      tripId: string;
    }[] = [];
    let realtimeFetchedAt: string | null = null;
    let realtimeAvailable = false;
    let departuresDateLabel: string | null = null;

    if (selectedDbStopId && operatingIn24h) {
      const [todayDepartures, prevOvernightDepartures, nextEarlyDepartures, realtimeSnapshot, vehiclesSnapshot] =
        await Promise.all([
          activeServiceIds.size
            ? db.stopTime.findMany({
                where: {
                  stopId: selectedDbStopId,
                  pickupAllowed: true,
                  departureSeconds: { gte: todayMinSeconds },
                  trip: {
                    feedId: feed.id,
                    route: { feedId: feed.id, shortName: canonicalLine },
                    serviceId: { in: [...activeServiceIds] },
                    headsign: selectedVariant.headsign,
                    directionId: selectedVariant.directionId,
                  },
                },
                select: { sequence: true, departureSeconds: true, trip: { select: { externalId: true } } },
                orderBy: { departureSeconds: "asc" },
                take: 40,
              })
            : Promise.resolve([]),
          previousDay && prevActiveServiceIds.size
            ? db.stopTime.findMany({
                where: {
                  stopId: selectedDbStopId,
                  pickupAllowed: true,
                  departureSeconds: { gte: prevMinSeconds },
                  trip: {
                    feedId: feed.id,
                    route: { feedId: feed.id, shortName: canonicalLine },
                    serviceId: { in: [...prevActiveServiceIds] },
                    headsign: selectedVariant.headsign,
                    directionId: selectedVariant.directionId,
                  },
                },
                select: { sequence: true, departureSeconds: true, trip: { select: { externalId: true } } },
                orderBy: { departureSeconds: "asc" },
                take: 20,
              })
            : Promise.resolve([]),
          nextActiveServiceIds.size
            ? db.stopTime.findMany({
                where: {
                  stopId: selectedDbStopId,
                  pickupAllowed: true,
                  departureSeconds: { lte: clock.secondsSinceMidnight + 3600 },
                  trip: {
                    feedId: feed.id,
                    route: { feedId: feed.id, shortName: canonicalLine },
                    serviceId: { in: [...nextActiveServiceIds] },
                    headsign: selectedVariant.headsign,
                    directionId: selectedVariant.directionId,
                  },
                },
                select: { sequence: true, departureSeconds: true, trip: { select: { externalId: true } } },
                orderBy: { departureSeconds: "asc" },
                take: 25,
              })
            : Promise.resolve([]),
          getRealtimeTripUpdates().catch(() => null),
          getLiveVehicles().catch(() => null),
        ]);

      realtimeFetchedAt = realtimeSnapshot?.fetchedAt ?? null;
      realtimeAvailable = realtimeSnapshot !== null;
      const vehiclesByTripId = indexVehiclesByTripId(vehiclesSnapshot);
      const todayDateCompact = clock.dateKey.replace(/-/g, "");
      const prevDateCompact = previousDay ? previousDay.dateKey.replace(/-/g, "") : "";
      const nextDateCompact = nextDay.dateKey.replace(/-/g, "");

      const combinedDepartures = [
        ...prevOvernightDepartures.map((row) => ({
          ...row,
          dayOffsetSeconds: -86_400,
          allowRealtime: true,
          dateCompact: prevDateCompact,
        })),
        ...todayDepartures.map((row) => ({
          ...row,
          dayOffsetSeconds: 0,
          allowRealtime: true,
          dateCompact: todayDateCompact,
        })),
        ...nextEarlyDepartures.map((row) => ({
          ...row,
          dayOffsetSeconds: 86_400,
          allowRealtime: clock.secondsSinceMidnight >= 22 * 3600,
          dateCompact: nextDateCompact,
        })),
      ];

      const seenKeys = new Set<string>();
      departures = combinedDepartures
        .flatMap((departure) => {
          if (departure.departureSeconds === null) return [];
          const normalizedScheduled = departure.departureSeconds + departure.dayOffsetSeconds;
          const tripUpdate = departure.allowRealtime
            ? (realtimeSnapshot?.updates.get(`${departure.trip.externalId}:${departure.dateCompact}`) ??
              realtimeSnapshot?.updates.get(departure.trip.externalId))
            : undefined;
          const { delaySeconds: rtDelaySeconds, cancelled } = resolveStopRealtime(tripUpdate, departure.sequence);
          const liveVehicle = departure.allowRealtime
            ? (vehiclesByTripId.get(departure.trip.externalId) ?? null)
            : null;
          const hasLiveRadar = !vehiclesSnapshot || liveVehicle !== null;
          const delaySeconds = !hasLiveRadar ? null : (rtDelaySeconds ?? liveVehicle?.delaySeconds ?? null);
          const actualSeconds = delaySeconds === null ? null : normalizedScheduled + delaySeconds;
          const effectiveSeconds = actualSeconds ?? normalizedScheduled;

          if (effectiveSeconds < clock.secondsSinceMidnight || effectiveSeconds > clock.secondsSinceMidnight + 86_400) {
            return [];
          }

          const dedupKey = `${departure.trip.externalId}:${normalizedScheduled}`;
          if (seenKeys.has(dedupKey)) return [];
          seenKeys.add(dedupKey);

          return [
            {
              sortSeconds: effectiveSeconds,
              item: {
                scheduledTime: formatGtfsTime(normalizedScheduled),
                effectiveSeconds,
                isNextDay: effectiveSeconds >= 86_400,
                actualTime: actualSeconds === null ? null : formatGtfsTime(actualSeconds),
                delayMinutes: delaySeconds === null ? null : Math.round(delaySeconds / 60),
                cancelled,
                tripId: departure.trip.externalId,
              },
            },
          ];
        })
        .sort((a, b) => a.sortSeconds - b.sortSeconds)
        .slice(0, 20)
        .map((entry) => entry.item);
    } else if (selectedDbStopId && !operatingIn24h && nextOperatingDay) {
      // Linia nie kursuje dziś ani jutro — pokaż pełny rozkład z najbliższego dnia kursowania (np. poniedziałek)
      const nextOpRows = await db.stopTime.findMany({
        where: {
          stopId: selectedDbStopId,
          pickupAllowed: true,
          departureSeconds: { not: null },
          trip: {
            feedId: feed.id,
            route: { feedId: feed.id, shortName: canonicalLine },
            serviceId: { in: [...nextOperatingDay.activeServiceIds] },
            headsign: selectedVariant.headsign,
            directionId: selectedVariant.directionId,
          },
        },
        select: { departureSeconds: true, trip: { select: { externalId: true } } },
        orderBy: { departureSeconds: "asc" },
        take: 25,
      });

      const seenFuture = new Set<string>();
      departuresDateLabel = nextOperatingDay.shortLabel;
      departures = nextOpRows
        .flatMap((row) => {
          if (row.departureSeconds === null) return [];
          const key = `${row.trip.externalId}:${row.departureSeconds}`;
          if (seenFuture.has(key)) return [];
          seenFuture.add(key);
          return [
            {
              scheduledTime: formatGtfsTime(row.departureSeconds),
              effectiveSeconds: row.departureSeconds,
              isNextDay: false,
              isFutureOperatingDay: true,
              actualTime: null,
              delayMinutes: null,
              cancelled: false,
              tripId: row.trip.externalId,
            },
          ];
        })
        .slice(0, 20);
    }

    const lineAlerts = alertsSnapshot
      ? matchServiceAlerts(alertsSnapshot.alerts, {
          routeExternalIds: [route.externalId],
          lineNumbers: [route.shortName],
          stopExternalIds: selectedStopEntry ? [selectedStopEntry.stop.externalId] : [],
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
        source: zditm.agency,
        generatedAt: new Date().toISOString(),
        realtimeFetchedAt,
        realtimeAvailable,
        line: route.shortName,
        mode: route.mode,
        color: route.color,
        operatingToday,
        operatingIn24h,
        noTripsInFeed: false,
        nextOperatingDate: nextOperatingDay?.dateKey ?? null,
        nextOperatingLabel: nextOperatingDay?.label ?? null,
        departuresDateLabel,
        onDemand: onDemand
          ? { phone: ZDITM_ON_DEMAND_PHONE, leadMinutes: ZDITM_ON_DEMAND_LEAD_MINUTES }
          : null,
        alerts: lineAlerts,
        variants: variants.map((variant) => ({
          tripId: variant.externalId,
          headsign: variant.headsign,
          directionId: variant.directionId,
          shapeId: variant.shapeExternalId,
        })),
        selectedVariant: {
          tripId: selectedVariant.externalId,
          headsign: selectedVariant.headsign,
          directionId: selectedVariant.directionId,
          shapeId: selectedVariant.shapeExternalId,
        },
        stops: routeStops.map(({ sequence, stop }) => ({
          externalId: stop.externalId,
          name: stop.name,
          latitude: Number(stop.latitude),
          longitude: Number(stop.longitude),
          sequence,
        })),
        selectedStop: selectedStopEntry
          ? { externalId: selectedStopEntry.stop.externalId, name: selectedStopEntry.stop.name }
          : null,
        departures,
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch {
    return NextResponse.json({ error: "Nie udało się pobrać rozkładu linii." }, { status: 502 });
  }
}
