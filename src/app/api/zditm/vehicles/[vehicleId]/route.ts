import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { zditm } from "@/lib/zditm/config";
import { getRouteShape } from "@/lib/zditm/gtfs";
import { normalizePl } from "@/lib/zditm/raptor";
import { formatGtfsTime, warsawClock } from "@/lib/zditm/service-date";
import { sliceGtfsShape, type LatLngPoint } from "@/lib/zditm/shape-slice";
import { getLiveVehicles } from "@/lib/zditm/vehicles";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

type RouteContext = { params: Promise<{ vehicleId: string }> };

export async function GET(request: NextRequest, { params }: RouteContext) {
  const rl = checkRateLimit(request, "zditm-vehicle-detail", 90, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Zbyt wiele zapytań. Spróbuj ponownie za chwilę." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  const { vehicleId } = await params;
  const parsedId = Number(vehicleId);
  if (!Number.isSafeInteger(parsedId) || parsedId <= 0) {
    return NextResponse.json({ error: "Nieprawidłowe ID pojazdu." }, { status: 400 });
  }

  try {
    const snapshot = await getLiveVehicles();
    const vehicle = snapshot.vehicles.find((v) => v.id === parsedId) ?? null;
    if (!vehicle) {
      return NextResponse.json({ error: "Nie znaleziono aktywnego pojazdu." }, { status: 404 });
    }

    const feed = await db.transitFeed.findUnique({
      where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
      select: { id: true },
    });

    let matchedTrip: {
      externalId: string;
      headsign: string | null;
      shapeExternalId: string | null;
      stopTimes: {
        sequence: number;
        departureSeconds: number | null;
        arrivalSeconds: number | null;
        stop: { externalId: string; name: string; latitude: unknown; longitude: unknown };
      }[];
    } | null = null;

    if (feed) {
      // 1. Najpierw szukamy po DOKŁADNYM GTFS `tripId` — gwarantuje w 100% właściwy wariant (np. kurs skrócony 66 -> Bagienna!)
      if (vehicle.tripId) {
        matchedTrip = await db.trip.findUnique({
          where: { feedId_externalId: { feedId: feed.id, externalId: vehicle.tripId } },
          select: {
            externalId: true,
            headsign: true,
            shapeExternalId: true,
            stopTimes: {
              orderBy: { sequence: "asc" },
              select: {
                sequence: true,
                departureSeconds: true,
                arrivalSeconds: true,
                stop: { select: { externalId: true, name: true, latitude: true, longitude: true } },
              },
            },
          },
        });
      }

      // 2. Fallback (gdy chwilowo brak tripId w API): dopasuj po linii + dokładnym kierunku (`headsign`)
      if (!matchedTrip && vehicle.line && vehicle.headsign) {
        const candidates = await db.trip.findMany({
          where: {
            feedId: feed.id,
            route: { feedId: feed.id, shortName: { equals: vehicle.line, mode: "insensitive" } },
          },
          select: { externalId: true, headsign: true },
          take: 300,
        });
        const targetHeadsign = normalizePl(vehicle.headsign);
        const byHeadsign = candidates.find((c) => c.headsign && normalizePl(c.headsign) === targetHeadsign);
        if (byHeadsign) {
          matchedTrip = await db.trip.findUnique({
            where: { feedId_externalId: { feedId: feed.id, externalId: byHeadsign.externalId } },
            select: {
              externalId: true,
              headsign: true,
              shapeExternalId: true,
              stopTimes: {
                orderBy: { sequence: "asc" },
                select: {
                  sequence: true,
                  departureSeconds: true,
                  arrivalSeconds: true,
                  stop: { select: { externalId: true, name: true, latitude: true, longitude: true } },
                },
              },
            },
          });
        }
      }
    }

    const stops = (matchedTrip?.stopTimes ?? []).map((st) => {
      const sec = st.departureSeconds ?? st.arrivalSeconds;
      return {
        externalId: st.stop.externalId,
        name: st.stop.name,
        lat: Number(st.stop.latitude),
        lon: Number(st.stop.longitude),
        sequence: st.sequence,
        time: sec !== null ? formatGtfsTime(sec) : null,
      };
    });

    // Wytnij realną polilinię GTFS dokładnie od przystanku startowego do faktycznego końca tego kursu!
    let shapePoints: LatLngPoint[] = stops.map((s) => [s.lat, s.lon]);
    let shapeSource: "gtfs-shape" | "stops" = "stops";
    if (stops.length >= 2) {
      try {
        const shape = await getRouteShape({
          line: vehicle.line,
          tripId: matchedTrip?.externalId ?? vehicle.tripId,
          shapeId: matchedTrip?.shapeExternalId,
        });
        if (shape) {
          const sliced = sliceGtfsShape(shape.points, stops);
          if (sliced && sliced.length >= 2) {
            shapePoints = sliced;
            shapeSource = "gtfs-shape";
          }
        }
      } catch {
        // Fallback na współrzędne przystanków kursu
      }
    }

    // Wykryj „pojazd-widmo” ze zajezdni (np. tramwaj o 00:13 nadal zalogowany na kurs kończący się o 16:03!)
    let staleTripEndTime: string | null = null;
    if (matchedTrip && vehicle.tripId && matchedTrip.externalId === vehicle.tripId && matchedTrip.stopTimes.length >= 2) {
      const lastStop = matchedTrip.stopTimes[matchedTrip.stopTimes.length - 1];
      const endSecRaw = lastStop.arrivalSeconds ?? lastStop.departureSeconds;
      if (endSecRaw !== null) {
        const clock = warsawClock();
        const endNorm = ((endSecRaw % 86_400) + 86_400) % 86_400;
        let endedAgoSec = clock.secondsSinceMidnight - endNorm;
        if (endedAgoSec < -12 * 3600) endedAgoSec += 86_400;
        if (endedAgoSec > 12 * 3600) endedAgoSec -= 86_400;
        if (endedAgoSec > 90 * 60) {
          staleTripEndTime = formatGtfsTime(endSecRaw);
        }
      }
    }

    return NextResponse.json(
      {
        source: zditm.agency,
        fetchedAt: snapshot.fetchedAt,
        vehicle,
        trip: matchedTrip
          ? {
              tripId: matchedTrip.externalId,
              headsign: matchedTrip.headsign ?? vehicle.headsign,
              startStopName: stops[0]?.name ?? null,
              endStopName: stops[stops.length - 1]?.name ?? null,
              staleTripEndTime,
              stops,
            }
          : null,
        shape: {
          points: shapePoints,
          source: shapeSource,
        },
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch {
    return NextResponse.json({ error: "Nie udało się pobrać danych trasy pojazdu." }, { status: 502 });
  }
}
