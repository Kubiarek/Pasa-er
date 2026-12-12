import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { getRailRealtimeTripUpdates } from "@/lib/rail/realtime";
import { getRailFeedIdCached, getRailTripShapePoints } from "@/lib/rail/shapes";
import { resolveStopRealtime } from "@/lib/zditm/realtime";
import { formatGtfsTime, warsawClock, warsawMidnightUnix } from "@/lib/zditm/service-date";

export const dynamic = "force-dynamic";

function classifyCarrier(line: string): { carrier: string; isReplacementBus: boolean } {
  if (/^ZKA\b/i.test(line)) {
    return { carrier: "ZKA (autobus zastępczy)", isReplacementBus: true };
  }
  if (/^(IC|TLK|EIC|EIP|EC|EN)\b/i.test(line)) {
    return { carrier: "PKP Intercity", isReplacementBus: false };
  }
  if (/^S\d/i.test(line)) {
    return { carrier: "SKM Szczecin / Polregio", isReplacementBus: false };
  }
  return { carrier: "Polregio", isReplacementBus: false };
}

/**
 * Zwraca pełne szczegóły klikniętego pociągu na mapie kolei:
 * dokładny przebieg torów (`RouteShape`), kompletną listę stacji z czasami rozkładowymi
 * i opóźnieniami PKP PLK GTFS-RT, przewoźnika oraz flagę `isReplacementBus` (ZKA).
 */
export async function GET(_request: NextRequest, context: { params: Promise<{ tripId: string }> }) {
  const { tripId } = await context.params;
  const cleanTripId = decodeURIComponent(tripId ?? "").trim();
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
    const midnightUnix = warsawMidnightUnix(clock.dateKey);
    const dateCompact = clock.dateKey.replace(/-/g, "");

    const [rtSnapshot, shapePoints] = await Promise.all([
      getRailRealtimeTripUpdates().catch(() => null),
      getRailTripShapePoints(cleanTripId),
    ]);

    const rtUpdate =
      rtSnapshot?.updates.get(`${cleanTripId}:${dateCompact}`) ?? rtSnapshot?.updates.get(cleanTripId);

    // Wykryj czy to kurs nocny (>= 24:00) z doby wczorajszej oglądany po północy
    const firstBaseSec = trip.stopTimes[0].departureSeconds ?? trip.stopTimes[0].arrivalSeconds ?? 0;
    const evalSec = nowSec < 4.5 * 3600 && firstBaseSec >= 18 * 3600 ? nowSec + 86_400 : nowSec;

    const stops = trip.stopTimes.map((st) => {
      const baseDep = st.departureSeconds ?? st.arrivalSeconds ?? 0;
      const baseArr = st.arrivalSeconds ?? st.departureSeconds ?? 0;
      const rt = resolveStopRealtime(rtUpdate, st.sequence, midnightUnix + baseDep, "departure");
      const effDep = baseDep + (rt.delaySeconds ?? 0);
      const effArr = baseArr + (rt.delaySeconds ?? 0);
      return {
        sequence: st.sequence,
        stopId: st.stop.externalId,
        name: st.stop.name,
        lat: Number(st.stop.latitude),
        lon: Number(st.stop.longitude),
        platformCode: null as string | null,
        scheduledTime: formatGtfsTime(baseDep),
        actualTime: formatGtfsTime(effDep),
        delayMinutes: rt.delaySeconds === null ? null : Math.round(rt.delaySeconds / 60),
        cancelled: rt.cancelled,
        passed: evalSec > effDep + 30,
        effArr,
        effDep,
      };
    });

    const nextIdx = stops.findIndex((s) => !s.passed);
    const { carrier, isReplacementBus } = classifyCarrier(trip.route.shortName);

    return NextResponse.json(
      {
        tripId: cleanTripId,
        line: trip.route.shortName,
        routeLongName: trip.route.longName,
        headsign: trip.headsign,
        carrier,
        isReplacementBus,
        realtimeAvailable: rtSnapshot !== null,
        track: shapePoints ?? stops.map((s) => [s.lat, s.lon] as [number, number]),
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
