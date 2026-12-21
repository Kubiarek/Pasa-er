import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { isRailStopId } from "@/lib/rail/config";
import { getRailTripRealtimeUpdate } from "@/lib/rail/realtime";
import type { TransitAlert } from "./alerts";
import { matchServiceAlerts } from "./alerts";
import {
  filterRelevantCancelledTrips,
  type CancelledTripSummary,
  type EncounteredCancelledTrip,
} from "./cancelled-filter";
import { getOnDemandInfo, type LineMeta } from "./lines-meta";
import {
  computeTimetableSlice,
  hasIntermediateStopLoop,
  isRailBacktrackTransfer,
  sliceCoversRange,
  type TimetableSliceSpec,
} from "./raptor-slice";
import { isTripFullyCancelled, resolveStopRealtime, type RealtimeTripUpdate } from "./realtime";
import { getActiveServiceIds } from "./schedule";
import { formatGtfsTime, shiftDateKey, warsawMidnightUnix, type Weekday } from "./service-date";
import type { LiveVehicleSummary } from "./vehicles";

export type TravelStyle = "optimal" | "rush" | "relaxed";
export type TimeType = "depart" | "arrive";
export type TransitMode = "BUS" | "TRAM" | "TRAIN" | "COACH" | "FERRY";

export type RouteFilters = {
  directOnly?: boolean;
  tramsOnly?: boolean;
  excludeFast?: boolean;
  includeTrains?: boolean;
  trainsOnly?: boolean;
};

export type PlannerPoint = {
  label: string;
  stopName?: string;
  stopId?: string;
  latitude?: number;
  longitude?: number;
  isRail?: boolean;
};

export type NearbyStop = {
  id: string;
  externalId: string;
  name: string;
  latitude: number;
  longitude: number;
  walkMinutes: number;
  walkMeters: number;
  platformCode?: string | null;
};

export type LegStop = {
  name: string;
  externalId: string;
  lat: number;
  lon: number;
  time: string;
  scheduledTime: string;
};

export type PlannedLeg = {
  line: string;
  routeExternalId: string;
  tripExternalId: string;
  mode: TransitMode;
  direction: string | null;
  board: NearbyStop;
  alight: NearbyStop;
  stopsCount: number;
  stops: LegStop[];
  scheduledDepartureSeconds: number;
  scheduledArrivalSeconds: number;
  departureSeconds: number;
  arrivalSeconds: number;
  delayMinutes: number | null;
  realtimeApplied: boolean;
  transferWalkMinutes?: number;
  transferWalkMeters?: number;
  transferWalkDirection?: string;
  transferWaitMinutes?: number;
  scheduledTransferWaitMinutes?: number;
  transferRisk?: "ok" | "tight" | "threatened";
  tightTransfer?: boolean;
  onDemand?: {
    phone: string;
    leadMinutes: number;
    orderByTime: string;
    tooLateToOrder: boolean;
  };
  vehicleInfo?: LiveVehicleSummary;
};

export type PlannedJourney = {
  journeyKey: string;
  serviceDate: string;
  departureDate: string;
  arrivalDate: string;
  legs: PlannedLeg[];
  totalDurationMinutes: number;
  totalDepartureSeconds: number;
  totalArrivalSeconds: number;
  isFastest: boolean;
  isEarliestArrival: boolean;
  isBestArriveMatch: boolean;
  isDirect: boolean;
  hasTightTransfer: boolean;
  hasTransferRisk: boolean;
  lowArriveMargin: boolean;
  earlierByMinutes?: number;
  arriveBeforeMinutes?: number;
  arriveLateByMinutes?: number;
  bunchingNote?: string;
  alerts: Pick<TransitAlert, "id" | "header" | "description" | "effectLabel" | "severity" | "url">[];
};

export type PlanCursor = {
  kind: "after_departure" | "before_departure" | "after_arrival" | "before_arrival";
  seconds: number;
  anchorOtherSeconds?: number;
  minDepartureSeconds?: number;
  excludeKeys?: Set<string>;
};

export type WalkingOption = {
  minutes: number;
  meters: number;
};

type CompactStop = {
  idx: number;
  id: string;
  externalId: string;
  name: string;
  normalizedName: string;
  lat: number;
  lon: number;
  platformCode: string | null;
  isRail: boolean;
};

type CompactTrip = {
  tripIdx: number;
  id: string;
  externalId: string;
  routeExternalId: string;
  line: string;
  mode: TransitMode;
  headsign: string | null;
  dayOffset: number;
  stopIndices: number[];
  arrSec: number[];
  depSec: number[];
  pickup: boolean[];
  dropOff: boolean[];
  sequences: number[];
  stopPosMap: Map<number, number>; // stopIdx -> first pos on trip
};

type StopDepartureRef = {
  tripIdx: number;
  pos: number;
  depSec: number;
};

type Footpath = {
  toStopIdx: number;
  meters: number;
};

export type DayTimetable = {
  feedId: string;
  dateKey: string;
  loadedAt: number;
  sliceStartSec: number;
  sliceEndSec: number;
  stops: CompactStop[];
  stopIdxById: Map<string, number>;
  stopIdxByExternalId: Map<string, number>;
  stopIndicesByName: Map<string, number[]>;
  trips: CompactTrip[];
  departuresByStop: StopDepartureRef[][];
  footpaths: Footpath[][];
};

type ModeProfile = {
  maxRounds: number;
  walkSpeedMpm: number;
  minSameStopTransferSec: number;
  transferBufferSec: number;
  minDifferentStopTransferSec: number;
  maxTransferWalkMeters: number;
  maxTransferWaitSec: number;
  transferPenaltySec: number;
  allowTightTransfers: boolean;
  tightSlackThresholdSec: number;
};

const MODE_PROFILES: Record<TravelStyle, ModeProfile> = {
  optimal: {
    maxRounds: 5, // do 4 przesiadek — zawsze dowiezie nawet z najdalszych dzielnic; zbędne łańcuchy tnie filtr poniżej
    walkSpeedMpm: 75,
    minSameStopTransferSec: 210, // 3,5 min — wygodny zapas, bez biegania
    transferBufferSec: 180, // przejście + 3 min zapasu
    minDifferentStopTransferSec: 240,
    maxTransferWalkMeters: 320,
    maxTransferWaitSec: 30 * 60,
    transferPenaltySec: 5 * 60,
    allowTightTransfers: false, // w trybie optymalnym NIGDY nie wciskamy przesiadek na styk!
    tightSlackThresholdSec: 0,
  },
  rush: {
    maxRounds: 5, // aż do 4 przesiadek — całkowicie ignoruje bufory trybu optymalnego, szuka ekstremalnych okazji „na styk”
    walkSpeedMpm: 98, // szybki krok
    minSameStopTransferSec: 45, // nawet < 1 min na tym samym słupku
    transferBufferSec: 15, // przejście + 15 s (realne przesiadki na styk)
    minDifferentStopTransferSec: 60,
    maxTransferWalkMeters: 520,
    maxTransferWaitSec: 25 * 60,
    transferPenaltySec: 30, // czysta walka o najwcześniejszy przyjazd
    allowTightTransfers: true,
    tightSlackThresholdSec: 180,
  },
  relaxed: {
    maxRounds: 4, // do 3 przesiadek jeśli na dalekiej trasie nie da się inaczej
    walkSpeedMpm: 62, // spokojny spacer
    minSameStopTransferSec: 360, // min. 6 min zapasu na słupku
    transferBufferSec: 300, // przejście + 5 min zapasu
    minDifferentStopTransferSec: 420, // min. 7 min przy przejściu
    maxTransferWalkMeters: 260,
    maxTransferWaitSec: 40 * 60,
    transferPenaltySec: 12 * 60, // silny priorytet tras bezpośrednich, tramwajów i mniej zatłoczonych pojazdów (API v2)
    allowTightTransfers: false,
    tightSlackThresholdSec: 0,
  },
};

const TIMETABLE_CACHE_TTL_MS = 15 * 60_000;
const STATIC_NETWORK_TTL_MS = 60 * 60_000;
const SERVICE_IDS_TTL_MS = 15 * 60_000;
const MAX_CACHED_DAYS = 5;
const MAX_FOOTPATH_METERS = 650;
const MAX_ORIGIN_WALK_PRIMARY_METERS = 620;
const MAX_ORIGIN_WALK_FALLBACK_METERS = 1_050;
const MAX_RELAXED_NEARBY_METERS = 650;
const MAX_SHOW_MORE_NEARBY_METERS = 650;
const MAX_FALLBACK_NEARBY_METERS = 650;
const MAX_WALKING_ONLY_METERS = 1_650;
// Realistyczny mnożnik pieszy (chodniki, przejścia dla pieszych zamiast linii prostej „po ptasim locie”).
const WALK_DETOUR_FACTOR = 1.22;
const REALTIME_LOOKBACK_SEC = 20 * 60;
const LOOKBACK_WINDOW_SEC = 5 * 60; // do 5 min w tył na jedną "złotą" okazję

type StaticNetwork = {
  feedKey: string;
  loadedAt: number;
  stops: CompactStop[];
  stopIdxById: Map<string, number>;
  stopIdxByExternalId: Map<string, number>;
  stopIndicesByName: Map<string, number[]>;
  routeById: Map<string, { id: string; externalId: string; shortName: string; mode: string }>;
  footpaths: Footpath[][];
};

type InFlightTimetable = {
  sliceStartSec: number;
  sliceEndSec: number;
  promise: Promise<DayTimetable>;
};

const globalForRaptor = globalThis as unknown as {
  __pasazerRaptorCache?: Map<string, DayTimetable>;
  __pasazerRaptorInFlightV2?: Map<string, InFlightTimetable>;
  __pasazerStaticNetworkCache?: Map<string, StaticNetwork>;
  __pasazerStaticNetworkInFlight?: Map<string, Promise<StaticNetwork>>;
  __pasazerServiceIdsCache?: Map<string, { ids: Set<string>; savedAt: number }>;
};
const timetableCache = (globalForRaptor.__pasazerRaptorCache ??= new Map<string, DayTimetable>());
const timetableInFlight = (globalForRaptor.__pasazerRaptorInFlightV2 ??= new Map<string, InFlightTimetable>());
const staticNetworkCache = (globalForRaptor.__pasazerStaticNetworkCache ??= new Map<string, StaticNetwork>());
const staticNetworkInFlight = (globalForRaptor.__pasazerStaticNetworkInFlight ??= new Map<string, Promise<StaticNetwork>>());
const serviceIdsCache = (globalForRaptor.__pasazerServiceIdsCache ??= new Map<string, { ids: Set<string>; savedAt: number }>());

export function invalidateRaptorCache() {
  timetableCache.clear();
  staticNetworkCache.clear();
  serviceIdsCache.clear();
}

export function normalizePl(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase("pl-PL")
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function metersBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const radians = Math.PI / 180;
  const x = (b.lon - a.lon) * radians * Math.cos(((a.lat + b.lat) / 2) * radians);
  const y = (b.lat - a.lat) * radians;
  return Math.sqrt(x * x + y * y) * 6_371_000;
}

type AggregatedTripRow = {
  id: string;
  externalId: string;
  routeId: string;
  headsign: string | null;
  stopIds: string[];
  arrSecs: (number | null)[];
  depSecs: (number | null)[];
  pickups: boolean[];
  dropOffs: boolean[];
  sequences: number[];
};

async function getActiveServiceIdsCached(feedId: string, date: Date, dateKey: string, weekday: Weekday): Promise<Set<string>> {
  const key = `${feedId}:${dateKey}`;
  const cached = serviceIdsCache.get(key);
  if (cached && Date.now() - cached.savedAt < SERVICE_IDS_TTL_MS) {
    return cached.ids;
  }
  const ids = await getActiveServiceIds(feedId, date, weekday);
  serviceIdsCache.set(key, { ids, savedAt: Date.now() });
  while (serviceIdsCache.size > 40) {
    const oldest = serviceIdsCache.keys().next().value;
    if (!oldest) break;
    serviceIdsCache.delete(oldest);
  }
  return ids;
}

function buildFootpathsSpatialGrid(stops: CompactStop[]): Footpath[][] {
  const footpaths: Footpath[][] = Array.from({ length: stops.length }, () => []);
  // Rozmiar oczka >= MAX_FOOTPATH_METERS (650 m): ok. 780 m x 720 m w Szczecinie -> sprawdzamy tylko 3x3 sąsiednie komórki
  const cellLat = MAX_FOOTPATH_METERS / 111_000 + 0.0005;
  const cellLon = MAX_FOOTPATH_METERS / 65_000 + 0.0008;
  const grid = new Map<string, number[]>();

  for (let i = 0; i < stops.length; i += 1) {
    const cx = Math.floor(stops[i].lat / cellLat);
    const cy = Math.floor(stops[i].lon / cellLon);
    const key = `${cx}:${cy}`;
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(i);
  }

  for (let i = 0; i < stops.length; i += 1) {
    const a = stops[i];
    const cx = Math.floor(a.lat / cellLat);
    const cy = Math.floor(a.lon / cellLon);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const neighbors = grid.get(`${cx + dx}:${cy + dy}`);
        if (!neighbors) continue;
        for (const j of neighbors) {
          if (j <= i) continue;
          const b = stops[j];
          const meters = Math.round(metersBetween(a, b) * WALK_DETOUR_FACTOR);
          if (meters <= MAX_FOOTPATH_METERS) {
            footpaths[i].push({ toStopIdx: j, meters });
            footpaths[j].push({ toStopIdx: i, meters });
          }
        }
      }
    }
  }

  for (let i = 0; i < footpaths.length; i += 1) {
    if (footpaths[i].length > 1) {
      footpaths[i].sort((x, y) => x.meters - y.meters);
    }
  }
  return footpaths;
}

async function getStaticNetwork(feedIds: string[]): Promise<StaticNetwork> {
  const feedKey = [...feedIds].sort().join("+");
  const cached = staticNetworkCache.get(feedKey);
  if (cached && Date.now() - cached.loadedAt < STATIC_NETWORK_TTL_MS) {
    return cached;
  }
  const existing = staticNetworkInFlight.get(feedKey);
  if (existing) return existing;

  const promise = (async (): Promise<StaticNetwork> => {
    const [stopsRaw, routesRaw] = await Promise.all([
      db.stop.findMany({
        where: { feedId: { in: feedIds } },
        select: { id: true, externalId: true, name: true, latitude: true, longitude: true, parentExternalId: true },
      }),
      db.route.findMany({
        where: { feedId: { in: feedIds } },
        select: { id: true, externalId: true, shortName: true, mode: true },
      }),
    ]);

    const stops: CompactStop[] = stopsRaw.map((stop, idx) => ({
      idx,
      id: stop.id,
      externalId: stop.externalId,
      name: stop.name,
      normalizedName: normalizePl(stop.name),
      lat: Number(stop.latitude),
      lon: Number(stop.longitude),
      platformCode: stop.parentExternalId,
      isRail: isRailStopId(stop.externalId),
    }));

    const stopIdxById = new Map<string, number>();
    const stopIdxByExternalId = new Map<string, number>();
    const stopIndicesByName = new Map<string, number[]>();

    for (const stop of stops) {
      stopIdxById.set(stop.id, stop.idx);
      stopIdxByExternalId.set(stop.externalId, stop.idx);
      let bucket = stopIndicesByName.get(stop.normalizedName);
      if (!bucket) {
        bucket = [];
        stopIndicesByName.set(stop.normalizedName, bucket);
      }
      bucket.push(stop.idx);
    }

    const footpaths = buildFootpathsSpatialGrid(stops);
    const routeById = new Map(routesRaw.map((r) => [r.id, r]));

    const network: StaticNetwork = {
      feedKey,
      loadedAt: Date.now(),
      stops,
      stopIdxById,
      stopIdxByExternalId,
      stopIndicesByName,
      routeById,
      footpaths,
    };
    staticNetworkCache.set(feedKey, network);
    return network;
  })().finally(() => {
    staticNetworkInFlight.delete(feedKey);
  });

  staticNetworkInFlight.set(feedKey, promise);
  return promise;
}

async function queryAggregatedTrips(
  pairs: { feedId: string; serviceIds: string[] }[],
  minEndSec: number | null,
  maxStartSec: number | null,
): Promise<AggregatedTripRow[]> {
  if (pairs.length === 0) return [];
  const predicates = pairs.map(
    (p) => Prisma.sql`(t."feedId" = ${p.feedId} AND t."serviceId" IN (${Prisma.join(p.serviceIds)}))`,
  );
  const havingParts: Prisma.Sql[] = [Prisma.sql`COUNT(*) >= 2`];
  if (minEndSec !== null) {
    havingParts.push(Prisma.sql`MAX(COALESCE(st."arrivalSeconds", st."departureSeconds")) >= ${minEndSec}`);
  }
  if (maxStartSec !== null) {
    havingParts.push(Prisma.sql`MIN(COALESCE(st."departureSeconds", st."arrivalSeconds")) <= ${maxStartSec}`);
  }

  return db.$queryRaw<AggregatedTripRow[]>`
    SELECT
      t."id",
      t."externalId",
      t."routeId",
      t."headsign",
      array_agg(st."stopId" ORDER BY st."sequence") AS "stopIds",
      array_agg(COALESCE(st."arrivalSeconds", st."departureSeconds")::int ORDER BY st."sequence") AS "arrSecs",
      array_agg(COALESCE(st."departureSeconds", st."arrivalSeconds")::int ORDER BY st."sequence") AS "depSecs",
      array_agg(st."pickupAllowed" ORDER BY st."sequence") AS "pickups",
      array_agg(st."dropOffAllowed" ORDER BY st."sequence") AS "dropOffs",
      array_agg(st."sequence"::int ORDER BY st."sequence") AS "sequences"
    FROM "Trip" t
    JOIN "StopTime" st ON st."tripId" = t."id"
    WHERE (${Prisma.join(predicates, " OR ")})
    GROUP BY t."id", t."externalId", t."routeId", t."headsign"
    HAVING ${Prisma.join(havingParts, " AND ")}
  `;
}

async function buildDayTimetable(
  feedIds: string[],
  date: Date,
  dateKey: string,
  weekday: Weekday,
  slice: TimetableSliceSpec,
): Promise<DayTimetable> {
  const prevDay = slice.needPrevDay ? shiftDateKey(dateKey, -1) : null;
  const nextDay = slice.needNextDay ? shiftDateKey(dateKey, 1) : null;

  const [network, activeServiceLists, prevActiveServiceLists, nextActiveServiceLists] = await Promise.all([
    getStaticNetwork(feedIds),
    Promise.all(feedIds.map((fid) => getActiveServiceIdsCached(fid, date, dateKey, weekday))),
    prevDay
      ? Promise.all(feedIds.map((fid) => getActiveServiceIdsCached(fid, prevDay.date, prevDay.dateKey, prevDay.weekday)))
      : Promise.resolve([] as Set<string>[]),
    nextDay
      ? Promise.all(feedIds.map((fid) => getActiveServiceIdsCached(fid, nextDay.date, nextDay.dateKey, nextDay.weekday)))
      : Promise.resolve([] as Set<string>[]),
  ]);

  const buildFeedServicePairs = (lists: Set<string>[]) =>
    feedIds
      .map((fid, idx) => ({ feedId: fid, serviceIds: [...(lists[idx] ?? [])] }))
      .filter((entry) => entry.serviceIds.length > 0);

  const todayPairs = buildFeedServicePairs(activeServiceLists);
  const prevPairs = slice.needPrevDay ? buildFeedServicePairs(prevActiveServiceLists) : [];
  const nextPairs = slice.needNextDay ? buildFeedServicePairs(nextActiveServiceLists) : [];

  // Jedna równoległa fala zagregowanych zapytań SQL (25x mniej wierszy po sieci, zero zapytań EXISTS)
  const [todayRows, prevRows, nextRows] = await Promise.all([
    queryAggregatedTrips(todayPairs, slice.todayMinSec, slice.todayMaxSec),
    slice.needPrevDay ? queryAggregatedTrips(prevPairs, slice.prevMinRawSec, null) : Promise.resolve([]),
    slice.needNextDay ? queryAggregatedTrips(nextPairs, null, slice.nextMaxRawSec) : Promise.resolve([]),
  ]);

  const { stops, stopIdxById, stopIdxByExternalId, stopIndicesByName, routeById, footpaths } = network;
  const trips: CompactTrip[] = [];
  const departuresByStop: StopDepartureRef[][] = Array.from({ length: stops.length }, () => []);

  const ingestRows = (rows: AggregatedTripRow[], dayOffset: number) => {
    for (const row of rows) {
      const route = routeById.get(row.routeId);
      if (!route || !Array.isArray(row.stopIds) || row.stopIds.length < 2) continue;

      const stopIndices: number[] = [];
      const arrSec: number[] = [];
      const depSec: number[] = [];
      const pickup: boolean[] = [];
      const dropOff: boolean[] = [];
      const sequences: number[] = [];
      const stopPosMap = new Map<number, number>();

      const len = row.stopIds.length;
      for (let i = 0; i < len; i += 1) {
        const sIdx = stopIdxById.get(row.stopIds[i]);
        if (sIdx === undefined) continue;
        const rawArr = row.arrSecs[i];
        const rawDep = row.depSecs[i];
        if (rawDep === null || rawDep === undefined || rawArr === null || rawArr === undefined) continue;

        const pos = stopIndices.length;
        stopIndices.push(sIdx);
        arrSec.push(rawArr + dayOffset);
        depSec.push(rawDep + dayOffset);
        pickup.push(Boolean(row.pickups[i]));
        dropOff.push(Boolean(row.dropOffs[i]));
        sequences.push(row.sequences[i] ?? i + 1);
        if (!stopPosMap.has(sIdx)) stopPosMap.set(sIdx, pos);
      }

      if (stopIndices.length < 2) continue;
      const tripIdx = trips.length;
      trips.push({
        tripIdx,
        id: row.id,
        externalId: row.externalId,
        routeExternalId: route.externalId,
        line: route.shortName,
        mode: route.mode as TransitMode,
        headsign: row.headsign,
        dayOffset,
        stopIndices,
        arrSec,
        depSec,
        pickup,
        dropOff,
        sequences,
        stopPosMap,
      });

      for (let pos = 0; pos < stopIndices.length - 1; pos += 1) {
        if (!pickup[pos]) continue;
        departuresByStop[stopIndices[pos]].push({
          tripIdx,
          pos,
          depSec: depSec[pos],
        });
      }
    }
  };

  ingestRows(todayRows, 0);
  if (prevRows.length) ingestRows(prevRows, -86_400);
  if (nextRows.length) ingestRows(nextRows, 86_400);

  for (const bucket of departuresByStop) {
    if (bucket.length > 1) bucket.sort((a, b) => a.depSec - b.depSec);
  }

  return {
    feedId: network.feedKey,
    dateKey,
    loadedAt: Date.now(),
    sliceStartSec: slice.sliceStartSec,
    sliceEndSec: slice.sliceEndSec,
    stops,
    stopIdxById,
    stopIdxByExternalId,
    stopIndicesByName,
    trips,
    departuresByStop,
    footpaths,
  };
}

async function getDayTimetable(
  feedIds: string[],
  date: Date,
  dateKey: string,
  weekday: Weekday,
  range?: { anchorSec: number; reqMinSec: number; reqMaxSec: number },
): Promise<DayTimetable> {
  const uniqueIds = [...new Set(feedIds)].sort();
  const key = `${uniqueIds.join("+")}:${dateKey}`;
  const reqMin = range?.reqMinSec ?? 0;
  const reqMax = range?.reqMaxSec ?? 86_400;
  const anchorSec = range?.anchorSec ?? Math.round((reqMin + reqMax) / 2);

  const cached = timetableCache.get(key);
  if (cached && Date.now() - cached.loadedAt < TIMETABLE_CACHE_TTL_MS && sliceCoversRange(cached, reqMin, reqMax)) {
    return cached;
  }

  const existingInFlight = timetableInFlight.get(key);
  if (existingInFlight && sliceCoversRange(existingInFlight, reqMin, reqMax)) {
    return existingInFlight.promise;
  }

  // Jeśli istnieje już świeży wycinek z innej pory dnia, rozszerzamy go do unii obu przedziałów
  const freshCached = cached && Date.now() - cached.loadedAt < TIMETABLE_CACHE_TTL_MS ? cached : null;
  const mergedMin = freshCached ? Math.min(reqMin, freshCached.sliceStartSec) : reqMin;
  const mergedMax = freshCached ? Math.max(reqMax, freshCached.sliceEndSec) : reqMax;
  const slice = computeTimetableSlice({ anchorSec, reqMinSec: mergedMin, reqMaxSec: mergedMax });

  const promise = buildDayTimetable(uniqueIds, date, dateKey, weekday, slice)
    .then((tt) => {
      timetableCache.set(key, tt);
      while (timetableCache.size > MAX_CACHED_DAYS) {
        const oldest = timetableCache.keys().next().value;
        if (!oldest) break;
        timetableCache.delete(oldest);
      }
      return tt;
    })
    .finally(() => {
      const cur = timetableInFlight.get(key);
      if (cur?.promise === promise) timetableInFlight.delete(key);
    });

  timetableInFlight.set(key, {
    sliceStartSec: slice.sliceStartSec,
    sliceEndSec: slice.sliceEndSec,
    promise,
  });
  return promise;
}

/**
 * Umożliwia równoległe załadowanie wycinka rozkładu w tym samym czasie, gdy lecą zapytania
 * HTTP po dane realtime (GTFS-RT, pojazdy, alerty) — eliminuje kaskadę na zimnym starcie!
 */
export async function preloadDayTimetable(params: {
  feedId: string;
  extraFeedIds?: string[];
  serviceDate: Date;
  dateKey: string;
  weekday: Weekday;
  anchorSec: number;
  reqMinSec: number;
  reqMaxSec: number;
}): Promise<DayTimetable> {
  const feedIds = params.extraFeedIds?.length ? [params.feedId, ...params.extraFeedIds] : [params.feedId];
  return getDayTimetable(feedIds, params.serviceDate, params.dateKey, params.weekday, {
    anchorSec: params.anchorSec,
    reqMinSec: params.reqMinSec,
    reqMaxSec: params.reqMaxSec,
  });
}

function lowerBound(arr: StopDepartureRef[], minDepSec: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].depSec < minDepSec) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

type RawLegStep = {
  tripIdx: number;
  boardPos: number;
  alightPos: number;
  boardStopIdx: number;
  alightStopIdx: number;
  scheduledDep: number;
  scheduledArr: number;
  dep: number;
  arr: number;
  delayMinutes: number | null;
  realtimeApplied: boolean;
  transferWalkMeters: number;
  transferWalkMinutes: number;
  transferWaitSec: number;
  tightTransfer: boolean;
};

type CandidatePath = {
  dedupKey: string;
  patternKey: string;
  steps: RawLegStep[];
  originWalkMin: number;
  originWalkMeters: number;
  destWalkMin: number;
  destWalkMeters: number;
  totalDep: number;
  totalArr: number;
  totalDurationMin: number;
  transfers: number;
  totalWalkMeters: number;
  hasTightTransfer: boolean;
  hasUnbookableOnDemand: boolean;
  earlierByMinutes?: number;
  bunchingNote?: string;
  score: number;
};

type RaptorParent = {
  prevStopIdx: number;
  transferFromStopIdx: number;
  transferWalkMeters: number;
  transferWalkMinutes: number;
  transferWaitSec: number;
  tightTransfer: boolean;
  tripIdx: number;
  boardPos: number;
  alightPos: number;
  scheduledDep: number;
  scheduledArr: number;
  dep: number;
  arr: number;
  delayMinutes: number | null;
  realtimeApplied: boolean;
};

export type { CancelledTripSummary };

export async function planRaptorJourneys(params: {
  feedId: string;
  extraFeedIds?: string[];
  serviceDate: Date;
  dateKey: string;
  weekday: Weekday;
  afterSeconds: number;
  nowSeconds: number;
  nowRelativeToServiceDate?: number | null;
  isToday: boolean;
  timeType?: TimeType;
  direction: "earlier" | "later";
  mode: TravelStyle;
  showMore: boolean;
  filters?: RouteFilters;
  windowMinutes?: number;
  strictCursor?: PlanCursor | null;
  forceNearbyRadiusMeters?: number;
  origin: PlannerPoint;
  destination: PlannerPoint;
  realtimeMap: Map<string, RealtimeTripUpdate> | null;
  railRealtimeMap?: Map<string, RealtimeTripUpdate> | null;
  vehiclesByTripId?: Map<string, LiveVehicleSummary>;
  allAlerts: TransitAlert[];
  linesMeta: Map<string, LineMeta>;
  timetable?: DayTimetable;
}): Promise<{
  journeys: PlannedJourney[];
  walkingOption: WalkingOption | null;
  skippedCancelledCount: number;
  cancelledTrips: CancelledTripSummary[];
  originStopsCount: number;
  destinationStopsCount: number;
}> {
  const {
    feedId,
    extraFeedIds,
    serviceDate,
    dateKey,
    weekday,
    afterSeconds,
    nowSeconds,
    nowRelativeToServiceDate,
    isToday,
    timeType = "depart",
    direction,
    mode,
    showMore,
    filters,
    windowMinutes,
    strictCursor = null,
    forceNearbyRadiusMeters,
    origin,
    destination,
    realtimeMap,
    railRealtimeMap = null,
    vehiclesByTripId,
    allAlerts,
    linesMeta,
    timetable,
  } = params;

  const effectiveNowRel = nowRelativeToServiceDate !== undefined ? nowRelativeToServiceDate : isToday ? nowSeconds : null;
  const isRealtimeDay = effectiveNowRel !== null;

  const feedIds = extraFeedIds?.length ? [feedId, ...extraFeedIds] : [feedId];
  const estWinSec = (windowMinutes ?? (strictCursor ? 240 : timeType === "arrive" ? 180 : 120)) * 60;
  const estAnchor = strictCursor ? strictCursor.seconds : afterSeconds;
  const estMinSec =
    strictCursor?.kind === "after_departure"
      ? estAnchor - 30 * 60
      : estAnchor - estWinSec - 60 * 60;
  const estMaxSec =
    strictCursor?.kind === "before_departure" || strictCursor?.kind === "before_arrival"
      ? estAnchor + 90 * 60
      : estAnchor + estWinSec + 120 * 60;

  const tt =
    timetable && timetable.dateKey === dateKey && sliceCoversRange(timetable, estMinSec, estMaxSec)
      ? timetable
      : await getDayTimetable(feedIds, serviceDate, dateKey, weekday, {
          anchorSec: estAnchor,
          reqMinSec: estMinSec,
          reqMaxSec: estMaxSec,
        });
  const prevDateKey = shiftDateKey(dateKey, -1).dateKey;
  const nextDateKey = shiftDateKey(dateKey, 1).dateKey;
  const dateCompact = dateKey.replace(/-/g, "");
  const prevDateCompact = prevDateKey.replace(/-/g, "");
  const nextDateCompact = nextDateKey.replace(/-/g, "");
  const serviceMidnightUnix = warsawMidnightUnix(dateKey);
  const prevMidnightUnix = warsawMidnightUnix(prevDateKey);
  const nextMidnightUnix = warsawMidnightUnix(nextDateKey);
  const profile = MODE_PROFILES[mode];
  const effectiveMaxRounds = filters?.directOnly
    ? 1
    : filters?.trainsOnly
      ? Math.min(profile.maxRounds, 3)
      : profile.maxRounds;
  const isTripAllowed = (trip: CompactTrip): boolean => {
    if (filters?.trainsOnly) return trip.mode === "TRAIN";
    if (!filters?.includeTrains && trip.mode === "TRAIN") return false;
    if (filters?.tramsOnly && trip.mode !== "TRAM") return false;
    if (filters?.excludeFast && /^[A-G]$/i.test(trip.line.trim())) return false;
    return true;
  };

  // Rozwiązanie przystanków startowych i docelowych z konfigurowalnym promieniem podejścia.
  const resolveStops = (point: PlannerPoint, nearbyRadiusMeters: number): Map<number, { walkMin: number; walkMeters: number }> => {
    const result = new Map<number, { walkMin: number; walkMeters: number }>();
    const requireRailOnly = Boolean(filters?.trainsOnly);

    const addGroupWithNearby = (indices: number[]) => {
      for (const idx of indices) {
        if (requireRailOnly && !tt.stops[idx].isRail) continue;
        result.set(idx, { walkMin: 0, walkMeters: 0 });
      }
      if (nearbyRadiusMeters > 0) {
        for (const idx of indices) {
          for (const fp of tt.footpaths[idx]) {
            if (fp.meters > nearbyRadiusMeters) break;
            if (requireRailOnly && !tt.stops[fp.toStopIdx].isRail) continue;
            if (result.has(fp.toStopIdx)) continue;
            const walkMin = Math.max(1, Math.ceil(fp.meters / profile.walkSpeedMpm));
            result.set(fp.toStopIdx, { walkMin, walkMeters: fp.meters });
          }
        }
      }
    };

    const filterGroupByRail = (group: number[]): number[] => {
      if (requireRailOnly || point.isRail === true) {
        const railOnly = group.filter((idx) => tt.stops[idx].isRail);
        return requireRailOnly ? railOnly : railOnly.length ? railOnly : group;
      }
      if (point.isRail === false) {
        const nonRail = group.filter((idx) => !tt.stops[idx].isRail);
        return nonRail.length ? nonRail : group;
      }
      return group;
    };

    if (point.stopName) {
      const group = tt.stopIndicesByName.get(normalizePl(point.stopName));
      if (group?.length) {
        addGroupWithNearby(filterGroupByRail(group));
        return result;
      }
    }
    if (point.stopId) {
      const idx = tt.stopIdxByExternalId.get(point.stopId);
      if (idx !== undefined) {
        const siblings = tt.stopIndicesByName.get(tt.stops[idx].normalizedName) ?? [idx];
        const scoped = siblings.filter((sIdx) => tt.stops[sIdx].isRail === tt.stops[idx].isRail);
        addGroupWithNearby(scoped.length ? scoped : [idx]);
        return result;
      }
    }
    if (Number.isFinite(point.latitude) && Number.isFinite(point.longitude)) {
      const coord = { lat: point.latitude!, lon: point.longitude! };
      const allRanked = tt.stops
        .filter((stop) => !requireRailOnly || stop.isRail)
        .map((stop) => ({ idx: stop.idx, meters: Math.round(metersBetween(coord, stop) * WALK_DETOUR_FACTOR) }))
        .filter((entry) => entry.meters <= MAX_ORIGIN_WALK_FALLBACK_METERS)
        .sort((a, b) => a.meters - b.meters);
      // Domyślnie szukamy wyłącznie w sensownym promieniu pieszym (~620 m), żeby nie proponować
      // odległych przystanków 1 km dalej; na 1050 m przechodzimy dopiero gdy w pobliżu brak przystanków.
      const primaryRadius = mode === "relaxed" || showMore ? 780 : MAX_ORIGIN_WALK_PRIMARY_METERS;
      const nearby = allRanked.filter((e) => e.meters <= primaryRadius);
      const picked = (nearby.length > 0 ? nearby : allRanked).slice(0, 8);
      for (const entry of picked) {
        result.set(entry.idx, {
          walkMin: Math.max(1, Math.ceil(entry.meters / profile.walkSpeedMpm)),
          walkMeters: entry.meters,
        });
      }
      return result;
    }

    const byLabel = tt.stopIndicesByName.get(normalizePl(point.label));
    if (byLabel?.length) addGroupWithNearby(filterGroupByRail(byLabel));
    return result;
  };

  // W „Więcej opcji” szukamy aż do 650 m; w „Spokojna podróż” do 520 m (żeby podpowiedzieć np. spokojny tramwaj z krótkim podejściem!).
  const initialNearbyRadius =
    filters?.trainsOnly
      ? 0
      : (forceNearbyRadiusMeters ??
        (showMore
          ? MAX_SHOW_MORE_NEARBY_METERS
          : mode === "relaxed"
            ? MAX_RELAXED_NEARBY_METERS
            : 0));

  let originMap = resolveStops(origin, initialNearbyRadius);
  let destMap = resolveStops(destination, initialNearbyRadius);

  const isArriveBy = strictCursor ? strictCursor.kind === "before_arrival" : timeType === "arrive";

  // Automatyczny fallback: jeśli na wybranym przystanku nic nie odjeżdża w oknie (np. linia B nie kursuje),
  // automatycznie rozszerzamy szukanie na sąsiednie przystanki do 650 m (np. tramwaj 2)!
  if (!filters?.trainsOnly && initialNearbyRadius === 0 && originMap.size > 0 && destMap.size > 0) {
    const checkStart = isArriveBy
      ? (strictCursor ? strictCursor.seconds : afterSeconds) - 90 * 60
      : (strictCursor ? strictCursor.seconds : afterSeconds) - (isRealtimeDay ? REALTIME_LOOKBACK_SEC : 0);
    const checkEnd = isArriveBy
      ? strictCursor
        ? strictCursor.seconds
        : afterSeconds
      : (strictCursor ? strictCursor.seconds : afterSeconds) + 45 * 60;
    let hasUpcomingPrimaryDep = false;
    for (const oIdx of originMap.keys()) {
      const deps = tt.departuresByStop[oIdx];
      const pos0 = lowerBound(deps, checkStart);
      if (pos0 < deps.length && deps[pos0].depSec <= checkEnd) {
        hasUpcomingPrimaryDep = true;
        break;
      }
    }
    if (!hasUpcomingPrimaryDep) {
      originMap = resolveStops(origin, MAX_FALLBACK_NEARBY_METERS);
      destMap = resolveStops(destination, MAX_FALLBACK_NEARBY_METERS);
    }
  }

  if (originMap.size === 0 || destMap.size === 0) {
    return {
      journeys: [],
      walkingOption: null,
      skippedCancelledCount: 0,
      cancelledTrips: [],
      originStopsCount: originMap.size,
      destinationStopsCount: destMap.size,
    };
  }

  const originPrimaryNames = new Set(
    [...originMap.entries()].filter(([, w]) => w.walkMeters === 0).map(([idx]) => tt.stops[idx].normalizedName),
  );
  const destPrimaryNames = new Set(
    [...destMap.entries()].filter(([, w]) => w.walkMeters === 0).map(([idx]) => tt.stops[idx].normalizedName),
  );

  // Ochrona przed nakładaniem się rozszerzonych przystanków (np. gdy start i cel są oddalone o ~500 m):
  // nigdy nie dodajemy głównego przystanku docelowego jako rozszerzenia startu i odwrotnie.
  for (const [idx, w] of [...originMap.entries()]) {
    if (w.walkMeters > 0 && destPrimaryNames.has(tt.stops[idx].normalizedName)) {
      originMap.delete(idx);
    }
  }
  for (const [idx, w] of [...destMap.entries()]) {
    if (w.walkMeters > 0 && originPrimaryNames.has(tt.stops[idx].normalizedName)) {
      destMap.delete(idx);
    }
  }

  // Jeśli użytkownik wybrał dokładnie ten sam przystanek albo miejsca oddalone o < 120 m — nie szukaj pętli po mieście.
  const sameStopGroup =
    originPrimaryNames.size > 0 &&
    destPrimaryNames.size > 0 &&
    [...originPrimaryNames].some((name) => destPrimaryNames.has(name));

  // Opcja piesza (gdy dystans Skąd -> Dokąd <= 1,65 km — np. „jak mam za 8 min autobus to idę na pieszo”)
  const centerOf = (point: PlannerPoint, map: Map<number, { walkMin: number; walkMeters: number }>) => {
    if (Number.isFinite(point.latitude) && Number.isFinite(point.longitude)) {
      return { lat: point.latitude!, lon: point.longitude! };
    }
    const zeroWalk = [...map.entries()].filter(([, w]) => w.walkMeters === 0).map(([idx]) => tt.stops[idx]);
    const list = zeroWalk.length ? zeroWalk : [...map.keys()].map((idx) => tt.stops[idx]);
    const lat = list.reduce((sum, s) => sum + s.lat, 0) / list.length;
    const lon = list.reduce((sum, s) => sum + s.lon, 0) / list.length;
    return { lat, lon };
  };

  const directWalkMeters = Math.round(metersBetween(centerOf(origin, originMap), centerOf(destination, destMap)) * WALK_DETOUR_FACTOR);
  if (sameStopGroup || directWalkMeters < 120) {
    return {
      journeys: [],
      walkingOption: { meters: Math.max(0, directWalkMeters), minutes: Math.max(1, Math.round(directWalkMeters / profile.walkSpeedMpm)) },
      skippedCancelledCount: 0,
      cancelledTrips: [],
      originStopsCount: originMap.size,
      destinationStopsCount: destMap.size,
    };
  }

  const walkingOption: WalkingOption | null =
    directWalkMeters >= 150 && directWalkMeters <= MAX_WALKING_ONLY_METERS
      ? { meters: directWalkMeters, minutes: Math.max(2, Math.round(directWalkMeters / profile.walkSpeedMpm)) }
      : null;

  const originStopNames = originPrimaryNames.size
    ? originPrimaryNames
    : new Set([...originMap.keys()].map((idx) => tt.stops[idx].normalizedName));
  const destStopNames = destPrimaryNames.size
    ? destPrimaryNames
    : new Set([...destMap.keys()].map((idx) => tt.stops[idx].normalizedName));

  // Szybki resolver realtime z cache w obrębie jednego zapytania
  const encounteredCancelledTrips = new Map<
    string,
    { trip: CompactTrip; fullyCancelled: boolean; skippedSequences: Set<number> }
  >();
  // Do kilku unikalnych czasów dotarcia na przystanek po 1. rundzie (reguła 3 filtra odwołań)
  const MAX_ARRIVALS_PER_STOP = 6;
  const round1ReachedStops = new Map<number, number[]>();
  const rtCache = new Map<string, { cancelled: boolean; delaySec: number | null }>();

  const recordCancelledTrip = (trip: CompactTrip, update: RealtimeTripUpdate | undefined) => {
    if (encounteredCancelledTrips.has(trip.externalId)) return;
    encounteredCancelledTrips.set(trip.externalId, {
      trip,
      fullyCancelled: isTripFullyCancelled(update),
      skippedSequences: new Set(
        (update?.sortedStops ?? []).filter((st) => st.cancelled).map((st) => st.sequence),
      ),
    });
  };

  const NO_RT = Object.freeze({ cancelled: false, delaySec: null as number | null });

  const getStopRealtime = (trip: CompactTrip, pos: number, eventKind: "departure" | "arrival" = "departure") => {
    if (trip.mode === "TRAIN") {
      if (!railRealtimeMap || railRealtimeMap.size === 0) return NO_RT;
      const key = `${trip.tripIdx}:${pos}:${eventKind}`;
      const cached = rtCache.get(key);
      if (cached) return cached;

      const tripDateCompact =
        trip.dayOffset < 0 ? prevDateCompact : trip.dayOffset > 0 ? nextDateCompact : dateCompact;
      const tripMidnightUnix =
        trip.dayOffset < 0 ? prevMidnightUnix : trip.dayOffset > 0 ? nextMidnightUnix : serviceMidnightUnix;
      const railUpdate = getRailTripRealtimeUpdate(railRealtimeMap, trip.externalId, tripDateCompact);
      if (!railUpdate) return NO_RT;
      const rawSec = (eventKind === "arrival" ? trip.arrSec[pos] : trip.depSec[pos]) - trip.dayOffset;
      const schedUnix = tripMidnightUnix + rawSec;
      const railResolved = resolveStopRealtime(railUpdate, trip.sequences[pos], schedUnix, eventKind);
      if (railResolved.cancelled) {
        const val = { cancelled: true, delaySec: null as number | null };
        rtCache.set(key, val);
        recordCancelledTrip(trip, railUpdate);
        return val;
      }
      const val = { cancelled: false, delaySec: railResolved.delaySeconds };
      rtCache.set(key, val);
      return val;
    }

    const update = realtimeMap?.get(trip.externalId);
    const liveVehicle = vehiclesByTripId ? vehiclesByTripId.get(trip.externalId) : undefined;
    // Szybka ścieżka O(1) bez alokacji klucza/obiektu: 95%+ kursów w oknie 2–5 h nie ma jeszcze danych RT ani GPS
    if (!update && !liveVehicle) return NO_RT;

    const key = `${trip.tripIdx}:${pos}:${eventKind}`;
    const cached = rtCache.get(key);
    if (cached) return cached;

    const resolved = resolveStopRealtime(update, trip.sequences[pos], undefined, eventKind);

    // Odwołanie kursu z GTFS-RT respektujemy zawsze (nawet zanim pojazd wyjedzie z zajezdni).
    if (resolved.cancelled) {
      const val = { cancelled: true, delaySec: null as number | null };
      rtCache.set(key, val);
      recordCancelledTrip(trip, update);
      return val;
    }

    // Pokazujemy czasy „na żywo” / „na czas” WYŁĄCZNIE wtedy, gdy mamy aktywny radar GPS
    // tego konkretnego pojazdu z ZDiTM (/api/v2/vehicles). ZDiTM w GTFS-RT potrafi wysyłać
    // delay=0 dla przyszłych kursów 40+ min przed wyjazdem z pętli — bez radaru traktujemy je rozkładowo.
    const hasRadarOrFallback = vehiclesByTripId === undefined || Boolean(liveVehicle);
    const effectiveDelaySec = !hasRadarOrFallback
      ? null
      : (resolved.delaySeconds ?? liveVehicle?.delaySeconds ?? null);

    const val = { cancelled: false, delaySec: effectiveDelaySec };
    rtCache.set(key, val);
    return val;
  };

  // Pomocnik: sprawdza, czy dany kurs (tripIdx) sam w sobie już dociera bezpośrednio do celu (po pozycji boardPos)
  const directDestinationTime = (trip: CompactTrip, boardPos: number): number | null => {
    for (let p = boardPos + 1; p < trip.stopIndices.length; p += 1) {
      if (!trip.dropOff[p]) continue;
      const sIdx = trip.stopIndices[p];
      const dWalk = destMap.get(sIdx);
      if (!dWalk) continue;
      const rt = getStopRealtime(trip, p, "arrival");
      if (rt.cancelled) continue;
      return trip.arrSec[p] + (rt.delaySec ?? 0) + dWalk.walkMin * 60;
    }
    return null;
  };

  // Pomocnik: sprawdza, czy kurs już przejeżdżał przez jeden z przystanków startowych (z walk=0) przed pozycją boardPos
  const passesThroughOriginBefore = (trip: CompactTrip, boardPos: number): boolean => {
    for (let p = 0; p < boardPos; p += 1) {
      if (!trip.pickup[p]) continue;
      const oWalk = originMap.get(trip.stopIndices[p]);
      if (oWalk && oWalk.walkMeters === 0) return true;
    }
    return false;
  };

  const computeScore = (
    totalDep: number,
    totalArr: number,
    transfers: number,
    totalWalkMeters: number,
    hasTightTransfer: boolean,
    hasUnbookableOnDemand: boolean,
    crowdingPenaltySec = 0,
    calmTramBonusSec = 0,
  ): number => {
    const onDemandPenalty = hasUnbookableOnDemand ? 25 * 60 : 0;
    const walkPenalty = (totalWalkMeters / 100) * (mode === "relaxed" ? 40 : mode === "optimal" ? 36 : 12);
    const tightPenalty = hasTightTransfer && mode !== "rush" ? 10 * 60 : 0;
    const comfortAdj = crowdingPenaltySec - calmTramBonusSec;

    if (isArriveBy) {
      const earlyBufferSec = Math.max(0, afterSeconds - totalArr);
      const bufferPenalty =
        mode === "relaxed"
          ? earlyBufferSec < 5 * 60
            ? (5 * 60 - earlyBufferSec) * 2
            : Math.max(0, earlyBufferSec - 15 * 60) * 0.4
          : mode === "optimal"
            ? earlyBufferSec < 2 * 60
              ? (2 * 60 - earlyBufferSec) * 1.2
              : earlyBufferSec * 0.25
            : earlyBufferSec * 0.15;
      return -totalDep + bufferPenalty + transfers * profile.transferPenaltySec + walkPenalty + tightPenalty + onDemandPenalty + comfortAdj;
    }

    if (direction === "earlier") {
      return -totalDep + (totalArr - totalDep) * 0.3 + transfers * profile.transferPenaltySec + onDemandPenalty + comfortAdj;
    }
    return totalArr + transfers * profile.transferPenaltySec + walkPenalty + tightPenalty + onDemandPenalty + comfortAdj;
  };

  // Optymalizator punktów przesiadkowych: dla gotowego łańcucha pojazdów (Trip A -> Trip B)
  // zawsze wybiera najwygodniejszy przystanek przesiadkowy (najkrótsze przejście piesze, najlepiej 0 m,
  // bez cofania się o 300 m po to, żeby wsiąść w dokładnie ten sam autobus 1 przystanek wcześniej!).
  const optimizeStepTransfers = (rawSteps: RawLegStep[]): RawLegStep[] => {
    if (rawSteps.length < 2) return rawSteps;
    const steps = rawSteps.map((s) => ({ ...s }));

    for (let i = 0; i < steps.length - 1; i += 1) {
      const a = steps[i];
      const b = steps[i + 1];
      const tripA = tt.trips[a.tripIdx];
      const tripB = tt.trips[b.tripIdx];

      let bestOption: {
        pA: number;
        pB: number;
        arrA: number;
        depB: number;
        walkMeters: number;
        walkMin: number;
        waitSec: number;
        tight: boolean;
        delayMinB: number | null;
        rtAppliedA: boolean;
        rtAppliedB: boolean;
      } | null = null;

      // Szybka mapa przystanków dostępnych na tripB przed jego wysiadką
      const bPosByStop = new Map<number, number>();
      for (let pB = 0; pB < b.alightPos; pB += 1) {
        if (!tripB.pickup[pB]) continue;
        const sB = tripB.stopIndices[pB];
        if (!bPosByStop.has(sB)) bPosByStop.set(sB, pB);
      }

      const considerPair = (pA: number, pB: number, walkMeters: number) => {
        const sA = tripA.stopIndices[pA];
        const sB = tripB.stopIndices[pB];
        if (originStopNames.has(tt.stops[sA].normalizedName) || destStopNames.has(tt.stops[sB].normalizedName)) {
          return;
        }
        const rtA = getStopRealtime(tripA, pA, "arrival");
        const rtB = getStopRealtime(tripB, pB, "departure");
        if (rtA.cancelled || rtB.cancelled) return;

        const boardRtA = getStopRealtime(tripA, a.boardPos);
        const arrA = Math.max(a.dep + 30, tripA.arrSec[pA] + (rtA.delaySec ?? boardRtA.delaySec ?? 0));
        const depB = tripB.depSec[pB] + (rtB.delaySec ?? 0);
        if (depB >= b.arr) return;

        const walkMin = walkMeters === 0 ? 0 : Math.max(1, Math.ceil(walkMeters / profile.walkSpeedMpm));
        const minTransferSec =
          walkMeters === 0
            ? profile.minSameStopTransferSec
            : Math.max(
                profile.minDifferentStopTransferSec,
                Math.ceil((walkMeters / profile.walkSpeedMpm) * 60) + profile.transferBufferSec,
              );
        const waitSec = depB - arrA;
        const maxWaitPair =
          tripA.mode === "TRAIN" || tripB.mode === "TRAIN"
            ? Math.max(profile.maxTransferWaitSec, 50 * 60)
            : profile.maxTransferWaitSec;
        if (waitSec < minTransferSec || waitSec > maxWaitPair) return;

        const slackSec = waitSec - walkMin * 60;
        const tight = profile.allowTightTransfers && (slackSec <= profile.tightSlackThresholdSec || waitSec <= 180);

        const candidate = {
          pA,
          pB,
          arrA,
          depB,
          walkMeters,
          walkMin,
          waitSec,
          tight,
          delayMinB: rtB.delaySec === null ? null : Math.round(rtB.delaySec / 60),
          rtAppliedA: a.realtimeApplied || rtA.delaySec !== null,
          rtAppliedB: b.realtimeApplied || rtB.delaySec !== null,
        };

        if (!bestOption) {
          bestOption = candidate;
          return;
        }
        // Priorytet 1: nie-na-styk > na-styk (przy dokładnie tych samych 2 autobusach!)
        if (candidate.tight !== bestOption.tight) {
          if (!candidate.tight) bestOption = candidate;
          return;
        }
        // Priorytet 2: znacznie krótszy spacer (np. 0 m lub 146 m zamiast 307 m!)
        if (candidate.walkMeters !== bestOption.walkMeters) {
          if (candidate.walkMeters < bestOption.walkMeters) bestOption = candidate;
          return;
        }
        // Priorytet 3: większy komfortowy zapas czasu na przesiadkę (do 10 min)
        if (candidate.waitSec > bestOption.waitSec && candidate.waitSec <= 10 * 60) {
          bestOption = candidate;
        }
      };

      for (let pA = a.boardPos + 1; pA < tripA.stopIndices.length; pA += 1) {
        if (!tripA.dropOff[pA]) continue;
        const sA = tripA.stopIndices[pA];

        const sameStopPosB = bPosByStop.get(sA);
        if (sameStopPosB !== undefined) {
          considerPair(pA, sameStopPosB, 0);
        }

        const pairMaxWalk =
          tripA.mode === "TRAIN" || tripB.mode === "TRAIN"
            ? Math.max(profile.maxTransferWalkMeters, 550)
            : profile.maxTransferWalkMeters;
        for (const fp of tt.footpaths[sA]) {
          if (fp.meters > pairMaxWalk) break;
          const posB = bPosByStop.get(fp.toStopIdx);
          if (posB !== undefined) {
            considerPair(pA, posB, fp.meters);
          }
        }
      }

      if (bestOption) {
        const chosen: {
          pA: number;
          pB: number;
          arrA: number;
          depB: number;
          walkMeters: number;
          walkMin: number;
          waitSec: number;
          tight: boolean;
          delayMinB: number | null;
          rtAppliedA: boolean;
          rtAppliedB: boolean;
        } = bestOption;
        a.alightPos = chosen.pA;
        a.alightStopIdx = tripA.stopIndices[chosen.pA];
        a.scheduledArr = tripA.arrSec[chosen.pA];
        a.arr = chosen.arrA;
        a.realtimeApplied = chosen.rtAppliedA;

        b.boardPos = chosen.pB;
        b.boardStopIdx = tripB.stopIndices[chosen.pB];
        b.scheduledDep = tripB.depSec[chosen.pB];
        b.dep = chosen.depB;
        b.delayMinutes = chosen.delayMinB;
        b.realtimeApplied = chosen.rtAppliedB;
        b.transferWalkMeters = chosen.walkMeters;
        b.transferWalkMinutes = chosen.walkMin;
        b.transferWaitSec = chosen.waitSec;
        b.tightTransfer = chosen.tight;
      }
    }

    return steps;
  };

  const makeCandidate = (
    rawSteps: RawLegStep[],
    originWalkMin: number,
    originWalkMeters: number,
    destWalkMin: number,
    destWalkMeters: number,
    earlierByMinutes?: number,
  ): CandidatePath => {
    const steps = optimizeStepTransfers(rawSteps);
    const totalDep = steps[0].dep - originWalkMin * 60;
    const totalArr = steps[steps.length - 1].arr + destWalkMin * 60;
    const transfers = steps.length - 1;
    const totalWalkMeters =
      originWalkMeters + destWalkMeters + steps.reduce((sum, s) => sum + s.transferWalkMeters, 0);
    const hasTightTransfer = steps.some((s) => s.tightTransfer);

    let hasUnbookableOnDemand = false;
    let crowdingPenaltySec = 0;
    let calmTramBonusSec = 0;
    for (const s of steps) {
      const trip = tt.trips[s.tripIdx];
      const info = getOnDemandInfo(trip.line, s.scheduledDep, isRealtimeDay, effectiveNowRel ?? nowSeconds, linesMeta);
      if (info?.tooLateToOrder) hasUnbookableOnDemand = true;
      // W trybie „Spokojna podróż” wykorzystujemy realne dane o napełnieniu pojazdów z ZDiTM API v2
      // (unikamy zatłoczonych kursów i lekko preferujemy płynne, wydzielone torowiska tramwajowe!).
      if (mode === "relaxed") {
        const veh = vehiclesByTripId?.get(trip.externalId);
        const occ = veh?.occupancyStatus;
        if (occ === "STANDING_ROOM_ONLY") crowdingPenaltySec += 6 * 60;
        else if (occ === "CRUSHED_STANDING_ROOM_ONLY" || occ === "FULL") crowdingPenaltySec += 12 * 60;
        else if (occ === "EMPTY" || occ === "MANY_SEATS_AVAILABLE") calmTramBonusSec += 3 * 60;
        if (trip.mode === "TRAM") calmTramBonusSec += 2 * 60;
      }
    }

    const dedupKey = steps.map((s) => `${tt.trips[s.tripIdx].id}`).join("->");
    const patternKey = steps.map((s) => tt.trips[s.tripIdx].line).join("->");

    return {
      dedupKey,
      patternKey,
      steps,
      originWalkMin,
      originWalkMeters,
      destWalkMin,
      destWalkMeters,
      totalDep,
      totalArr,
      totalDurationMin: Math.max(1, Math.round((totalArr - totalDep) / 60)),
      transfers,
      totalWalkMeters,
      hasTightTransfer,
      hasUnbookableOnDemand,
      earlierByMinutes,
      score: computeScore(
        totalDep,
        totalArr,
        transfers,
        totalWalkMeters,
        hasTightTransfer,
        hasUnbookableOnDemand,
        crowdingPenaltySec,
        calmTramBonusSec,
      ),
    };
  };

  // Prealokowane bufory wielokrotnego użytku dla wszystkich fal RAPTOR (zero powtarzających się alokacji Float64Array)
  const stopCount = tt.stops.length;
  const maxRounds = effectiveMaxRounds;
  const INF = 1e12;
  const sharedBestOverall = new Float64Array(stopCount);
  const sharedRoundArr: Float64Array[] = Array.from({ length: maxRounds + 1 }, () => new Float64Array(stopCount));
  const sharedParents: (RaptorParent | null)[][] = Array.from({ length: maxRounds + 1 }, () =>
    new Array<RaptorParent | null>(stopCount).fill(null),
  );
  const targetPruneMarginSec = showMore ? 12 * 60 : 8 * 60;

  // --- JEDNO URUCHOMIENIE WIELORUNDOWEGO RAPTOR DLA DANEJ GODZINY STARTU ---
  const runRaptorWave = (waveStartSec: number, waveMaxFirstDepSec: number, earlierByMinutes?: number): CandidatePath[] => {
    const bestOverall = sharedBestOverall;
    const roundArr = sharedRoundArr;
    const parents = sharedParents;
    bestOverall.fill(INF);
    for (let r = 0; r <= maxRounds; r += 1) {
      roundArr[r].fill(INF);
      parents[r].fill(null);
    }

    // Zestaw przystanków gotowych do wejścia do rundy `r` (po uwzględnieniu dojścia / przesiadki pieszej)
    type ReadyStop = { arrSec: number; fromStopIdx: number; walkMeters: number; walkMinutes: number; minBoardSec: number };
    let readyForRound = new Map<number, ReadyStop>();

    for (const [stopIdx, walk] of originMap) {
      const t = waveStartSec + walk.walkMin * 60;
      roundArr[0][stopIdx] = t;
      bestOverall[stopIdx] = t;
      readyForRound.set(stopIdx, {
        arrSec: t,
        fromStopIdx: stopIdx,
        walkMeters: walk.walkMeters,
        walkMinutes: walk.walkMin,
        minBoardSec: t,
      });
    }

    const found: CandidatePath[] = [];
    // Target pruning (standardowa optymalizacja RAPTOR): tnie nieopłacalne objazdy po mieście w rundach 2–5,
    // zachowując zapas 8–12 min na spokojniejsze/alternatywne trasy.
    let bestDestTotalArr = INF;

    for (let round = 1; round <= maxRounds; round += 1) {
      if (readyForRound.size === 0) break;

      const curArr = roundArr[round];
      const prevArr = roundArr[round - 1];
      curArr.set(prevArr);

      const improvedStops = new Set<number>();
      // Zapamiętujemy najwcześniejszą przeskanowaną pozycję każdego kursu (prawdziwy RAPTOR — nie pomija wcześniejszego wsiadania!).
      const scannedMinPos = new Map<number, number>();
      let wavePruneBound = bestDestTotalArr < INF ? bestDestTotalArr + targetPruneMarginSec : INF;

      // Dla każdego aktywnego przystanku szukamy kursów odjeżdżających w dozwolonym oknie
      for (const [stopIdx, ready] of readyForRound) {
        if (ready.minBoardSec >= wavePruneBound) continue;
        const deps = tt.departuresByStop[stopIdx];
        if (!deps.length) continue;

        const isRailBoard = tt.stops[stopIdx].isRail;
        const maxTransferWait = isRailBoard ? Math.max(profile.maxTransferWaitSec, 50 * 60) : profile.maxTransferWaitSec;
        const maxWait = round === 1 ? waveMaxFirstDepSec - ready.minBoardSec : maxTransferWait;
        if (maxWait < 0) continue;
        const maxDep = Math.min(ready.minBoardSec + maxWait, wavePruneBound);
        if (maxDep < ready.minBoardSec) continue;
        const scanFrom = ready.minBoardSec - (isRealtimeDay ? REALTIME_LOOKBACK_SEC : 0);

        const startIdx = lowerBound(deps, scanFrom);
        for (let i = startIdx; i < deps.length; i += 1) {
          const ref = deps[i];
          if (ref.depSec > maxDep + (isRealtimeDay ? REALTIME_LOOKBACK_SEC : 0)) break;

          const trip = tt.trips[ref.tripIdx];
          if (!isTripAllowed(trip)) continue;
          const prevScanned = scannedMinPos.get(trip.tripIdx);
          if (prevScanned !== undefined && prevScanned <= ref.pos) continue;

          // Zasada 2: w rundzie >= 2 nie wsiadaj w kurs, który już przejeżdżał przez przystanek startowy!
          if (round >= 2 && passesThroughOriginBefore(trip, ref.pos)) continue;

          // Nigdy nie przesiadaj się bezpośrednio z tej samej linii na tę samą linię (eliminuje np. B->B->6 i 526->526!)
          if (round >= 2) {
            const prevParent = parents[round - 1][ready.fromStopIdx];
            if (prevParent) {
              const prevTrip = tt.trips[prevParent.tripIdx];
              if (prevTrip.line === trip.line) continue;
            }
          }

          const boardRt = getStopRealtime(trip, ref.pos);
          if (boardRt.cancelled) continue;
          const realBoardDep = ref.depSec + (boardRt.delaySec ?? 0);

          if (realBoardDep < ready.minBoardSec || realBoardDep > maxDep) continue;

          scannedMinPos.set(trip.tripIdx, ref.pos);

          const waitSec = round === 1 ? 0 : realBoardDep - ready.arrSec;
          const slackSec = waitSec - ready.walkMinutes * 60;
          const tightTransfer =
            round >= 2 &&
            profile.allowTightTransfers &&
            (slackSec <= profile.tightSlackThresholdSec || waitSec <= 180);

          // Idziemy wzdłuż kursu od pozycji wsiadania do końca trasy
          for (let p2 = ref.pos + 1; p2 < trip.stopIndices.length; p2 += 1) {
            if (!trip.dropOff[p2]) continue;
            const s2 = trip.stopIndices[p2];

            // Nie cofaj się na zespół startowy (chyba że s2 jest celem)
            if (!destMap.has(s2) && originStopNames.has(tt.stops[s2].normalizedName)) continue;

            const alightRt = getStopRealtime(trip, p2, "arrival");
            if (alightRt.cancelled) continue;
            const arrDelay = alightRt.delaySec ?? boardRt.delaySec ?? 0;
            const realArr = Math.max(realBoardDep + 30, trip.arrSec[p2] + arrDelay);
            if (realArr >= wavePruneBound) {
              if (trip.arrSec[p2] >= wavePruneBound + 15 * 60) break;
              continue;
            }

            if (realArr < bestOverall[s2] && realArr < curArr[s2]) {
              curArr[s2] = realArr;
              bestOverall[s2] = realArr;
              const destWalkHit = destMap.get(s2);
              if (destWalkHit) {
                const candTotal = realArr + destWalkHit.walkMin * 60;
                if (candTotal < bestDestTotalArr) {
                  bestDestTotalArr = candTotal;
                  wavePruneBound = bestDestTotalArr + targetPruneMarginSec;
                }
              }
              parents[round][s2] = {
                prevStopIdx: stopIdx,
                transferFromStopIdx: ready.fromStopIdx,
                transferWalkMeters: round === 1 ? 0 : ready.walkMeters,
                transferWalkMinutes: round === 1 ? 0 : ready.walkMinutes,
                transferWaitSec: waitSec,
                tightTransfer,
                tripIdx: trip.tripIdx,
                boardPos: ref.pos,
                alightPos: p2,
                scheduledDep: ref.depSec,
                scheduledArr: trip.arrSec[p2],
                dep: realBoardDep,
                arr: realArr,
                delayMinutes: boardRt.delaySec === null ? null : Math.round(boardRt.delaySec / 60),
                realtimeApplied: boardRt.delaySec !== null || alightRt.delaySec !== null,
              };
              improvedStops.add(s2);
            }
          }
        }
      }

      // Odtwórz ścieżki dotarłe do przystanków docelowych w tej rundzie
      for (const [destStopIdx, destWalk] of destMap) {
        if (!improvedStops.has(destStopIdx)) continue;
        const steps: RawLegStep[] = [];
        let cursorStop = destStopIdx;
        let valid = true;
        const visitedNames = new Set<string>();

        for (let r = round; r >= 1; r -= 1) {
          const p = parents[r][cursorStop];
          if (!p) {
            valid = false;
            break;
          }
          const alightName = tt.stops[cursorStop].normalizedName;
          if (visitedNames.has(alightName)) {
            valid = false;
            break;
          }
          visitedNames.add(alightName);

          steps.push({
            tripIdx: p.tripIdx,
            boardPos: p.boardPos,
            alightPos: p.alightPos,
            boardStopIdx: p.prevStopIdx,
            alightStopIdx: cursorStop,
            scheduledDep: p.scheduledDep,
            scheduledArr: p.scheduledArr,
            dep: p.dep,
            arr: p.arr,
            delayMinutes: p.delayMinutes,
            realtimeApplied: p.realtimeApplied,
            transferWalkMeters: p.transferWalkMeters,
            transferWalkMinutes: p.transferWalkMinutes,
            transferWaitSec: p.transferWaitSec,
            tightTransfer: p.tightTransfer,
          });
          cursorStop = p.transferFromStopIdx;
        }

        if (!valid || steps.length !== round) continue;
        steps.reverse();

        // Zasada 1: Jeśli PIERWSZY pojazd sam jedzie bezpośrednio do celu, nigdy nie wysiadaj wcześniej, żeby dojechać później!
        if (steps.length > 1) {
          const firstStep = steps[0];
          const directArr = directDestinationTime(tt.trips[firstStep.tripIdx], firstStep.boardPos);
          const totalArr = steps[steps.length - 1].arr + destWalk.walkMin * 60;
          if (directArr !== null && totalArr > directArr - 180) continue;

          // Zasada 3: Zero pętli przez już odwiedzone przystanki pośrednie (w tym przystanek startowy!).
          // Eliminuje absurdy typu Szczecin Zdroje → Stargard → Szczecin Główny → [Zdroje] → Kolin
          // oraz Stargard → [Dąbie] → Szczecin Główny → Dąbie → Goleniów.
          const legStopNames = steps.map((s) => {
            const tr = tt.trips[s.tripIdx];
            const names: string[] = [];
            for (let p = s.boardPos; p <= s.alightPos; p += 1) {
              names.push(tt.stops[tr.stopIndices[p]].normalizedName);
            }
            return names;
          });
          if (hasIntermediateStopLoop(legStopNames)) continue;

          // Zasada 4: Anty-backtracking kolejowy — nie proponuj przejeżdżania za cel i zawracania ~180° po tych samych torach
          // (np. Zdroje → Dąbie → Choszczno → powrót do Kolina lub Zdroje → Dąbie → powrót do Głównego).
          let hasRailBacktrack = false;
          for (let i = 0; i < steps.length - 1; i += 1) {
            const trA = tt.trips[steps[i].tripIdx];
            const trB = tt.trips[steps[i + 1].tripIdx];
            if (trA.mode !== "TRAIN" || trB.mode !== "TRAIN") continue;
            const sA1 = tt.stops[steps[i].boardStopIdx];
            const sA2 = tt.stops[steps[i].alightStopIdx];
            const sB1 = tt.stops[steps[i + 1].boardStopIdx];
            const sB2 = tt.stops[steps[i + 1].alightStopIdx];
            if (
              isRailBacktrackTransfer(
                { fromLat: sA1.lat, fromLon: sA1.lon, toLat: sA2.lat, toLon: sA2.lon },
                { fromLat: sB1.lat, fromLon: sB1.lon, toLat: sB2.lat, toLon: sB2.lon },
              )
            ) {
              hasRailBacktrack = true;
              break;
            }
          }
          if (hasRailBacktrack) continue;
        }

        const originWalk = originMap.get(steps[0].boardStopIdx) ?? { walkMin: 0, walkMeters: 0 };

        // W trybie „Spokojna podróż” (bez włączonego „Więcej opcji”) nie dokładaj długiego spaceru
        // na koniec/początek wieloprzesiadkowej trasy — podejście do 520 m ma sens dla spokojnego bezpośredniego tramwaju!
        if (!showMore && mode === "relaxed" && steps.length > 1 && (originWalk.walkMeters > 0 || destWalk.walkMeters > 0)) {
          continue;
        }

        found.push(makeCandidate(steps, originWalk.walkMin, originWalk.walkMeters, destWalk.walkMin, destWalk.walkMeters, earlierByMinutes));
      }

      if (round === maxRounds) break;

      // Przygotuj przystanki przesiadkowe na kolejną rundę (ten sam słupek + przejścia piesze do maxTransferWalkMeters)
      const nextReady = new Map<number, ReadyStop>();
      const registerReady = (targetStopIdx: number, entry: ReadyStop) => {
        if (entry.minBoardSec >= wavePruneBound) return;
        const existing = nextReady.get(targetStopIdx);
        if (!existing || entry.minBoardSec < existing.minBoardSec) {
          nextReady.set(targetStopIdx, entry);
        }
      };

      for (const sIdx of improvedStops) {
        if (destStopNames.has(tt.stops[sIdx].normalizedName)) continue;
        const arr = curArr[sIdx];
        if (arr + profile.minSameStopTransferSec >= wavePruneBound) continue;

        // Przesiadka na tym samym słupku
        registerReady(sIdx, {
          arrSec: arr,
          fromStopIdx: sIdx,
          walkMeters: 0,
          walkMinutes: 0,
          minBoardSec: arr + profile.minSameStopTransferSec,
        });

        // Przesiadka piesza na sąsiedni słupek (dla węzłów kolejowych ZDiTM <-> PKP dopuszczamy do 550 m, np. Dworzec Główny!)
        const srcIsRail = tt.stops[sIdx].isRail;
        const railTransferRadius = filters?.includeTrains ? Math.max(profile.maxTransferWalkMeters, 550) : profile.maxTransferWalkMeters;
        for (const fp of tt.footpaths[sIdx]) {
          const dstIsRail = tt.stops[fp.toStopIdx].isRail;
          const allowedMeters = srcIsRail || dstIsRail ? railTransferRadius : profile.maxTransferWalkMeters;
          if (fp.meters > allowedMeters) {
            if (!filters?.includeTrains) break;
            if (fp.meters > railTransferRadius) break;
            continue;
          }
          if (originStopNames.has(tt.stops[fp.toStopIdx].normalizedName)) continue;
          const walkMin = Math.max(1, Math.ceil(fp.meters / profile.walkSpeedMpm));
          const minTransferSec = Math.max(
            profile.minDifferentStopTransferSec,
            Math.ceil((fp.meters / profile.walkSpeedMpm) * 60) + profile.transferBufferSec,
          );
          registerReady(fp.toStopIdx, {
            arrSec: arr,
            fromStopIdx: sIdx,
            walkMeters: fp.meters,
            walkMinutes: walkMin,
            minBoardSec: arr + minTransferSec,
          });
        }
      }
      if (round === 1) {
        for (const [targetStopIdx, entry] of nextReady) {
          const arrivals = round1ReachedStops.get(targetStopIdx);
          if (!arrivals) {
            round1ReachedStops.set(targetStopIdx, [entry.arrSec]);
          } else if (!arrivals.includes(entry.arrSec)) {
            arrivals.push(entry.arrSec);
            arrivals.sort((a, b) => a - b);
            if (arrivals.length > MAX_ARRIVALS_PER_STOP) arrivals.length = MAX_ARRIVALS_PER_STOP;
          }
        }
      }
      readyForRound = nextReady;
    }

    return found;
  };

  // --- ZBIERANIE KANDYDATÓW: BEZPOŚREDNIE + FALE WIELOPRZESIADKOWE RAPTOR ---
  const allCandidates: CandidatePath[] = [];

  // W trybie „Przyjazd na” (oraz kursorów przyjazdu) na bieżącą dobę / noc NIGDY nie proponuj kursów, które już uciekły!
  const minCatchableOriginDep =
    (isArriveBy || strictCursor?.kind === "after_arrival" || strictCursor?.kind === "before_arrival") &&
    effectiveNowRel !== null
      ? effectiveNowRel - 60
      : -86_400;

  const defaultWindowMin = strictCursor ? 240 : isArriveBy ? 180 : 120;
  const windowSec = (windowMinutes ?? defaultWindowMin) * 60;

  // Wyznacz dokładne okno skanowania przystanków startowych
  let mainWindowStart: number;
  let mainWindowEnd: number;
  if (strictCursor) {
    switch (strictCursor.kind) {
      case "after_departure":
        mainWindowStart = strictCursor.seconds + 1;
        mainWindowEnd = strictCursor.seconds + windowSec;
        break;
      case "before_departure":
        mainWindowStart = Math.max(
          strictCursor.minDepartureSeconds ?? -86_400,
          strictCursor.seconds - windowSec,
        );
        mainWindowEnd = strictCursor.seconds - 1;
        break;
      case "after_arrival":
        mainWindowStart = Math.max(minCatchableOriginDep, strictCursor.seconds - 110 * 60);
        mainWindowEnd = strictCursor.seconds + windowSec;
        break;
      case "before_arrival":
        mainWindowStart = Math.max(minCatchableOriginDep, strictCursor.seconds - windowSec);
        mainWindowEnd = strictCursor.seconds - 60;
        break;
    }
  } else {
    // Nie ucinamy na 0 przy szukaniu tuż po północy (np. Przyjazd na 00:15 -> wsiadanie o 23:45 = -900 s!).
    mainWindowStart = isArriveBy
      ? Math.max(minCatchableOriginDep, afterSeconds - windowSec)
      : direction === "earlier"
        ? afterSeconds - windowSec
        : afterSeconds;
    mainWindowEnd = isArriveBy
      ? afterSeconds - 60
      : direction === "earlier"
        ? afterSeconds
        : afterSeconds + windowSec;
  }

  const allowLookback = !strictCursor && !isArriveBy && direction === "later";
  const lookbackFloor = effectiveNowRel !== null ? Math.max(afterSeconds - LOOKBACK_WINDOW_SEC, effectiveNowRel - 60) : afterSeconds - LOOKBACK_WINDOW_SEC;
  const lookbackStart = allowLookback ? Math.min(mainWindowStart, lookbackFloor) : mainWindowStart;

  const passesCursorBounds = (totalDep: number, totalArr: number): boolean => {
    if (strictCursor) {
      switch (strictCursor.kind) {
        case "after_departure":
          return totalDep > strictCursor.seconds;
        case "before_departure":
          if (totalDep >= strictCursor.seconds) return false;
          if (typeof strictCursor.minDepartureSeconds === "number" && totalDep < strictCursor.minDepartureSeconds) {
            return false;
          }
          // Wcześniejszy odjazd ma sens tylko wtedy, gdy faktycznie dociera wcześniej niż pierwsza pokazana trasa!
          if (typeof strictCursor.anchorOtherSeconds === "number" && totalArr >= strictCursor.anchorOtherSeconds) {
            return false;
          }
          return true;
        case "after_arrival":
          if (totalArr <= strictCursor.seconds || totalDep < minCatchableOriginDep) return false;
          // Późniejszy przyjazd nie może ruszać wcześniej lub o tej samej minucie co poprzedni (byłby gorszym objazdem!)
          if (typeof strictCursor.anchorOtherSeconds === "number" && totalDep <= strictCursor.anchorOtherSeconds) {
            return false;
          }
          return true;
        case "before_arrival":
          return totalArr < strictCursor.seconds && totalDep >= minCatchableOriginDep;
      }
    }
    if (isArriveBy) {
      return totalArr <= afterSeconds && totalDep >= minCatchableOriginDep;
    }
    if (direction === "later") return totalDep >= afterSeconds;
    return totalDep <= afterSeconds;
  };

  // 1. Zbierz WSZYSTKIE kursy bezpośrednie w oknie (gwarantuje złapanie np. 2 autobusów B pod rząd!)
  //    oraz unikalne minuty startowe fal dla RAPTOR.
  const waveStartTimes = new Set<number>();
  const lookbackWaveTimes = new Set<number>();

  for (const [originIdx, originWalk] of originMap) {
    const deps = tt.departuresByStop[originIdx];
    const scanStart = lookbackStart - (isRealtimeDay ? REALTIME_LOOKBACK_SEC : 0);
    const idx0 = lowerBound(deps, scanStart);

    for (let i = idx0; i < deps.length; i += 1) {
      const ref = deps[i];
      if (ref.depSec > mainWindowEnd + (isRealtimeDay ? REALTIME_LOOKBACK_SEC : 0)) break;
      const trip = tt.trips[ref.tripIdx];
      if (!isTripAllowed(trip)) continue;
      const boardRt = getStopRealtime(trip, ref.pos);
      if (boardRt.cancelled) continue;
      const realDep = ref.depSec + (boardRt.delaySec ?? 0);

      const startAtOriginSec = realDep - originWalk.walkMin * 60;
      if (startAtOriginSec < minCatchableOriginDep) continue;
      if (startAtOriginSec < lookbackStart || startAtOriginSec > mainWindowEnd) continue;

      const isLookback = allowLookback && startAtOriginSec < afterSeconds;
      if (!strictCursor && !isArriveBy && direction === "earlier" && startAtOriginSec > afterSeconds) continue;

      if (isLookback) {
        lookbackWaveTimes.add(startAtOriginSec);
      } else {
        // Kwantyzujemy fale co 1 min dla szybkości
        waveStartTimes.add(Math.floor(startAtOriginSec / 60) * 60);
      }

      // Sprawdź czy ten kurs jest bezpośredni do celu
      for (let p2 = ref.pos + 1; p2 < trip.stopIndices.length; p2 += 1) {
        if (!trip.dropOff[p2]) continue;
        const destWalk = destMap.get(trip.stopIndices[p2]);
        if (!destWalk) continue;
        const alightRt = getStopRealtime(trip, p2, "arrival");
        if (alightRt.cancelled) continue;
        const arrDelay = alightRt.delaySec ?? boardRt.delaySec ?? 0;
        const realArr = Math.max(realDep + 30, trip.arrSec[p2] + arrDelay);
        const totalArr = realArr + destWalk.walkMin * 60;
        if (!isLookback && !passesCursorBounds(startAtOriginSec, totalArr)) continue;

        const step: RawLegStep = {
          tripIdx: trip.tripIdx,
          boardPos: ref.pos,
          alightPos: p2,
          boardStopIdx: originIdx,
          alightStopIdx: trip.stopIndices[p2],
          scheduledDep: ref.depSec,
          scheduledArr: trip.arrSec[p2],
          dep: realDep,
          arr: realArr,
          delayMinutes: boardRt.delaySec === null ? null : Math.round(boardRt.delaySec / 60),
          realtimeApplied: boardRt.delaySec !== null || alightRt.delaySec !== null,
          transferWalkMeters: 0,
          transferWalkMinutes: 0,
          transferWaitSec: 0,
          tightTransfer: false,
        };
        allCandidates.push(
          makeCandidate(
            [step],
            originWalk.walkMin,
            originWalk.walkMeters,
            destWalk.walkMin,
            destWalk.walkMeters,
            isLookback ? Math.max(1, Math.round((afterSeconds - startAtOriginSec) / 60)) : undefined,
          ),
        );
      }
    }
  }

  // 2. Odpal wielorundowy RAPTOR na dobrze rozłożonych falach czasowych
  const preferLatestWaves =
    strictCursor?.kind === "before_departure" ||
    strictCursor?.kind === "before_arrival" ||
    (!strictCursor && (isArriveBy || direction === "earlier"));
  const sortedMainWaves = [...waveStartTimes].sort((a, b) => (preferLatestWaves ? b - a : a - b));
  const maxWaves = filters?.trainsOnly ? 72 : strictCursor ? 42 : isArriveBy ? 34 : 28;
  const pickedWaves: number[] = [];
  for (const t of sortedMainWaves) {
    if (pickedWaves.length === 0 || Math.abs(t - pickedWaves[pickedWaves.length - 1]) >= 120) {
      pickedWaves.push(t);
      if (pickedWaves.length >= maxWaves) break;
    }
  }
  if (pickedWaves.length === 0 && !isArriveBy && !strictCursor) pickedWaves.push(afterSeconds);

  for (const waveTime of pickedWaves) {
    const waveResults = runRaptorWave(waveTime, Math.min(mainWindowEnd, waveTime + 45 * 60));
    for (const cand of waveResults) {
      if (!passesCursorBounds(cand.totalDep, cand.totalArr)) continue;
      allCandidates.push(cand);
    }
  }

  // 3. Fala "do 5 min w tył" (wyłącznie w bazowym trybie „Odjazd”)
  if (allowLookback) {
    const sortedLookback = [...lookbackWaveTimes].sort((a, b) => b - a).slice(0, 2);
    for (const lbTime of sortedLookback) {
      const lbResults = runRaptorWave(lbTime, afterSeconds - 1, Math.max(1, Math.round((afterSeconds - lbTime) / 60)));
      for (const cand of lbResults) {
        if (cand.totalDep < afterSeconds && cand.totalDep >= lookbackStart) allCandidates.push(cand);
      }
    }
  }

  const canonicalJourneyKey = (cand: CandidatePath): string => {
    const depShift = Math.floor(cand.totalDep / 86_400);
    const depDate = depShift === 0 ? dateKey : shiftDateKey(dateKey, depShift).dateKey;
    return `${depDate}:${formatGtfsTime(cand.totalDep)}:${cand.dedupKey}`;
  };

  // --- DEDUPLIKACJA PO PARZE/ŁAŃCUCHU KURSÓW ---
  const bestByTripChain = new Map<string, CandidatePath>();
  for (const cand of allCandidates) {
    if (strictCursor?.excludeKeys?.has(canonicalJourneyKey(cand))) continue;
    const existing = bestByTripChain.get(cand.dedupKey);
    if (
      !existing ||
      cand.totalArr < existing.totalArr ||
      (cand.totalArr === existing.totalArr && cand.totalWalkMeters < existing.totalWalkMeters)
    ) {
      bestByTripChain.set(cand.dedupKey, cand);
    }
  }

  const uniqueCandidates = Array.from(bestByTripChain.values());
  const mainPool = uniqueCandidates.filter((c) => c.earlierByMinutes === undefined);
  const lookbackPool = uniqueCandidates.filter((c) => c.earlierByMinutes !== undefined);

  // --- WYKRYWANIE „2 AUTOBUSÓW POD RZĄD” (BUNCHING / LUŹNIEJSZY KURS ZA OPÓŹNIONYM!) ---
  const protectedBunchingKeys = new Set<string>();
  const directByLine = new Map<string, CandidatePath[]>();
  for (const c of mainPool) {
    if (c.transfers !== 0) continue;
    const line = tt.trips[c.steps[0].tripIdx].line;
    let bucket = directByLine.get(line);
    if (!bucket) {
      bucket = [];
      directByLine.set(line, bucket);
    }
    bucket.push(c);
  }
  for (const bucket of directByLine.values()) {
    bucket.sort((a, b) => a.steps[0].dep - b.steps[0].dep);
    for (let i = 0; i < bucket.length - 1; i += 1) {
      const first = bucket[i];
      const second = bucket[i + 1];
      const firstDelay = first.steps[0].delayMinutes ?? 0;
      const gapSec = second.steps[0].dep - first.steps[0].dep;
      if (firstDelay >= 3 && gapSec >= 60 && gapSec <= 5 * 60) {
        const gapMin = Math.max(1, Math.round(gapSec / 60));
        second.bunchingNote = `Jedzie ${gapMin} min za opóźnionym kursem — prawdopodobnie luźniejszy`;
        protectedBunchingKeys.add(second.dedupKey);
      }
    }
  }

  // --- ŚCISŁA DOMINACJA PARETO (usuwa WSZYSTKIE nielogiczne przesiadki!) ---
  const paretoMain = mainPool.filter((cand) => {
    if (protectedBunchingKeys.has(cand.dedupKey)) return true;

    const candIsDirectTram = cand.transfers === 0 && tt.trips[cand.steps[0].tripIdx].mode === "TRAM";

    for (const other of mainPool) {
      if (other.dedupKey === cand.dedupKey) continue;

      const otherIsDirectBus = other.transfers === 0 && tt.trips[other.steps[0].tripIdx].mode !== "TRAM";

      // W trybie „Spokojna podróż” lub „Więcej opcji” pozwól zachować bezpośredni tramwaj z krótkim podejściem,
      // nawet jeśli autobus B rusza chwilę później (pasażer może woleć spokojny tramwaj!).
      if ((mode === "relaxed" || showMore) && candIsDirectTram && otherIsDirectBus && cand.originWalkMeters <= 520) {
        continue;
      }

      // Dominacja ścisła: `other` rusza później lub równo, dociera wcześniej lub równo i ma <= przesiadek!
      const strictlyDominates =
        other.totalDep >= cand.totalDep &&
        other.totalArr <= cand.totalArr &&
        other.transfers <= cand.transfers &&
        (other.totalDep > cand.totalDep ||
          other.totalArr < cand.totalArr ||
          other.transfers < cand.transfers ||
          other.totalWalkMeters < cand.totalWalkMeters);

      if (strictlyDominates) return false;

      // Dominacja praktyczna (poza trybem "rush" i "showMore"):
      // 1) Jeśli istnieje połączenie bezpośrednie jadące w tym samym czasie albo później, które dociera
      //    najwyżej 2 min (8 min dla kolei) później niż przesiadka — przesiadka nie ma sensu!
      if (!showMore && mode !== "rush" && other.transfers === 0 && cand.transfers > 0) {
        const directAdvantageSec = filters?.trainsOnly ? 8 * 60 : 120;
        if (other.totalDep >= cand.totalDep && other.totalArr <= cand.totalArr + directAdvantageSec) return false;
      }

      // 2) Jeśli istnieje znacznie prostsza trasa (o min. 2 przesiadki mniej!), która dociera podobnie (<= 6 min, 15 min dla kolei)
      //    i rusza najwyżej 10 min (15 min dla kolei) wcześniej — nie proponuj wieloprzesiadkowego łańcucha.
      //    Jeśli jednak prostszej trasy NIE MA (np. dalekie osiedla), trasa z wieloma przesiadkami normalnie przechodzi!
      if (!showMore && mode !== "rush" && cand.transfers >= other.transfers + 2) {
        const arrTolSec = filters?.trainsOnly ? 15 * 60 : 6 * 60;
        const depTolSec = filters?.trainsOnly ? 15 * 60 : 10 * 60;
        if (other.totalArr <= cand.totalArr + arrTolSec && other.totalDep >= cand.totalDep - depTolSec) {
          return false;
        }
      }

      // W trybie "Spokojna podróż": jeśli istnieje bezpośredni kurs docierający w ciągu 10 min od przesiadki, odrzuć przesiadkę!
      if (!showMore && mode === "relaxed" && other.transfers === 0 && cand.transfers > 0) {
        if (other.totalArr <= cand.totalArr + 10 * 60) return false;
      }
    }
    return true;
  });

  paretoMain.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    if (a.totalArr !== b.totalArr) return a.totalArr - b.totalArr;
    return b.totalDep - a.totalDep;
  });

  // --- WYBÓR FINALNY: ŚCIŚLE CHRONOLOGICZNA PACZKA DLA KURSORA LUB BOGATSZA LISTA STARTOWA ---
  // Pokazujemy od razu 6 czytelnych połączeń przy „Odjazd” (4 przy „Przyjazd na”, 10 przy „Spokojna podróż”),
  // żeby pasażer miał pełny wybór na jednym ekranie bez zbędnego klikania „Późniejsze”.
  const targetCount = filters?.trainsOnly
    ? strictCursor
      ? 6
      : 8
    : strictCursor
      ? showMore
        ? 8
        : 5
      : isArriveBy
        ? showMore
          ? 8
          : 4
        : showMore
          ? 10
          : 6;
  const chosenMain: CandidatePath[] = [];
  const chosenKeys = new Set<string>();
  const patternCounts = new Map<string, number>();

  if (strictCursor) {
    // Tryb rozrastającej się listy (Jakdojade): zwracamy DOKŁADNIE kolejne po kolei kursy bez przeskakiwania!
    const ordered = [...paretoMain];
    switch (strictCursor.kind) {
      case "after_departure":
        ordered.sort((a, b) => a.totalDep - b.totalDep || a.totalArr - b.totalArr || a.transfers - b.transfers);
        break;
      case "before_departure":
        ordered.sort((a, b) => b.totalDep - a.totalDep || a.totalArr - b.totalArr || a.transfers - b.transfers);
        break;
      case "after_arrival":
        ordered.sort((a, b) => a.totalArr - b.totalArr || b.totalDep - a.totalDep || a.transfers - b.transfers);
        break;
      case "before_arrival":
        ordered.sort((a, b) => b.totalArr - a.totalArr || b.totalDep - a.totalDep || a.transfers - b.transfers);
        break;
    }
    for (const item of ordered) {
      if (chosenMain.length >= targetCount) break;
      if (chosenKeys.has(item.dedupKey)) continue;
      chosenKeys.add(item.dedupKey);
      chosenMain.push(item);
    }
    // Zawsze oddajemy w naturalnej kolejności chronologicznej (od wcześniejszych do późniejszych)
    chosenMain.sort((a, b) =>
      strictCursor.kind === "after_arrival" || strictCursor.kind === "before_arrival"
        ? a.totalArr - b.totalArr || b.totalDep - a.totalDep
        : a.totalDep - b.totalDep || a.totalArr - b.totalArr,
    );
  } else if (isArriveBy) {
    // Tryb „Przyjazd na”:
    // Etykieta „Najlepszy wyjazd” NIGDY nie trafia do trasy z < 5 min zapasu ani przesiadką < 3 min,
    // jeśli istnieje sensowna bezpieczna alternatywa z marginesem 5–25 min!
    const byLatestArrival = [...paretoMain].sort(
      (a, b) => b.totalArr - a.totalArr || b.totalDep - a.totalDep || a.score - b.score,
    );
    const isSafeArrive = (c: CandidatePath): boolean => {
      const marginSec = afterSeconds - c.totalArr;
      if (marginSec < 5 * 60) return false;
      return c.steps.slice(1).every((s) => s.transferWaitSec >= 3 * 60);
    };
    const safePool = paretoMain.filter(isSafeArrive);
    const preferredSafe = safePool
      .filter((c) => afterSeconds - c.totalArr <= 25 * 60)
      .sort((a, b) => {
        const aIdeal = Math.abs((afterSeconds - a.totalArr) / 60 - 9);
        const bIdeal = Math.abs((afterSeconds - b.totalArr) / 60 - 9);
        if (Math.abs(aIdeal - bIdeal) > 2) return aIdeal - bIdeal;
        return a.score - b.score;
      });
    const bestSafe = preferredSafe[0] ?? safePool[0] ?? null;
    const latestTight = byLatestArrival.find((c) => afterSeconds - c.totalArr < 5 * 60) ?? null;

    if (bestSafe) {
      chosenKeys.add(bestSafe.dedupKey);
      chosenMain.push(bestSafe);
    }

    if (!showMore) {
      if (latestTight && !chosenKeys.has(latestTight.dedupKey)) {
        chosenKeys.add(latestTight.dedupKey);
        chosenMain.push(latestTight);
      }
      const anchor = bestSafe ?? byLatestArrival[0] ?? null;
      if (anchor && !chosenKeys.has(anchor.dedupKey)) {
        chosenKeys.add(anchor.dedupKey);
        chosenMain.push(anchor);
      }
      // Dopełnij do `targetCount` (4) kolejnymi sensownymi wcześniejszymi połączeniami (bez powielania identycznych wzorców)
      for (const item of byLatestArrival) {
        if (chosenMain.length >= targetCount) break;
        if (chosenKeys.has(item.dedupKey)) continue;
        chosenKeys.add(item.dedupKey);
        chosenMain.push(item);
      }
    } else {
      for (const item of byLatestArrival) {
        if (chosenMain.length >= targetCount) break;
        if (chosenKeys.has(item.dedupKey)) continue;
        chosenKeys.add(item.dedupKey);
        chosenMain.push(item);
      }
    }

    // Sortowanie malejące od docelowej godziny (zachowuje pełną spójność kursorów before/after_arrival!)
    chosenMain.sort((a, b) => b.totalArr - a.totalArr || b.totalDep - a.totalDep);
  } else {
    const bestArrivalOverall = paretoMain.reduce((min, c) => Math.min(min, c.totalArr), Number.MAX_SAFE_INTEGER);

    const pushChosen = (item: CandidatePath, maxPerPattern: number) => {
      if (chosenKeys.has(item.dedupKey)) return false;
      const pCount = patternCounts.get(item.patternKey) ?? 0;
      if (pCount >= maxPerPattern && !protectedBunchingKeys.has(item.dedupKey)) return false;
      chosenKeys.add(item.dedupKey);
      patternCounts.set(item.patternKey, pCount + 1);
      chosenMain.push(item);
      return true;
    };

    // Faza 1: Po jednym najlepszym połączeniu z różnych strategii w bliskim oknie (25 min od najlepszego przyjazdu!)
    for (const item of paretoMain) {
      if (chosenMain.length >= targetCount) break;
      if (!showMore && direction === "later" && chosenMain.length >= 1 && item.totalArr > bestArrivalOverall + 25 * 60) {
        continue;
      }
      pushChosen(item, 1);
    }

    // Faza 2: Uwzględnij chronione kursy „luźniejszy tuż za opóźnionym” (jeśli jeszcze nie wpadły)
    for (const item of paretoMain) {
      if (chosenMain.length >= targetCount + 1) break;
      if (protectedBunchingKeys.has(item.dedupKey)) pushChosen(item, 2);
    }

    // Faza 3: Dopełnij kolejnymi najlepszymi odjazdami (w nocy pozwala na 3 kolejne kursy tej samej linii zamiast przeskakiwać 3 godz.!)
    const chronologicalPool = [...paretoMain].sort((a, b) => a.totalDep - b.totalDep || a.totalArr - b.totalArr);
    for (const item of chronologicalPool) {
      if (chosenMain.length >= targetCount) break;
      pushChosen(item, targetCount);
    }

    // Sortowanie końcowe: chronologiczne (od najwcześniejszego odjazdu do późniejszych)
    chosenMain.sort((a, b) => a.totalDep - b.totalDep || a.totalArr - b.totalArr);
  }

  // --- OPCJA „DO 5 MIN W TYŁ” NA SAMEJ GÓRZE (TYLKO W BAZOWYM TRYBIE ODJAZD!) ---
  const finalList: CandidatePath[] = [];
  if (allowLookback && lookbackPool.length > 0) {
    lookbackPool.sort((a, b) => a.totalArr - b.totalArr || a.transfers - b.transfers);
    const bestLookback = lookbackPool[0];
    const earliestMainArr = chosenMain.reduce((min, c) => Math.min(min, c.totalArr), Number.MAX_SAFE_INTEGER);
    // Pokaż tę 1 opcję w tył tylko gdy dociera min. 2 min szybciej niż pierwsza opcja >= afterSeconds!
    if (bestLookback && bestLookback.totalArr <= earliestMainArr - 120) {
      finalList.push(bestLookback);
    }
  }
  finalList.push(...chosenMain);

  const fastestMainArrival = chosenMain.reduce((min, c) => Math.min(min, c.totalArr), Number.MAX_SAFE_INTEGER);
  const shortestMainDuration = chosenMain.reduce((min, c) => Math.min(min, c.totalDurationMin), Number.MAX_SAFE_INTEGER);
  const longestMainDuration = chosenMain.reduce((max, c) => Math.max(max, c.totalDurationMin), 0);
  const hasDurationSpread = chosenMain.length > 1 && longestMainDuration - shortestMainDuration >= 2;
  // W trybie „Przyjazd na” etykieta „Najlepszy wyjazd” przysługuje wyłącznie opcji z bezpiecznym zapasem (>= 5 min)
  // i przesiadkami >= 3 min (nigdy trasie z 1-minutowym zapasem, gdy istnieje bezpieczniejsza alternatywa!).
  const safeChosenArrive =
    isArriveBy && !strictCursor
      ? chosenMain.filter(
          (c) =>
            afterSeconds - c.totalArr >= 5 * 60 &&
            c.steps.slice(1).every((s) => s.transferWaitSec >= 3 * 60),
        )
      : [];
  const bestArriveByKey =
    isArriveBy && !strictCursor && safeChosenArrive.length > 0
      ? [...safeChosenArrive].sort((a, b) => {
          const aDist = Math.abs((afterSeconds - a.totalArr) / 60 - 9);
          const bDist = Math.abs((afterSeconds - b.totalArr) / 60 - 9);
          if (Math.abs(aDist - bDist) > 2) return aDist - bDist;
          return a.score - b.score;
        })[0].dedupKey
      : null;

  const compassDirection = (from: CompactStop, to: CompactStop): string | undefined => {
    const dLat = to.lat - from.lat;
    const dLon = (to.lon - from.lon) * Math.cos(((from.lat + to.lat) / 2) * (Math.PI / 180));
    if (Math.hypot(dLat, dLon) < 0.00012) return undefined;
    const deg = ((Math.atan2(dLon, dLat) * 180) / Math.PI + 360) % 360;
    const dirs = [
      "na północ",
      "na pn.-wsch.",
      "na wschód",
      "na pd.-wsch.",
      "na południe",
      "na pd.-zach.",
      "na zachód",
      "na pn.-zach.",
    ];
    return dirs[Math.round(deg / 45) % 8];
  };

  const toNearbyStop = (stopIdx: number, walkMinutes: number, walkMeters: number): NearbyStop => {
    const s = tt.stops[stopIdx];
    return {
      id: s.id,
      externalId: s.externalId,
      name: s.name,
      latitude: s.lat,
      longitude: s.lon,
      walkMinutes,
      walkMeters,
      platformCode: s.platformCode,
    };
  };

  const journeys: PlannedJourney[] = finalList.map((cand) => {
    const legs: PlannedLeg[] = cand.steps.map((step, idx) => {
      const trip = tt.trips[step.tripIdx];
      const onDemandRaw = getOnDemandInfo(trip.line, step.scheduledDep, isRealtimeDay, effectiveNowRel ?? nowSeconds, linesMeta);
      const isFirst = idx === 0;
      const isLast = idx === cand.steps.length - 1;

      const boardRt = getStopRealtime(trip, step.boardPos);
      const legStops: LegStop[] = [];
      for (let p = step.boardPos; p <= step.alightPos; p += 1) {
        const stopObj = tt.stops[trip.stopIndices[p]];
        const stopRt = getStopRealtime(trip, p, p === step.alightPos ? "arrival" : "departure");
        const schedSec = p === step.alightPos ? trip.arrSec[p] : trip.depSec[p];
        const delaySec = stopRt.delaySec ?? boardRt.delaySec ?? 0;
        legStops.push({
          name: stopObj.name,
          externalId: stopObj.externalId,
          lat: stopObj.lat,
          lon: stopObj.lon,
          scheduledTime: formatGtfsTime(schedSec),
          time: formatGtfsTime(schedSec + delaySec),
        });
      }

      return {
        line: trip.line,
        routeExternalId: trip.routeExternalId,
        tripExternalId: trip.externalId,
        mode: trip.mode,
        direction: trip.headsign,
        board: toNearbyStop(
          step.boardStopIdx,
          isFirst ? cand.originWalkMin : step.transferWalkMinutes,
          isFirst ? cand.originWalkMeters : step.transferWalkMeters,
        ),
        alight: toNearbyStop(
          step.alightStopIdx,
          isLast ? cand.destWalkMin : 0,
          isLast ? cand.destWalkMeters : 0,
        ),
        stopsCount: Math.max(1, step.alightPos - step.boardPos),
        stops: legStops,
        scheduledDepartureSeconds: step.scheduledDep,
        scheduledArrivalSeconds: step.scheduledArr,
        departureSeconds: step.dep,
        arrivalSeconds: step.arr,
        delayMinutes: step.delayMinutes,
        realtimeApplied: step.realtimeApplied,
        transferWalkMinutes: idx > 0 ? step.transferWalkMinutes : undefined,
        transferWalkMeters: idx > 0 ? step.transferWalkMeters : undefined,
        transferWalkDirection:
          idx > 0 && step.transferWalkMeters > 15
            ? compassDirection(tt.stops[cand.steps[idx - 1].alightStopIdx], tt.stops[step.boardStopIdx])
            : undefined,
        transferWaitMinutes: idx > 0 ? Math.max(0, Math.round(step.transferWaitSec / 60)) : undefined,
        scheduledTransferWaitMinutes:
          idx > 0
            ? Math.max(0, Math.round((step.scheduledDep - cand.steps[idx - 1].scheduledArr) / 60))
            : undefined,
        transferRisk:
          idx > 0
            ? (() => {
                const prevStep = cand.steps[idx - 1];
                const walkSec = step.transferWalkMinutes * 60;
                const prevDelayed = prevStep.realtimeApplied && (prevStep.delayMinutes ?? 0) >= 2;
                if (
                  isRealtimeDay &&
                  ((prevDelayed && step.transferWaitSec < Math.max(150, walkSec + 60)) ||
                    (prevStep.realtimeApplied && walkSec > 0 && step.transferWaitSec < walkSec + 45))
                ) {
                  return "threatened" as const;
                }
                if (mode === "rush" && step.tightTransfer) {
                  return "tight" as const;
                }
                return "ok" as const;
              })()
            : undefined,
        tightTransfer: idx > 0 && mode === "rush" ? step.tightTransfer : undefined,
        onDemand: onDemandRaw
          ? {
              phone: onDemandRaw.phone,
              leadMinutes: onDemandRaw.leadMinutes,
              orderByTime: formatGtfsTime(onDemandRaw.orderBySeconds),
              tooLateToOrder: onDemandRaw.tooLateToOrder,
            }
          : undefined,
        vehicleInfo: vehiclesByTripId?.get(trip.externalId),
      };
    });

    const matchedAlerts = matchServiceAlerts(allAlerts, {
      routeExternalIds: legs.map((l) => l.routeExternalId),
      lineNumbers: legs.map((l) => l.line),
      stopExternalIds: legs.flatMap((l) => [l.board.externalId, l.alight.externalId]),
      tripExternalIds: legs.map((l) => l.tripExternalId),
    }).map((alert) => ({
      id: alert.id,
      header: alert.header,
      description: alert.description,
      effectLabel: alert.effectLabel,
      severity: alert.severity,
      url: alert.url,
    }));

    const depShift = Math.floor(cand.totalDep / 86_400);
    const arrShift = Math.floor(cand.totalArr / 86_400);
    const departureDate = depShift === 0 ? dateKey : shiftDateKey(dateKey, depShift).dateKey;
    const arrivalDate = arrShift === 0 ? dateKey : shiftDateKey(dateKey, arrShift).dateKey;

    return {
      journeyKey: `${departureDate}:${formatGtfsTime(cand.totalDep)}:${cand.dedupKey}`,
      serviceDate: dateKey,
      departureDate,
      arrivalDate,
      legs,
      totalDurationMinutes: cand.totalDurationMin,
      totalDepartureSeconds: cand.totalDep,
      totalArrivalSeconds: cand.totalArr,
      isFastest: hasDurationSpread && cand.earlierByMinutes === undefined && cand.totalDurationMin === shortestMainDuration,
      isEarliestArrival: !isArriveBy && cand.earlierByMinutes === undefined && cand.totalArr === fastestMainArrival,
      isBestArriveMatch: isArriveBy && cand.dedupKey === bestArriveByKey,
      isDirect: legs.length === 1,
      hasTightTransfer: mode === "rush" && cand.hasTightTransfer,
      hasTransferRisk: legs.some((l) => l.transferRisk === "threatened"),
      lowArriveMargin: false,
      earlierByMinutes: cand.earlierByMinutes,
      arriveBeforeMinutes: isArriveBy && !strictCursor ? Math.max(0, Math.round((afterSeconds - cand.totalArr) / 60)) : undefined,
      bunchingNote: cand.bunchingNote,
      alerts: matchedAlerts,
    };
  });

  const encounteredList: EncounteredCancelledTrip[] = [...encounteredCancelledTrips.values()].map(({ trip, fullyCancelled, skippedSequences }) => ({
    fullyCancelled,
    tripExternalId: trip.externalId,
    routeExternalId: trip.routeExternalId,
    line: trip.line,
    mode: trip.mode,
    direction: trip.headsign,
    stops: trip.stopIndices.map((sIdx, p) => {
      const stop = tt.stops[sIdx];
      return {
        stopIdx: sIdx,
        stopName: stop?.name ?? "",
        normalizedName: stop?.normalizedName ?? "",
        depSec: trip.depSec[p] ?? trip.arrSec[p] ?? 0,
        arrSec: trip.arrSec[p] ?? trip.depSec[p] ?? 0,
        pickup: trip.pickup[p],
        dropOff: trip.dropOff[p],
        skipped: skippedSequences.has(trip.sequences[p]),
      };
    }),
  }));

  const relevantCancelled = filterRelevantCancelledTrips({
    encountered: encounteredList,
    journeys: journeys.map((j) => ({
      isDirect: j.isDirect,
      totalDepartureSeconds: j.totalDepartureSeconds,
      totalArrivalSeconds: j.totalArrivalSeconds,
      legs: j.legs.map((l) => ({
        line: l.line,
        routeExternalId: l.routeExternalId,
        mode: l.mode,
        boardNormalizedName: normalizePl(l.board.name),
        alightNormalizedName: normalizePl(l.alight.name),
        departureSeconds: l.departureSeconds,
        arrivalSeconds: l.arrivalSeconds,
      })),
    })),
    originStopIndices: new Set(originMap.keys()),
    destStopIndices: new Set(destMap.keys()),
    round1ReachedStops,
    excludeTripIds: new Set(journeys.flatMap((j) => j.legs.map((l) => l.tripExternalId))),
    windowStartSec: mainWindowStart,
    windowEndSec: mainWindowEnd,
    limit: 20,
  });

  return {
    journeys,
    walkingOption,
    skippedCancelledCount: relevantCancelled.length,
    cancelledTrips: relevantCancelled,
    originStopsCount: originMap.size,
    destinationStopsCount: destMap.size,
  };
}
