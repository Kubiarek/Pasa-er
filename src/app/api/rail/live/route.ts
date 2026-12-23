import { NextRequest, NextResponse } from "next/server";

import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { classifyRailTrain, parseRailHeadsign, type RailCategory } from "@/lib/rail/config";
import { resolveTrainKinematicsProfile, type TrainMotionPhase } from "@/lib/rail/kinematics";
import { computeTrainPosition } from "@/lib/rail/live-position";
import { getOsmRailCorridors, routeAlongOsmRailNetwork } from "@/lib/rail/osm-tracks";
import { getRailRealtimeTripUpdates, getRailTripRealtimeUpdate } from "@/lib/rail/realtime";
import {
  canonicalWaypointsKey,
  dedupeWaypoints,
  filterRedundantStraightCorridors,
  isStraightFallbackShape,
  routeRoadGeometry,
  undirectedWaypointsKey,
} from "@/lib/rail/road-geometry";
import { getRailFeedIdCached, type RailShapeLatLng } from "@/lib/rail/shapes";
import { resolveStopRealtime } from "@/lib/zditm/realtime";
import { getActiveServiceIds } from "@/lib/zditm/schedule";
import { formatGtfsTime, shiftDateKey, warsawClock, warsawMidnightUnix, type Weekday } from "@/lib/zditm/service-date";

export const dynamic = "force-dynamic";

type RailCorridor = {
  points: [number, number][];
  isCrossBorderDe: boolean;
  isReplacementBus?: boolean;
};

type CorridorCache = { savedAt: number; ttlMs: number; corridors: RailCorridor[] };
const globalForRailLive = globalThis as unknown as { __pasazerRailCorridorsV3?: CorridorCache };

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
  speedKmh: number | null;
  motionPhase: TrainMotionPhase;
  tractionLabel: string | null;
};

type NextTrainInfo = {
  line: string;
  headsign: string | null;
  station: string;
  departureTime: string;
};

/**
 * Zwraca czystą, zdeduplikowaną sieć rzeczywistych torów kolejowych OpenStreetMap dla regionu
 * (1 gładka linia na każdy fizyczny korytarz pasażerski — zero 20 nakładających się kresek ani kwadratowych skrótów)
 * oraz osobno korytarze autobusów zastępczych ZKA poprowadzone po realnych drogach OSRM.
 */
async function getAllRegionalCorridors(feedId: string): Promise<RailCorridor[]> {
  const cached = globalForRailLive.__pasazerRailCorridorsV3;
  if (cached && Date.now() - cached.savedAt < cached.ttlMs) {
    return cached.corridors;
  }

  // 1. Bazowa sieć kolejowa z rzeczywistych torów OSM (już zdeduplikowana topologicznie na poziomie odcinków!)
  const corridors: RailCorridor[] = getOsmRailCorridors().map((c) => ({
    points: c.points,
    isCrossBorderDe: c.isCrossBorderDe,
  }));

  // 2. Korytarze autobusów zastępczych ZKA / BUS (np. Szczecin ↔ Angermünde lub Białogard ↔ Kołobrzeg) po realnych drogach OSRM
  const busTrips = await db.trip.findMany({
    where: {
      feedId,
      route: {
        OR: [
          { shortName: { startsWith: "ZKA", mode: "insensitive" } },
          { shortName: { startsWith: "BUS", mode: "insensitive" } },
        ],
      },
    },
    select: {
      stopTimes: {
        orderBy: { sequence: "asc" },
        select: { stop: { select: { latitude: true, longitude: true } } },
      },
    },
    take: 120,
  });

  const busCandidates = new Map<string, { pts: [number, number][]; isCrossBorderDe: boolean }>();
  for (const t of busTrips) {
    const rawPts: [number, number][] = t.stopTimes.map((st) => [
      Number(st.stop.latitude),
      Number(st.stop.longitude),
    ]);
    const clean = dedupeWaypoints(rawPts);
    if (clean.length < 2) continue;
    const uKey = undirectedWaypointsKey(clean);
    if (!busCandidates.has(uKey)) {
      const isCrossBorderDe = clean.some((p) => p[1] < 14.36 && p[0] < 53.65);
      busCandidates.set(uKey, { pts: clean, isCrossBorderDe });
    }
  }

  let hadRoutingFallback = false;
  if (busCandidates.size > 0) {
    const uniqueBus = [...busCandidates.values()]
      .sort((a, b) => b.pts.length - a.pts.length)
      .slice(0, 8);

    const routedBus = await Promise.all(
      uniqueBus.map(async (cand) => {
        const roadPts = await routeRoadGeometry(cand.pts);
        if (roadPts && roadPts.length >= 2) {
          return {
            pts: roadPts,
            isCrossBorderDe: cand.isCrossBorderDe,
            routed: true,
          };
        }
        hadRoutingFallback = true;
        return {
          pts: cand.pts,
          isCrossBorderDe: cand.isCrossBorderDe,
          routed: false,
        };
      }),
    );

    const cleanedBus = filterRedundantStraightCorridors(routedBus);
    for (const entry of cleanedBus) {
      if (entry.pts.length < 2) continue;
      corridors.push({
        points: entry.pts,
        isCrossBorderDe: entry.isCrossBorderDe,
        isReplacementBus: true,
      });
    }
  }

  globalForRailLive.__pasazerRailCorridorsV3 = {
    savedAt: Date.now(),
    ttlMs: hadRoutingFallback ? 60_000 : 30 * 60_000,
    corridors,
  };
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

  type PreparedTrip = {
    sample: ActiveTrainRow;
    timed: {
      stopName: string;
      lat: number;
      lon: number;
      cancelled: boolean;
      delaySec: number | null;
      effArr: number;
      effDep: number;
    }[];
    existingShape: RailShapeLatLng[] | undefined;
    osmTrack: RailShapeLatLng[] | undefined;
    roadKey: string | null;
    roadWaypoints: RailShapeLatLng[] | null;
  };

  const prepared: PreparedTrip[] = [];
  const roadLookups = new Map<string, RailShapeLatLng[]>();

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

    const activeStops = timed.filter((s) => !s.cancelled);
    if (activeStops.length < 2) continue;
    const firstDep = activeStops[0].effDep;
    const lastArr = activeStops[activeStops.length - 1].effArr;
    // Wstępne sito czasu, żeby nie pytać OSRM dla nieaktywnych kursów
    if (evalSec < firstDep - 15 * 60 || evalSec > lastArr + 5 * 60) continue;

    const existingShape = sample.shapeExternalId ? shapeByExtId.get(sample.shapeExternalId) : undefined;
    const isBusRoute = /^(ZKA|BUS)\b/i.test(sample.line.trim());
    const stopCoords = activeStops.map((s) => [s.lat, s.lon] as RailShapeLatLng);
    const osmTrack = !isBusRoute
      ? (routeAlongOsmRailNetwork(stopCoords, existingShape) ?? undefined)
      : undefined;
    const needsRoadGeometry = isBusRoute || (!osmTrack && (!existingShape || isStraightFallbackShape(existingShape)));

    let roadKey: string | null = null;
    let roadWaypoints: RailShapeLatLng[] | null = null;
    if (needsRoadGeometry) {
      const cleanPts = dedupeWaypoints(stopCoords);
      if (cleanPts.length >= 2) {
        roadKey = canonicalWaypointsKey(cleanPts);
        roadWaypoints = cleanPts;
        if (!roadLookups.has(roadKey) && roadLookups.size < 10) {
          roadLookups.set(roadKey, cleanPts);
        }
      }
    }

    prepared.push({ sample, timed, existingShape, osmTrack, roadKey, roadWaypoints });
  }

  const roadByKey = new Map<string, RailShapeLatLng[]>();
  if (roadLookups.size > 0) {
    const resolved = await Promise.all(
      [...roadLookups.entries()].map(async ([key, pts]) => ({
        key,
        road: await routeRoadGeometry(pts),
      })),
    );
    for (const item of resolved) {
      if (item.road && item.road.length >= 2) {
        roadByKey.set(item.key, item.road);
      }
    }
  }

  const out: EstimatedTrain[] = [];

  for (const item of prepared) {
    const { sample, timed } = item;
    const parsedHead = parseRailHeadsign(sample.headsign);
    const stopNames = timed.map((s) => s.stopName);
    const cls = classifyRailTrain(sample.line, sample.headsign, stopNames);
    const kinematicsProfile = resolveTrainKinematicsProfile({
      line: sample.line,
      category: cls.category,
      headsign: sample.headsign,
      trainCode: parsedHead.trainCode,
      trainName: parsedHead.trainName,
      isReplacementBus: cls.isReplacementBus,
      isCrossBorderDe: cls.isCrossBorderDe,
      stopsTotal: timed.length,
    });

    const trackShape = cls.isReplacementBus
      ? (item.roadKey ? roadByKey.get(item.roadKey) : undefined) ?? item.existingShape
      : item.osmTrack ?? (item.roadKey ? roadByKey.get(item.roadKey) : undefined) ?? item.existingShape;
    const computed = computeTrainPosition(timed, evalSec, trackShape, { kinematicsProfile });
    if (!computed) continue;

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
      speedKmh: computed.speedKmh,
      motionPhase: computed.motionPhase,
      tractionLabel: computed.tractionLabel,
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
export async function GET(request: NextRequest) {
  const rl = checkRateLimit(request, "rail-live", 90, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Zbyt wiele zapytań. Spróbuj ponownie za chwilę." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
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
