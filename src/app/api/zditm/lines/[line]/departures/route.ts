import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { zditm } from "@/lib/zditm/config";
import { formatGtfsTime, warsawClock } from "@/lib/zditm/service-date";

type RouteContext = { params: Promise<{ line: string }> };

export async function GET(_request: NextRequest, { params }: RouteContext) {
  try {
    const { line } = await params;
    const requestedTripId = _request.nextUrl.searchParams.get("trip");
    const clock = warsawClock();
    const feed = await db.transitFeed.findUnique({
      where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
      select: { id: true },
    });
    if (!feed) return NextResponse.json({ error: "Dane ZDiTM nie zostały jeszcze zaimportowane." }, { status: 503 });

    const [route, calendars, exceptions, trips] = await Promise.all([
      db.route.findFirst({
        where: { feedId: feed.id, shortName: line },
        select: { shortName: true, mode: true, color: true },
      }),
      db.serviceCalendar.findMany({
        where: { feedId: feed.id, startDate: { lte: clock.date }, endDate: { gte: clock.date } },
        select: { serviceId: true, monday: true, tuesday: true, wednesday: true, thursday: true, friday: true, saturday: true, sunday: true },
      }),
      db.serviceException.findMany({
        where: { feedId: feed.id, date: clock.date },
        select: { serviceId: true, exceptionType: true },
      }),
      db.trip.findMany({
        where: { route: { feedId: feed.id, shortName: line } },
        select: { externalId: true, headsign: true, directionId: true, shapeExternalId: true },
        orderBy: { externalId: "asc" },
        take: 500,
      }),
    ]);
    if (!route) return NextResponse.json({ error: "Nie znaleziono linii." }, { status: 404 });
    const variants = Array.from(new Map(trips.map((trip) => [
      `${trip.directionId ?? "x"}-${trip.headsign ?? "x"}-${trip.shapeExternalId ?? "x"}`,
      trip,
    ])).values());
    const selectedVariant = variants.find((variant) => variant.externalId === requestedTripId) ?? variants[0];
    if (!selectedVariant) return NextResponse.json({ error: "Brak kursów dla tej linii." }, { status: 404 });

    const activeServiceIds = new Set(calendars.filter((calendar) => calendar[clock.weekday]).map((calendar) => calendar.serviceId));
    for (const exception of exceptions) {
      if (exception.exceptionType === 1) activeServiceIds.add(exception.serviceId);
      if (exception.exceptionType === 2) activeServiceIds.delete(exception.serviceId);
    }

    const [departures, stopTimes] = await Promise.all([
      db.stopTime.findMany({
        where: {
          pickupAllowed: true,
          departureSeconds: { gte: clock.secondsSinceMidnight },
          trip: {
            route: { feedId: feed.id, shortName: line },
            serviceId: { in: [...activeServiceIds] },
            headsign: selectedVariant.headsign,
            directionId: selectedVariant.directionId,
          },
        },
        select: {
          departureSeconds: true,
          stop: { select: { externalId: true, name: true } },
          trip: { select: { headsign: true } },
        },
        orderBy: { departureSeconds: "asc" },
        take: 30,
      }),
      db.stopTime.findMany({
        where: { trip: { externalId: selectedVariant.externalId } },
        select: { sequence: true, stop: { select: { externalId: true, name: true } } },
        orderBy: { sequence: "asc" },
      }),
    ]);

    return NextResponse.json({
      source: zditm.agency,
      line: route.shortName,
      mode: route.mode,
      variants: variants.map((variant) => ({
        tripId: variant.externalId,
        headsign: variant.headsign,
        directionId: variant.directionId,
      })),
      selectedVariant: {
        tripId: selectedVariant.externalId,
        headsign: selectedVariant.headsign,
        directionId: selectedVariant.directionId,
      },
      departures: departures.flatMap((departure) => departure.departureSeconds === null ? [] : [{
        time: formatGtfsTime(departure.departureSeconds),
        headsign: departure.trip.headsign,
        stop: departure.stop,
      }]),
      stops: stopTimes.map(({ stop }) => stop),
    });
  } catch {
    return NextResponse.json({ error: "Nie udało się pobrać rozkładu linii." }, { status: 502 });
  }
}
