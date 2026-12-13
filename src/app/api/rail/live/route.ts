import { NextResponse } from "next/server";

import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { classifyRailTrain, parseRailHeadsign, type RailCategory } from "@/lib/rail/config";
import { computeTrainPosition } from "@/lib/rail/live-position";
import { getRailRealtimeTripUpdates, getRailTripRealtimeUpdate } from "@/lib/rail/realtime";
import { getRailFeedIdCached, type RailShapeLatLng } from "@/lib/rail/shapes";
import { resolveStopRealtime } from "@/lib/zditm/realtime";
import { getActiveServiceIds } from "@/lib/zditm/schedule";
import { formatGtfsTime, shiftDateKey, warsawClock, warsawMidnightUnix, type Weekday } from "@/lib/zditm/service-date";

export const dynamic = "force-dynamic";

type RailCorridor = {
  points: [number, number][];
  isCrossBorderDe: boolean;
};

type CorridorCache = { savedAt: number; corridors: RailCorridor[] };
const globalForRailLive = globalThis as unknown as { __pasazerRailCorridorsV2?: CorridorCache };

type ActiveTrainRow = {
  tripId: string;
  tripExternalId: string;
  shapeExternalId: string | null;
  line: string;
  routeLongName: string | null;
  headsign: string | null;
  sequence: number;
  stopName: string;
  stopExternalId: string;
  lat: number;
  lon: number;
  arrivalSeconds: number | null;
  departureSeconds: number | null;
};

type EstimatedTrain = {
  tripId: string;
  serviceDate: string;
  line: string;
  routeLongName: string | null;
  headsign: string | null;
  destination: string;
  trainName: string | null;
  trainCode: string | null;
  carrier: string;
  category: RailCategory;
  colorHex: string;
  isReplacementBus: boolean;
  isCrossBorderDe: boolean;
  lat: number;
  lon: number;
  bearing: number | null;
  originStop: string;
  finalStop: string;
  previousStop: string;
  nextStop: string;
  nextArrivalTime: string;
  stopsTotal: number;
  stopsRemaining: number;
  progressPct: number;
  delayMinutes: number | null;
  status: "running" | "boarding";
  snappedToTrack: boolean;
};

type NextTrainInfo = {
  line: string;
  headsign: string | null;
  station: string;
  departureTime: string;
};

/**
 * Buduje kompletną sieć wszystkich korytarzy torów z bazy regionu (wszystkie 413 kształtów -> deduplikowane,
 * dzięki czemu na mapie od razu widać CAŁĄ sieć Zachodniopomorskiego ORAZ korytarze transgraniczne do Niemiec:
 * Pasewalk / Löcknitz / Tantow / Angermünde, a także odnogę na lotnisko w Goleniowie!).
 */
async function getAllRegionalCorridors(feedId: string): Promise<RailCorridor[]> {
  const cached = globalForRailLive.__pasazerRailCorridorsV2;
  if (cached && Date.now() - cached.savedAt < 30 * 60_000) {
    return cached.corridors;
  }

  const shapes = await db.routeShape.findMany({
    where: { feedId },
    select: { pointsJson: true },
  });

  const parsedAll: { pts: [number, number][]; isCrossBorderDe: boolean }[] = [];
  for (const row of shapes) {
    try {
      const pts = JSON.parse(row.pointsJson) as [number, number][];
      if (Array.isArray(pts) && pts.length >= 2) {
        const isCrossBorderDe = pts.some((p) => p[1] < 14.36 && p[0] < 53.65);
        parsedAll.push({ pts, isCrossBorderDe });
      }
    } catch {
      // Pomijamy uszkodzony kształt
    }
  }

  // Fallback korytarzy dla relacji transgranicznych bez shape_id (np. ZKA Szczecin ↔ Tantow ↔ Casekow ↔ Passow / Angermünde)
  const deStops = await db.stop.findMany({
    where: { feedId, longitude: { lt: 14.36 }, latitude: { lt: 53.65 } },
    select: { id: true },
  });
  if (deStops.length > 0) {
    const shapelessDeTrips = await db.trip.findMany({
      where: {
        feedId,
        shapeExternalId: null,
        stopTimes: { some: { stopId: { in: deStops.map((s) => s.id) } } },
      },
      select: {
        id: true,
        stopTimes: {
          orderBy: { sequence: "asc" },
          select: { stop: { select: { latitude: true, longitude: true } } },
        },
      },
      take: 30,
    });
    for (const t of shapelessDeTrips) {
      const pts: [number, number][] = [];
      for (const st of t.stopTimes) {
        const lat = Number(st.stop.latitude);
        const lon = Number(st.stop.longitude);
        const prev = pts[pts.length - 1];
        if (!prev || prev[0] !== lat || prev[1] !== lon) {
          pts.push([lat, lon]);
        }
      }
      if (pts.length >= 2) {
        parsedAll.push({ pts, isCrossBorderDe: true });
      }
    }
  }

  // Priorytet: najpierw korytarze transgraniczne PL↔DE (żeby nigdy nie zostały ucięte przez limit),
  // następnie od najdłuższych kształtów polskich!
  parsedAll.sort((a, b) => {
    if (a.isCrossBorderDe !== b.isCrossBorderDe) return a.isCrossBorderDe ? -1 : 1;
    return b.pts.length - a.pts.length;
  });

  const corridors: RailCorridor[] = [];
  const seenKey = new Set<string>();
  const quant = (v: number) => Math.round(v * 14); // siatka ~7–8 km

  for (const entry of parsedAll) {
    const pts = entry.pts;
    const p0 = pts[0];
    const p1 = pts[Math.floor(pts.length / 3)];
    const p2 = pts[Math.floor((pts.length * 2) / 3)];
    const p3 = pts[pts.length - 1];
    // Klucz niezależny od kierunku jazdy (A->B == B->A), więc nie rysujemy tej samej linii 20 razy
    const fwd = `${quant(p0[0])},${quant(p0[1])}-${quant(p1[0])},${quant(p1[1])}-${quant(p2[0])},${quant(p2[1])}-${quant(p3[0])},${quant(p3[1])}`;
    const rev = `${quant(p3[0])},${quant(p3[1])}-${quant(p2[0])},${quant(p2[1])}-${quant(p1[0])},${quant(p1[1])}-${quant(p0[0])},${quant(p0[1])}`;
    const canon = fwd < rev ? fwd : rev;
    if (seenKey.has(canon)) continue;
    seenKey.add(canon);

    const step = pts.length > 80 ? 3 : pts.length > 30 ? 2 : 1;
    const light = pts.filter((_, i) => i === 0 || i === pts.length - 1 || i % step === 0);

    corridors.push({ points: light, isCrossBorderDe: entry.isCrossBorderDe });
    if (corridors.length >= 95) break;
  }

  globalForRailLive.__pasazerRailCorridorsV2 = { savedAt: Date.now(), corridors };
  return corridors;
}

async function collectActiveTrainsForDay(params: {
  feedId: string;
  serviceDate: Date;
  dateKey: string;
  weekday: Weekday;
  evalSec: number;
  rtSnapshot: Awaited<ReturnType<typeof getRailRealtimeTripUpdates>> | null;
  seenTripIds: Set<string>;
}): Promise<EstimatedTrain[]> {
  const { feedId, serviceDate, dateKey, weekday, evalSec, rtSnapshot, seenTripIds } = params;
  const activeServices = await getActiveServiceIds(feedId, serviceDate, weekday);
  if (activeServices.size === 0) return [];

  const midnightUnix = warsawMidnightUnix(dateKey);
  const dateCompact = dateKey.replace(/-/g, "");
  // Szukaj wyłącznie kursów realnie obejmujących bieżącą chwilę (z buforem +15 min przed odjazdem i do 3 h opóźnienia po przyjeździe)
  const minDepCeiling = evalSec + 15 * 60;
  const maxArrFloor = evalSec - 180 * 60;

  const candidateTrips = await db.$queryRaw<{ id: string }[]>`
    SELECT t."id"
    FROM "Trip" t
    JOIN "StopTime" st ON st."tripId" = t."id"
    WHERE t."feedId" = ${feedId}
      AND t."serviceId" IN (${Prisma.join([...activeServices])})
    GROUP BY t."id"
    HAVING MIN(COALESCE(st."departureSeconds", st."arrivalSeconds")) <= ${minDepCeiling}
       AND MAX(COALESCE(st."arrivalSeconds", st."departureSeconds")) >= ${maxArrFloor}
    LIMIT 400
  `;
  if (candidateTrips.length === 0) return [];

  const rows = await db.$queryRaw<ActiveTrainRow[]>`
    SELECT
      t."id" AS "tripId",
      t."externalId" AS "tripExternalId",
      t."shapeExternalId",
      r."shortName" AS "line",
      r."longName" AS "routeLongName",
      t."headsign",
      st."sequence",
      s."name" AS "stopName",
      s."externalId" AS "stopExternalId",
      CAST(s."latitude" AS DOUBLE PRECISION) AS "lat",
      CAST(s."longitude" AS DOUBLE PRECISION) AS "lon",
      st."arrivalSeconds",
      st."departureSeconds"
    FROM "StopTime" st
    JOIN "Trip" t ON t."id" = st."tripId"
    JOIN "Route" r ON r."id" = t."routeId"
    JOIN "Stop" s ON s."id" = st."stopId"
    WHERE st."tripId" IN (${Prisma.join(candidateTrips.map((t) => t.id))})
    ORDER BY t."id" ASC, st."sequence" ASC
  `;

  const byTrip = new Map<string, ActiveTrainRow[]>();
  const shapeIds = new Set<string>();
  for (const row of rows) {
    let arr = byTrip.get(row.tripId);
    if (!arr) {
      arr = [];
      byTrip.set(row.tripId, arr);
    }
    arr.push(row);
    if (row.shapeExternalId) shapeIds.add(row.shapeExternalId);
  }

  const shapeByExtId = new Map<string, RailShapeLatLng[]>();
  if (shapeIds.size > 0) {
    const shapes = await db.routeShape.findMany({
      where: { feedId, shapeExternalId: { in: [...shapeIds] } },
      select: { shapeExternalId: true, pointsJson: true },
    });
    for (const sh of shapes) {
      try {
        const pts = JSON.parse(sh.pointsJson) as RailShapeLatLng[];
        if (Array.isArray(pts) && pts.length >= 2) {
          shapeByExtId.set(sh.shapeExternalId, pts);
        }
      } catch {
        // Ignoruj
      }
    }
  }

  const out: EstimatedTrain[] = [];

  for (const stops of byTrip.values()) {
    if (stops.length < 2) continue;
    const sample = stops[0];
    if (seenTripIds.has(sample.tripExternalId)) continue;

    const rtUpdate = getRailTripRealtimeUpdate(rtSnapshot?.updates, sample.tripExternalId, dateCompact);

    const timed = stops.map((s) => {
      const baseDep = s.departureSeconds ?? s.arrivalSeconds ?? 0;
      const baseArr = s.arrivalSeconds ?? s.departureSeconds ?? 0;
      const rtDep = resolveStopRealtime(rtUpdate, s.sequence, midnightUnix + baseDep, "departure");
      const rtArr = resolveStopRealtime(rtUpdate, s.sequence, midnightUnix + baseArr, "arrival");
      const depDelay = rtDep.delaySeconds ?? rtArr.delaySeconds;
      const arrDelay = rtArr.delaySeconds ?? rtDep.delaySeconds;
      return {
        stopName: s.stopName,
        lat: s.lat,
        lon: s.lon,
        cancelled: rtDep.cancelled || rtArr.cancelled,
        delaySec: depDelay ?? arrDelay,
        effArr: baseArr + (arrDelay ?? 0),
        effDep: baseDep + (depDelay ?? 0),
      };
    });

    const trackShape = sample.shapeExternalId ? shapeByExtId.get(sample.shapeExternalId) : undefined;
    const computed = computeTrainPosition(timed, evalSec, trackShape);
    if (!computed) continue;

    const parsedHead = parseRailHeadsign(sample.headsign);
    const stopNames = timed.map((s) => s.stopName);
    const cls = classifyRailTrain(sample.line, sample.headsign, stopNames);

    seenTripIds.add(sample.tripExternalId);
    out.push({
      tripId: sample.tripExternalId,
      serviceDate: dateKey,
      line: sample.line,
      routeLongName: sample.routeLongName,
      headsign: sample.headsign,
      destination: parsedHead.destination,
      trainName: parsedHead.trainName,
      trainCode: parsedHead.trainCode,
      carrier: cls.carrier,
      category: cls.category,
      colorHex: cls.colorHex,
      isReplacementBus: cls.isReplacementBus,
      isCrossBorderDe: cls.isCrossBorderDe,
      lat: computed.lat,
      lon: computed.lon,
      bearing: computed.bearing,
      originStop: computed.originStop,
      finalStop: computed.finalStop,
      previousStop: computed.previousStop,
      nextStop: computed.nextStop,
      nextArrivalTime: formatGtfsTime(computed.nextArrivalSec),
      stopsTotal: computed.stopsTotal,
      stopsRemaining: computed.stopsRemaining,
      progressPct: computed.progressPct,
      delayMinutes: computed.activeDelaySec === null ? null : Math.round(computed.activeDelaySec / 60),
      status: computed.status,
      snappedToTrack: computed.snappedToTrack,
    });
  }

  return out;
}

async function findNextScheduledTrain(
  feedId: string,
  serviceDate: Date,
  weekday: Weekday,
  afterSec: number,
): Promise<NextTrainInfo | null> {
  const activeServices = await getActiveServiceIds(feedId, serviceDate, weekday);
  if (activeServices.size === 0) return null;
  const upcoming = await db.$queryRaw<
    { line: string; headsign: string | null; station: string; dep: number }[]
  >`
    SELECT r."shortName" AS "line", t."headsign", s."name" AS "station",
           COALESCE(st."departureSeconds", st."arrivalSeconds")::int AS "dep"
    FROM "StopTime" st
    JOIN "Trip" t ON t."id" = st."tripId"
    JOIN "Route" r ON r."id" = t."routeId"
    JOIN "Stop" s ON s."id" = st."stopId"
    WHERE t."feedId" = ${feedId}
      AND t."serviceId" IN (${Prisma.join([...activeServices])})
      AND st."pickupAllowed" = true
      AND COALESCE(st."departureSeconds", st."arrivalSeconds") > ${afterSec}
    ORDER BY COALESCE(st."departureSeconds", st."arrivalSeconds") ASC
    LIMIT 1
  `;
  if (!upcoming[0]) return null;
  return {
    line: upcoming[0].line,
    headsign: upcoming[0].headsign,
    station: upcoming[0].station,
    departureTime: formatGtfsTime(upcoming[0].dep),
  };
}

/**
 * Zwraca aktywne pociągi w woj. zachodniopomorskim i korytarzach przygranicznych PL↔DE
 * wraz ze WSZYSTKIMI korytarzami torów regionu, oficjalnymi kodami pociągów PKP PLK
 * oraz rozróżnieniem przewoźników (Polregio, SKM, PKP Intercity, PL↔DE, ZKA).
 */
export async function GET() {
  try {
    const feedId = await getRailFeedIdCached();
    if (!feedId) {
      return NextResponse.json({ trains: [], corridors: [], fetchedAt: new Date().toISOString() });
    }

    const clock = warsawClock();
    const nowSec = clock.secondsSinceMidnight;
    const [rtSnapshot, corridors] = await Promise.all([
      getRailRealtimeTripUpdates().catch(() => null),
      getAllRegionalCorridors(feedId),
    ]);

    const seenTripIds = new Set<string>();
    const trains: EstimatedTrain[] = [];

    if (nowSec < 12 * 3600) {
      const yesterday = shiftDateKey(clock.dateKey, -1);
      const overnight = await collectActiveTrainsForDay({
        feedId,
        serviceDate: yesterday.date,
        dateKey: yesterday.dateKey,
        weekday: yesterday.weekday,
        evalSec: nowSec + 86_400,
        rtSnapshot,
        seenTripIds,
      });
      trains.push(...overnight);
    }

    const todayTrains = await collectActiveTrainsForDay({
      feedId,
      serviceDate: clock.date,
      dateKey: clock.dateKey,
      weekday: clock.weekday,
      evalSec: nowSec,
      rtSnapshot,
      seenTripIds,
    });
    trains.push(...todayTrains);

    let nextTrain: NextTrainInfo | null = null;
    if (trains.length === 0) {
      nextTrain = await findNextScheduledTrain(feedId, clock.date, clock.weekday, nowSec);
      if (!nextTrain) {
        const tomorrow = shiftDateKey(clock.dateKey, 1);
        nextTrain = await findNextScheduledTrain(feedId, tomorrow.date, tomorrow.weekday, -1);
      }
    }

    return NextResponse.json(
      {
        trains,
        corridors,
        nextTrain,
        clockTime: formatGtfsTime(nowSec),
        realtimeAvailable: rtSnapshot !== null,
        fetchedAt: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch {
    return NextResponse.json({ trains: [], corridors: [], error: "Nie udało się załadować mapy pociągów." }, { status: 502 });
  }
}
