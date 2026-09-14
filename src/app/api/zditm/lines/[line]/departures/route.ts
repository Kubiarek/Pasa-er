import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { zditm } from "@/lib/zditm/config";
import { getRealtimeTripUpdates } from "@/lib/zditm/realtime";
import { formatGtfsTime, warsawClock } from "@/lib/zditm/service-date";

type RouteContext = { params: Promise<{ line: string }> };

export async function GET(request: NextRequest, { params }: RouteContext) {
  try {
    const { line } = await params;
    const requestedTripId = request.nextUrl.searchParams.get("trip");
    const requestedStopId = request.nextUrl.searchParams.get("stop");
    const clock = warsawClock();
    const feed = await db.transitFeed.findUnique({ where: { provider_city: { provider: zditm.agency, city: "Szczecin" } }, select: { id: true } });
    if (!feed) return NextResponse.json({ error: "Dane ZDiTM nie zostały jeszcze zaimportowane." }, { status: 503 });

    const [route, calendars, exceptions] = await Promise.all([
      db.route.findFirst({ where: { feedId: feed.id, shortName: line }, select: { shortName: true, mode: true, color: true } }),
      db.serviceCalendar.findMany({ where: { feedId: feed.id, startDate: { lte: clock.date }, endDate: { gte: clock.date } }, select: { serviceId: true, monday: true, tuesday: true, wednesday: true, thursday: true, friday: true, saturday: true, sunday: true } }),
      db.serviceException.findMany({ where: { feedId: feed.id, date: clock.date }, select: { serviceId: true, exceptionType: true } }),
    ]);
    if (!route) return NextResponse.json({ error: "Nie znaleziono linii." }, { status: 404 });

    const activeServiceIds = new Set(calendars.filter((calendar) => calendar[clock.weekday]).map((calendar) => calendar.serviceId));
    for (const exception of exceptions) {
      if (exception.exceptionType === 1) activeServiceIds.add(exception.serviceId);
      if (exception.exceptionType === 2) activeServiceIds.delete(exception.serviceId);
    }
    const activeTrips = await db.trip.findMany({
      where: { route: { feedId: feed.id, shortName: line }, serviceId: { in: [...activeServiceIds] } },
      select: { externalId: true, headsign: true, directionId: true, shapeExternalId: true }, orderBy: { externalId: "asc" }, take: 2_000,
    });
    const variants = Array.from(new Map(activeTrips.map((trip) => [`${trip.directionId ?? "x"}-${trip.headsign ?? "x"}-${trip.shapeExternalId ?? "x"}`, trip])).values());
    const selectedVariant = variants.find((variant) => variant.externalId === requestedTripId) ?? variants[0];
    if (!selectedVariant) return NextResponse.json({ error: "Brak kursów tej linii w dzisiejszym rozkładzie." }, { status: 404 });

    const routeStops = await db.stopTime.findMany({
      where: { trip: { externalId: selectedVariant.externalId } },
      select: { sequence: true, stop: { select: { externalId: true, name: true } } }, orderBy: { sequence: "asc" },
    });
    const selectedStop = requestedStopId ? routeStops.find(({ stop }) => stop.externalId === requestedStopId) : null;
    const selectedDbStop = selectedStop ? await db.stop.findUnique({ where: { feedId_externalId: { feedId: feed.id, externalId: selectedStop.stop.externalId } }, select: { id: true } }) : null;
    const rawDepartures = selectedDbStop ? await db.stopTime.findMany({
      where: {
        stopId: selectedDbStop.id, pickupAllowed: true, departureSeconds: { gte: clock.secondsSinceMidnight },
        trip: { route: { feedId: feed.id, shortName: line }, serviceId: { in: [...activeServiceIds] }, headsign: selectedVariant.headsign, directionId: selectedVariant.directionId },
      },
      select: { sequence: true, departureSeconds: true, trip: { select: { externalId: true } } }, orderBy: { departureSeconds: "asc" }, take: 20,
    }) : [];
    const realtimeUpdates = selectedDbStop ? await getRealtimeTripUpdates().catch(() => null) : null;

    return NextResponse.json({
      source: zditm.agency, generatedAt: new Date().toISOString(), realtimeAvailable: realtimeUpdates !== null,
      line: route.shortName, mode: route.mode, color: route.color,
      variants: variants.map((variant) => ({ tripId: variant.externalId, headsign: variant.headsign, directionId: variant.directionId })),
      selectedVariant: { tripId: selectedVariant.externalId, headsign: selectedVariant.headsign, directionId: selectedVariant.directionId },
      stops: routeStops.map(({ sequence, stop }) => ({ ...stop, sequence })), selectedStop: selectedStop?.stop ?? null,
      departures: rawDepartures.flatMap((departure) => {
        if (departure.departureSeconds === null) return [];
        const update = realtimeUpdates?.get(departure.trip.externalId);
        const stopUpdate = update?.stopsBySequence.get(departure.sequence);
        const cancelled = update?.cancelled || stopUpdate?.cancelled || false;
        const delaySeconds = stopUpdate?.delaySeconds ?? null;
        const actualSeconds = delaySeconds === null ? null : departure.departureSeconds + delaySeconds;
        return [{ scheduledTime: formatGtfsTime(departure.departureSeconds), actualTime: actualSeconds === null ? null : formatGtfsTime(actualSeconds), delayMinutes: delaySeconds === null ? null : Math.round(delaySeconds / 60), cancelled, tripId: departure.trip.externalId }];
      }),
    });
  } catch {
    return NextResponse.json({ error: "Nie udało się pobrać rozkładu linii." }, { status: 502 });
  }
}
