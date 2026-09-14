import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { zditm } from "@/lib/zditm/config";
import { formatGtfsTime, warsawClock } from "@/lib/zditm/service-date";

type Point = { label: string; stopId?: string; latitude?: number; longitude?: number };
type Body = { origin: Point; destination: Point; date?: string; time?: string; direction?: "earlier" | "later" };
type Mode = "BUS" | "TRAM" | "TRAIN" | "COACH" | "FERRY";
type NearbyStop = { id: string; name: string; latitude: number; longitude: number; walkMinutes: number };
type Leg = { line: string; mode: Mode; direction: string | null; board: NearbyStop; alight: NearbyStop; departureSeconds: number; arrivalSeconds: number };

const weekdayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
const metersBetween = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => {
  const radians = Math.PI / 180;
  const x = (b.longitude - a.longitude) * radians * Math.cos(((a.latitude + b.latitude) / 2) * radians);
  const y = (b.latitude - a.latitude) * radians;
  return Math.sqrt(x * x + y * y) * 6_371_000;
};

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as Body;
    if (!body.origin || !body.destination || !body.origin.label || !body.destination.label) return NextResponse.json({ error: "Wybierz początek i cel podróży." }, { status: 400 });
    const clock = warsawClock();
    const dateKey = body.date && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : clock.dateKey;
    const serviceDate = new Date(`${dateKey}T00:00:00.000Z`);
    const [hour, minute] = body.time?.split(":").map(Number) ?? [];
    const afterSeconds = Number.isInteger(hour) && Number.isInteger(minute) ? hour * 3600 + minute * 60 : clock.secondsSinceMidnight;
    const direction = body.direction === "earlier" ? "earlier" : "later";
    const feed = await db.transitFeed.findUnique({ where: { provider_city: { provider: zditm.agency, city: "Szczecin" } }, select: { id: true } });
    if (!feed) return NextResponse.json({ error: "Brak zaimportowanych danych ZDiTM." }, { status: 503 });
    const [calendars, exceptions, allStops] = await Promise.all([
      db.serviceCalendar.findMany({ where: { feedId: feed.id, startDate: { lte: serviceDate }, endDate: { gte: serviceDate } }, select: { serviceId: true, monday: true, tuesday: true, wednesday: true, thursday: true, friday: true, saturday: true, sunday: true } }),
      db.serviceException.findMany({ where: { feedId: feed.id, date: serviceDate }, select: { serviceId: true, exceptionType: true } }),
      db.stop.findMany({ where: { feedId: feed.id }, select: { id: true, externalId: true, name: true, latitude: true, longitude: true } }),
    ]);
    const weekday = weekdayNames[serviceDate.getUTCDay()];
    const activeServiceIds = new Set(calendars.filter((item) => item[weekday]).map((item) => item.serviceId));
    for (const exception of exceptions) {
      if (exception.exceptionType === 1) activeServiceIds.add(exception.serviceId);
      else activeServiceIds.delete(exception.serviceId);
    }
    const byExternalId = new Map(allStops.map((stop) => [stop.externalId, stop]));
    const closest = (point: Point): NearbyStop[] => {
      if (point.stopId) {
        const stop = byExternalId.get(point.stopId);
        if (stop) return [{ id: stop.id, name: stop.name, latitude: Number(stop.latitude), longitude: Number(stop.longitude), walkMinutes: 0 }];
      }
      if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) return [];
      return allStops.map((stop) => {
        const distance = metersBetween({ latitude: point.latitude!, longitude: point.longitude! }, { latitude: Number(stop.latitude), longitude: Number(stop.longitude) });
        return { id: stop.id, name: stop.name, latitude: Number(stop.latitude), longitude: Number(stop.longitude), walkMinutes: Math.max(1, Math.ceil(distance / 80)), distance };
      }).filter((stop) => stop.distance <= 1_000).sort((a, b) => a.distance - b.distance).slice(0, 3).map((stop) => ({ id: stop.id, name: stop.name, latitude: stop.latitude, longitude: stop.longitude, walkMinutes: stop.walkMinutes }));
    };
    const originStops = closest(body.origin); const destinationStops = closest(body.destination);
    if (!originStops.length || !destinationStops.length) return NextResponse.json({ error: "Nie znaleźliśmy przystanku w promieniu kilometra. Wybierz konkretny przystanek." }, { status: 422 });
    const originIds = originStops.map((stop) => stop.id);
    const originById = new Map(originStops.map((stop) => [stop.id, stop])); const destinationById = new Map(destinationStops.map((stop) => [stop.id, stop]));
    const departures = await db.stopTime.findMany({
      where: { stopId: { in: originIds }, pickupAllowed: true, departureSeconds: direction === "earlier" ? { lte: afterSeconds } : { gte: afterSeconds }, trip: { serviceId: { in: [...activeServiceIds] } } },
      select: {
        stopId: true,
        sequence: true,
        departureSeconds: true,
        trip: {
          select: {
            externalId: true,
            headsign: true,
            route: { select: { shortName: true, mode: true } },
            stopTimes: { select: { stopId: true, sequence: true, arrivalSeconds: true, departureSeconds: true } },
          },
        },
      },
      orderBy: { departureSeconds: direction === "earlier" ? "desc" : "asc" }, take: 80,
    });
    const direct = departures.flatMap((item) => item.trip.stopTimes.filter((stopTime) => destinationById.has(stopTime.stopId)).flatMap((arrival) => {
      const arrivalSeconds = arrival.arrivalSeconds ?? arrival.departureSeconds;
      if (item.departureSeconds === null || arrivalSeconds === null || arrival.sequence <= item.sequence) return [];
      return [{ legs: [{ line: item.trip.route.shortName, mode: item.trip.route.mode, direction: item.trip.headsign, board: originById.get(item.stopId)!, alight: destinationById.get(arrival.stopId)!, departureSeconds: item.departureSeconds, arrivalSeconds } satisfies Leg] }];
    }));
    const transferStops = new Set(departures.slice(0, 35).flatMap((item) => item.trip.stopTimes.filter((stopTime) => stopTime.sequence > item.sequence && !destinationById.has(stopTime.stopId)).map((stopTime) => stopTime.stopId)));
    const secondDepartures = transferStops.size ? await db.stopTime.findMany({
      where: { stopId: { in: [...transferStops] }, pickupAllowed: true, departureSeconds: { gte: Math.max(0, afterSeconds - 3_600) }, trip: { serviceId: { in: [...activeServiceIds] } } },
      select: {
        stopId: true,
        sequence: true,
        departureSeconds: true,
        trip: {
          select: {
            headsign: true,
            route: { select: { shortName: true, mode: true } },
            stopTimes: { select: { stopId: true, sequence: true, arrivalSeconds: true, departureSeconds: true } },
          },
        },
      },
      orderBy: { departureSeconds: "asc" }, take: 700,
    }) : [];
    const secondByStop = new Map<string, typeof secondDepartures>();
    for (const item of secondDepartures) secondByStop.set(item.stopId, [...(secondByStop.get(item.stopId) ?? []), item]);
    const transfers = departures.slice(0, 35).flatMap((first) => first.trip.stopTimes.flatMap((change) => {
      const changeArrival = change.arrivalSeconds ?? change.departureSeconds;
      if (typeof changeArrival !== "number" || change.sequence <= first.sequence) return [];
      return (secondByStop.get(change.stopId) ?? []).flatMap((second) => {
        if (typeof second.departureSeconds !== "number" || second.departureSeconds < changeArrival + 240) return [];
        const destinationArrival = second.trip.stopTimes.find((stopTime) => destinationById.has(stopTime.stopId) && stopTime.sequence > second.sequence);
        const arrivalSeconds = destinationArrival?.arrivalSeconds ?? destinationArrival?.departureSeconds;
        const changeStop = allStops.find((stop) => stop.id === change.stopId);
        if (!destinationArrival || typeof arrivalSeconds !== "number" || !changeStop || typeof first.departureSeconds !== "number") return [];
        const transferPoint: NearbyStop = { id: changeStop.id, name: changeStop.name, latitude: Number(changeStop.latitude), longitude: Number(changeStop.longitude), walkMinutes: 0 };
        const destination = destinationById.get(destinationArrival.stopId)!;
        return [{ legs: [
          { line: first.trip.route.shortName, mode: first.trip.route.mode, direction: first.trip.headsign, board: originById.get(first.stopId)!, alight: transferPoint, departureSeconds: first.departureSeconds, arrivalSeconds: changeArrival } satisfies Leg,
          { line: second.trip.route.shortName, mode: second.trip.route.mode, direction: second.trip.headsign, board: transferPoint, alight: destination, departureSeconds: second.departureSeconds, arrivalSeconds } satisfies Leg,
        ] }];
      });
    }));
    const arrivalOf = (journey: { legs: Leg[] }) => journey.legs[journey.legs.length - 1]?.arrivalSeconds ?? Number.MAX_SAFE_INTEGER;
    const departureOf = (journey: { legs: Leg[] }) => journey.legs[0]?.departureSeconds ?? 0;
    const journeys = [...direct, ...transfers].sort((a, b) => direction === "earlier" ? departureOf(b) - departureOf(a) : arrivalOf(a) - arrivalOf(b)).slice(0, 3);
    return NextResponse.json({
      source: zditm.agency, date: dateKey, time: formatGtfsTime(afterSeconds), direction, isToday: dateKey === clock.dateKey,
      origin: body.origin, destination: body.destination, originStops, destinationStops,
      journeys,
      message: journeys.length ? null : "Nie znaleźliśmy połączenia w tym czasie. Zmień godzinę albo wybierz inne stanowisko przystanku.",
    });
  } catch {
    return NextResponse.json({ error: "Nie udało się zaplanować podróży." }, { status: 502 });
  }
}
