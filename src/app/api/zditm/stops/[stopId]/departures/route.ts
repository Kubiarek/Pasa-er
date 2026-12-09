import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { getServiceAlerts, matchServiceAlerts } from "@/lib/zditm/alerts";
import { triggerZditmAutoSyncIfStale } from "@/lib/zditm/auto-sync";
import { zditm } from "@/lib/zditm/config";
import { getRealtimeTripUpdates, resolveStopRealtime } from "@/lib/zditm/realtime";
import { getActiveServiceIds } from "@/lib/zditm/schedule";
import { formatGtfsTime, parseClockTime, parseDateKey, shiftDateKey, warsawClock } from "@/lib/zditm/service-date";
import { getLiveVehicles, indexVehiclesByTripId } from "@/lib/zditm/vehicles";

type RouteContext = { params: Promise<{ stopId: string }> };

// Bufor wsteczny (30 min), żeby opóźnione pojazdy nie znikały z tablicy zanim przyjadą.
const LATE_LOOKBACK_SECONDS = 30 * 60;
const NIGHT_OVERFLOW_CUTOFF_SECONDS = 4 * 3600;

export async function GET(request: NextRequest, { params }: RouteContext) {
  try {
    const { stopId: externalId } = await params;
    const clock = warsawClock();

    const requestedDateParam = request.nextUrl.searchParams.get("date");
    const parsedDate = requestedDateParam ? parseDateKey(requestedDateParam) : null;
    if (requestedDateParam && !parsedDate) {
      return NextResponse.json({ error: "Nieprawidłowa data." }, { status: 400 });
    }

    const scheduleDate = parsedDate?.date ?? clock.date;
    const scheduleDateKey = parsedDate?.dateKey ?? clock.dateKey;
    const weekday = parsedDate?.weekday ?? clock.weekday;

    const requestedAfterParam = request.nextUrl.searchParams.get("after");
    const parsedAfter = requestedAfterParam ? parseClockTime(requestedAfterParam) : null;
    if (requestedAfterParam && parsedAfter === null) {
      return NextResponse.json({ error: "Nieprawidłowa godzina." }, { status: 400 });
    }

    const plannedSeconds = parsedAfter ?? clock.secondsSinceMidnight;
    const isToday = scheduleDateKey === clock.dateKey;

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

    const includePreviousDayOvernight = plannedSeconds < NIGHT_OVERFLOW_CUTOFF_SECONDS;
    const includeNextDayEarly = plannedSeconds >= 22 * 3600;
    const previousDay = includePreviousDayOvernight ? shiftDateKey(scheduleDateKey, -1) : null;
    const nextDay = includeNextDayEarly ? shiftDateKey(scheduleDateKey, 1) : null;

    const [stop, activeServiceIds, prevActiveServiceIds, nextActiveServiceIds] = await Promise.all([
      db.stop.findUnique({
        where: { feedId_externalId: { feedId: feed.id, externalId } },
        select: { id: true, externalId: true, name: true },
      }),
      getActiveServiceIds(feed.id, scheduleDate, weekday),
      previousDay ? getActiveServiceIds(feed.id, previousDay.date, previousDay.weekday) : Promise.resolve(new Set<string>()),
      nextDay ? getActiveServiceIds(feed.id, nextDay.date, nextDay.weekday) : Promise.resolve(new Set<string>()),
    ]);
    if (!stop) return NextResponse.json({ error: "Nie znaleziono przystanku." }, { status: 404 });

    const lookback = isToday ? LATE_LOOKBACK_SECONDS : 0;
    const todayMinSeconds = Math.max(0, plannedSeconds - lookback);
    const prevMinSeconds = 86_400 + plannedSeconds - lookback;

    const [todayRows, prevOvernightRows, nextEarlyRows, realtimeSnapshot, vehiclesSnapshot, alertsSnapshot] = await Promise.all([
      activeServiceIds.size
        ? db.stopTime.findMany({
            where: {
              stopId: stop.id,
              pickupAllowed: true,
              departureSeconds: { gte: todayMinSeconds },
              trip: { feedId: feed.id, serviceId: { in: [...activeServiceIds] } },
            },
            select: {
              sequence: true,
              departureSeconds: true,
              trip: { select: { headsign: true, externalId: true, route: { select: { externalId: true, shortName: true, mode: true } } } },
            },
            orderBy: { departureSeconds: "asc" },
            take: 40,
          })
        : Promise.resolve([]),
      previousDay && prevActiveServiceIds.size
        ? db.stopTime.findMany({
            where: {
              stopId: stop.id,
              pickupAllowed: true,
              departureSeconds: { gte: prevMinSeconds },
              trip: { feedId: feed.id, serviceId: { in: [...prevActiveServiceIds] } },
            },
            select: {
              sequence: true,
              departureSeconds: true,
              trip: { select: { headsign: true, externalId: true, route: { select: { externalId: true, shortName: true, mode: true } } } },
            },
            orderBy: { departureSeconds: "asc" },
            take: 20,
          })
        : Promise.resolve([]),
      nextDay && nextActiveServiceIds.size
        ? db.stopTime.findMany({
            where: {
              stopId: stop.id,
              pickupAllowed: true,
              departureSeconds: { lte: 2 * 3600 },
              trip: { feedId: feed.id, serviceId: { in: [...nextActiveServiceIds] } },
            },
            select: {
              sequence: true,
              departureSeconds: true,
              trip: { select: { headsign: true, externalId: true, route: { select: { externalId: true, shortName: true, mode: true } } } },
            },
            orderBy: { departureSeconds: "asc" },
            take: 15,
          })
        : Promise.resolve([]),
      isToday ? getRealtimeTripUpdates().catch(() => null) : Promise.resolve(null),
      isToday ? getLiveVehicles().catch(() => null) : Promise.resolve(null),
      getServiceAlerts().catch(() => null),
    ]);

    const vehiclesByTripId = indexVehiclesByTripId(vehiclesSnapshot);

    const combinedRows = [
      ...prevOvernightRows.map((row) => ({ ...row, dayOffsetSeconds: -86_400 })),
      ...todayRows.map((row) => ({ ...row, dayOffsetSeconds: 0 })),
      ...nextEarlyRows.map((row) => ({ ...row, dayOffsetSeconds: 86_400 })),
    ];

    const departures = combinedRows
      .flatMap((departure) => {
        if (departure.departureSeconds === null) return [];
        const normalizedScheduledSeconds = departure.departureSeconds + departure.dayOffsetSeconds;
        const tripUpdate = realtimeSnapshot?.updates.get(departure.trip.externalId);
        const { delaySeconds, cancelled } = resolveStopRealtime(tripUpdate, departure.sequence);
        const actualSeconds = delaySeconds === null ? null : normalizedScheduledSeconds + delaySeconds;
        const effectiveSeconds = actualSeconds ?? normalizedScheduledSeconds;

        // Odfiltruj kursy, które już faktycznie odjechały (po uwzględnieniu opóźnienia live).
        if (effectiveSeconds < plannedSeconds) return [];

        return [{
          sortSeconds: effectiveSeconds,
          item: {
            scheduledTime: formatGtfsTime(normalizedScheduledSeconds),
            scheduledSeconds: normalizedScheduledSeconds,
            actualTime: actualSeconds === null ? null : formatGtfsTime(actualSeconds),
            delayMinutes: delaySeconds === null ? null : Math.round(delaySeconds / 60),
            cancelled,
            line: departure.trip.route.shortName,
            mode: departure.trip.route.mode,
            headsign: departure.trip.headsign,
            tripId: departure.trip.externalId,
            vehicleInfo: vehiclesByTripId.get(departure.trip.externalId) ?? null,
          },
        }];
      })
      .sort((a, b) => a.sortSeconds - b.sortSeconds)
      .slice(0, 15)
      .map((entry) => entry.item);

    const stopAlerts = alertsSnapshot
      ? matchServiceAlerts(alertsSnapshot.alerts, {
          stopExternalIds: [stop.externalId],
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

    return NextResponse.json({
      source: zditm.agency,
      stop: { id: stop.externalId, name: stop.name },
      scheduleDate: scheduleDateKey,
      requestedAfter: formatGtfsTime(plannedSeconds),
      generatedAt: new Date().toISOString(),
      realtimeFetchedAt: realtimeSnapshot?.fetchedAt ?? null,
      realtimeAvailable: realtimeSnapshot !== null,
      realtimeMessage: isToday ? null : "Odjazdy na wybrany dzień są planowane — ZDiTM publikuje dane na żywo dopiero w dniu kursu.",
      alerts: stopAlerts,
      departures,
    });
  } catch {
    return NextResponse.json({ error: "Nie udało się pobrać odjazdów przystanku." }, { status: 502 });
  }
}
