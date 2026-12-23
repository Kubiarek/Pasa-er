import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { classifyRailTrain, parseRailHeadsign } from "@/lib/rail/config";
import { routeAlongOsmRailNetwork } from "@/lib/rail/osm-tracks";
import { getRailRealtimeTripUpdates, getRailTripRealtimeUpdate } from "@/lib/rail/realtime";
import { isStraightFallbackShape, routeRoadGeometry } from "@/lib/rail/road-geometry";
import { getRailFeedIdCached, getRailTripShapePoints } from "@/lib/rail/shapes";
import { resolveStopRealtime } from "@/lib/zditm/realtime";
import { formatGtfsTime, parseDateKey, shiftDateKey, warsawClock, warsawMidnightUnix } from "@/lib/zditm/service-date";

export const dynamic = "force-dynamic";

/**
 * Zwraca bogate szczegóły klikniętego pociągu na mapie kolei:
 * oficjalny kod pociągu (np. IC 81104 / R 88214), nazwę pociągu, przewoźnika, kategorię i kolor,
 * dokładny przebieg torów (`RouteShape`), relację w regionie oraz pełną listę stacji z opóźnieniami PKP PLK.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ tripId: string }> }) {
  const rl = checkRateLimit(request, "rail-trip-detail", 120, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Zbyt wiele zapytań. Spróbuj ponownie za chwilę." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  const { tripId } = await context.params;
  let cleanTripId = (tripId ?? "").trim();
  try {
    // Next.js dekoduje params raz; dodatkowa próba obsługuje klientów kodujących podwójnie, bez rzucania URIError dla '%'
    if (/%[0-9A-Fa-f]{2}/.test(cleanTripId)) {
      cleanTripId = decodeURIComponent(cleanTripId).trim();
    }
  } catch {
    cleanTripId = (tripId ?? "").trim();
  }
  if (!cleanTripId || cleanTripId.length > 120) {
    return NextResponse.json({ error: "Nieprawidłowy identyfikator kursu." }, { status: 400 });
  }

  try {
    const feedId = await getRailFeedIdCached();
    if (!feedId) {
      return NextResponse.json({ error: "Brak danych kolejowych." }, { status: 404 });
    }

    const trip = await db.trip.findUnique({
      where: { feedId_externalId: { feedId, externalId: cleanTripId } },
      include: {
        route: { select: { shortName: true, longName: true } },
        stopTimes: {
          orderBy: { sequence: "asc" },
          include: {
            stop: {
              select: {
                externalId: true,
                name: true,
                latitude: true,
                longitude: true,
                parentExternalId: true,
              },
            },
          },
        },
      },
    });

    if (!trip || trip.stopTimes.length === 0) {
      return NextResponse.json({ error: "Nie znaleziono takiego pociągu." }, { status: 404 });
    }

    const clock = warsawClock();
    const nowSec = clock.secondsSinceMidnight;
    const requestedDate = parseDateKey(request.nextUrl.searchParams.get("date"));

    const firstBaseSec = trip.stopTimes[0].departureSeconds ?? trip.stopTimes[0].arrivalSeconds ?? 0;
    const lastStopRaw = trip.stopTimes[trip.stopTimes.length - 1];
    const lastBaseSec = lastStopRaw.arrivalSeconds ?? lastStopRaw.departureSeconds ?? firstBaseSec;

    // Ustal właściwą dobę rozkładową (dla nocnych pociągów startujących wczoraj i przyjeżdżających rano po 24:00 GTFS)
    const inferredOvernight = !requestedDate && nowSec < 12 * 3600 && (firstBaseSec >= 18 * 3600 || lastBaseSec >= 86_400);
    const serviceDateKey = requestedDate
      ? requestedDate.dateKey
      : inferredOvernight
        ? shiftDateKey(clock.dateKey, -1).dateKey
        : clock.dateKey;
    const dayDiff = Math.round(
      (new Date(`${clock.dateKey}T00:00:00.000Z`).getTime() - new Date(`${serviceDateKey}T00:00:00.000Z`).getTime()) /
        86_400_000,
    );
    const evalSec = nowSec + dayDiff * 86_400;
    const midnightUnix = warsawMidnightUnix(serviceDateKey);
    const dateCompact = serviceDateKey.replace(/-/g, "");

    const [rtSnapshot, shapePoints] = await Promise.all([
      getRailRealtimeTripUpdates().catch(() => null),
      getRailTripShapePoints(cleanTripId),
    ]);

    const rtUpdate = getRailTripRealtimeUpdate(rtSnapshot?.updates, cleanTripId, dateCompact);

    const lastIdx = trip.stopTimes.length - 1;
    const stops = trip.stopTimes.map((st, idx) => {
      const baseDep = st.departureSeconds ?? st.arrivalSeconds ?? 0;
      const baseArr = st.arrivalSeconds ?? st.departureSeconds ?? 0;
      const rtDep = resolveStopRealtime(rtUpdate, st.sequence, midnightUnix + baseDep, "departure");
      const rtArr = resolveStopRealtime(rtUpdate, st.sequence, midnightUnix + baseArr, "arrival");
      const depDelay = rtDep.delaySeconds ?? rtArr.delaySeconds;
      const arrDelay = rtArr.delaySeconds ?? rtDep.delaySeconds;
      const effDep = baseDep + (depDelay ?? 0);
      const effArr = baseArr + (arrDelay ?? 0);
      const isTerminal = idx === lastIdx;
      const displaySched = isTerminal ? baseArr : baseDep;
      const displayActual = isTerminal ? effArr : effDep;
      const displayDelay = isTerminal ? arrDelay : depDelay;
      return {
        sequence: st.sequence,
        stopId: st.stop.externalId,
        name: st.stop.name,
        lat: Number(st.stop.latitude),
        lon: Number(st.stop.longitude),
        platformCode: st.stop.parentExternalId,
        scheduledTime: formatGtfsTime(displaySched),
        actualTime: formatGtfsTime(displayActual),
        delayMinutes: displayDelay === null ? null : Math.round(displayDelay / 60),
        cancelled: rtDep.cancelled || rtArr.cancelled,
        passed: evalSec > (isTerminal ? effArr : effDep) + 30,
        effArr,
        effDep,
      };
    });

    const nextActiveIdx = stops.findIndex((s) => !s.passed && !s.cancelled);
    const nextIdx = nextActiveIdx >= 0 ? nextActiveIdx : stops.findIndex((s) => !s.passed);
    const parsedHead = parseRailHeadsign(trip.headsign);
    const cls = classifyRailTrain(
      trip.route.shortName,
      trip.headsign,
      stops.map((s) => s.name),
    );
    const first = stops[0];
    const last = stops[stops.length - 1];
    const durationMinutes = Math.max(1, Math.round((last.effArr - first.effDep) / 60));
    const currentDelay =
      (nextIdx >= 0 ? stops[nextIdx]?.delayMinutes : stops[stops.length - 1]?.delayMinutes) ?? null;

    const stopCoords = stops.map((s) => [s.lat, s.lon] as [number, number]);
    const osmTrack = !cls.isReplacementBus ? routeAlongOsmRailNetwork(stopCoords, shapePoints) : null;
    const resolvedTrack = cls.isReplacementBus
      ? (await routeRoadGeometry(stopCoords)) ?? shapePoints ?? stopCoords
      : osmTrack ??
        (shapePoints && !isStraightFallbackShape(shapePoints)
          ? shapePoints
          : (await routeRoadGeometry(stopCoords)) ?? shapePoints ?? stopCoords);

    return NextResponse.json(
      {
        tripId: cleanTripId,
        serviceDate: serviceDateKey,
        line: trip.route.shortName,
        routeLongName: trip.route.longName,
        headsign: trip.headsign,
        destination: parsedHead.destination,
        trainName: parsedHead.trainName,
        trainCode: parsedHead.trainCode,
        carrier: cls.carrier,
        category: cls.category,
        colorHex: cls.colorHex,
        isReplacementBus: cls.isReplacementBus,
        isCrossBorderDe: cls.isCrossBorderDe,
        originStation: first.name,
        finalStation: last.name,
        departureTime: first.actualTime,
        arrivalTime: formatGtfsTime(last.effArr),
        durationMinutes,
        stopsTotal: stops.length,
        stopsRemaining: nextIdx >= 0 ? stops.slice(nextIdx).filter((s) => !s.cancelled).length : 0,
        delayMinutes: currentDelay,
        realtimeAvailable: rtSnapshot !== null,
        track: resolvedTrack,
        nextStopIndex: nextIdx,
        stops: stops.map((s, idx) => ({
          sequence: s.sequence,
          stopId: s.stopId,
          name: s.name,
          lat: s.lat,
          lon: s.lon,
          platformCode: s.platformCode,
          scheduledTime: s.scheduledTime,
          actualTime: s.actualTime,
          delayMinutes: s.delayMinutes,
          cancelled: s.cancelled,
          passed: s.passed,
          isNext: idx === nextIdx,
        })),
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch {
    return NextResponse.json({ error: "Nie udało się pobrać szczegółów pociągu." }, { status: 502 });
  }
}
