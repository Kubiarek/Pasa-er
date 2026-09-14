import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { zditm } from "@/lib/zditm/config";
import { formatGtfsTime, warsawClock } from "@/lib/zditm/service-date";
import { getRealtimeTripUpdates } from "@/lib/zditm/realtime";

type RouteContext = { params: Promise<{ stopId: string }> };

export async function GET(_request: NextRequest, { params }: RouteContext) {
  try {
    const { stopId: externalId } = await params;
    const clock = warsawClock();
    const requestedDate = _request.nextUrl.searchParams.get("date");
    const requestedAfter = _request.nextUrl.searchParams.get("after");
    const scheduleDate = requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
      ? new Date(`${requestedDate}T00:00:00.000Z`)
      : clock.date;
    if (Number.isNaN(scheduleDate.getTime())) return NextResponse.json({ error: "Nieprawidłowa data." }, { status: 400 });
    const [afterHour, afterMinute] = requestedAfter?.split(":").map(Number) ?? [];
    const plannedSeconds = Number.isInteger(afterHour) && Number.isInteger(afterMinute) && afterHour >= 0 && afterHour <= 23 && afterMinute >= 0 && afterMinute <= 59
      ? afterHour * 3600 + afterMinute * 60
      : clock.secondsSinceMidnight;
    const scheduleDateKey = requestedDate ?? clock.dateKey;
    const isToday = scheduleDateKey === clock.dateKey;
    const weekdays: (typeof clock.weekday)[] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
    const weekday = weekdays[scheduleDate.getUTCDay()];
    const feed = await db.transitFeed.findUnique({
      where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
      select: { id: true },
    });
    if (!feed) return NextResponse.json({ error: "Dane ZDiTM nie zostały jeszcze zaimportowane." }, { status: 503 });

    const [stop, calendars, exceptions] = await Promise.all([
      db.stop.findUnique({
        where: { feedId_externalId: { feedId: feed.id, externalId } },
        select: { id: true, externalId: true, name: true },
      }),
      db.serviceCalendar.findMany({
        where: { feedId: feed.id, startDate: { lte: scheduleDate }, endDate: { gte: scheduleDate } },
        select: { serviceId: true, monday: true, tuesday: true, wednesday: true, thursday: true, friday: true, saturday: true, sunday: true },
      }),
      db.serviceException.findMany({
        where: { feedId: feed.id, date: scheduleDate },
        select: { serviceId: true, exceptionType: true },
      }),
    ]);
    if (!stop) return NextResponse.json({ error: "Nie znaleziono przystanku." }, { status: 404 });

    const activeServiceIds = new Set(calendars.filter((calendar) => calendar[weekday]).map((calendar) => calendar.serviceId));
    for (const exception of exceptions) {
      if (exception.exceptionType === 1) activeServiceIds.add(exception.serviceId);
      if (exception.exceptionType === 2) activeServiceIds.delete(exception.serviceId);
    }

    const [departures, realtimeUpdates] = await Promise.all([db.stopTime.findMany({
      where: {
        stopId: stop.id,
        pickupAllowed: true,
        departureSeconds: { gte: plannedSeconds },
        trip: { serviceId: { in: [...activeServiceIds] } },
      },
      select: {
        sequence: true,
        departureSeconds: true,
        trip: { select: { headsign: true, externalId: true, route: { select: { shortName: true, mode: true } } } },
      },
      orderBy: { departureSeconds: "asc" },
      take: 12,
    }), isToday ? getRealtimeTripUpdates().catch(() => null) : Promise.resolve(null)]);

    return NextResponse.json({
      source: zditm.agency,
      stop: { id: stop.externalId, name: stop.name },
      scheduleDate: scheduleDateKey,
      requestedAfter: `${String(Math.floor(plannedSeconds / 3600)).padStart(2, "0")}:${String(Math.floor((plannedSeconds % 3600) / 60)).padStart(2, "0")}`,
      generatedAt: new Date().toISOString(),
      realtimeAvailable: realtimeUpdates !== null,
      realtimeMessage: isToday ? null : "Odjazdy na przyszły dzień są planowane — ZDiTM publikuje dane na żywo dopiero w dniu kursu.",
      departures: departures.flatMap((departure) => {
        if (departure.departureSeconds === null) return [];
        const update = realtimeUpdates?.get(departure.trip.externalId);
        const stopUpdate = update?.stopsBySequence.get(departure.sequence);
        const cancelled = update?.cancelled || stopUpdate?.cancelled || false;
        const delaySeconds = stopUpdate?.delaySeconds ?? null;
        const actualSeconds = delaySeconds === null ? null : departure.departureSeconds + delaySeconds;
        return [{
          scheduledTime: formatGtfsTime(departure.departureSeconds),
          scheduledSeconds: departure.departureSeconds,
          actualTime: actualSeconds === null ? null : formatGtfsTime(actualSeconds),
          delayMinutes: delaySeconds === null ? null : Math.round(delaySeconds / 60),
          cancelled,
          line: departure.trip.route.shortName,
          mode: departure.trip.route.mode,
          headsign: departure.trip.headsign,
          tripId: departure.trip.externalId,
        }];
      }),
    });
  } catch {
    return NextResponse.json({ error: "Nie udało się pobrać odjazdów przystanku." }, { status: 502 });
  }
}
