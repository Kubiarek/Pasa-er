import GtfsRealtimeBindings from "gtfs-realtime-bindings";

import { db } from "@/lib/db";
import type { RealtimeTripSnapshot, RealtimeTripUpdate, StopUpdate } from "@/lib/zditm/realtime";
import { polishRailConfig } from "./config";
import { getRailFeedIdCached } from "./shapes";

const TRIP_CANCELED = GtfsRealtimeBindings.transit_realtime.TripDescriptor.ScheduleRelationship.CANCELED;
const STOP_SKIPPED = GtfsRealtimeBindings.transit_realtime.TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED;

const CACHE_TTL_MS = 30_000;
const STALE_TTL_MS = 5 * 60_000;
const FAIL_BACKOFF_MS = 30_000;
const FETCH_TIMEOUT_MS = 6_500;
const TRIP_IDS_TTL_MS = 10 * 60_000;

type RailRealtimeCacheState = {
  cached: { data: RealtimeTripSnapshot; savedAt: number } | null;
  failedAt: number;
  inFlight: Promise<RealtimeTripSnapshot> | null;
  knownTripIds: { ids: Set<string>; savedAt: number } | null;
};

const globalForRailRt = globalThis as unknown as { __pasazerRailRealtimeCache?: RailRealtimeCacheState };
const state: RailRealtimeCacheState = (globalForRailRt.__pasazerRailRealtimeCache ??= {
  cached: null,
  failedAt: 0,
  inFlight: null,
  knownTripIds: null,
});

export function invalidateRailRealtimeCache() {
  state.cached = null;
  state.knownTripIds = null;
}

function toUnixNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (val && typeof val === "object" && "toNumber" in val && typeof (val as { toNumber: () => number }).toNumber === "function") {
    const num = (val as { toNumber: () => number }).toNumber();
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

export { getRailTripRealtimeUpdate } from "./realtime-lookup";

async function getKnownRegionalTripIds(): Promise<Set<string>> {
  if (state.knownTripIds && Date.now() - state.knownTripIds.savedAt < TRIP_IDS_TTL_MS) {
    return state.knownTripIds.ids;
  }
  const feedId = await getRailFeedIdCached();
  if (!feedId) return new Set();
  const rows = await db.trip.findMany({
    where: { feedId },
    select: { externalId: true },
  });
  const ids = new Set(rows.map((r) => r.externalId));
  if (ids.size > 0) {
    state.knownTripIds = { ids, savedAt: Date.now() };
  }
  return ids;
}

async function fetchRailRealtimeTripUpdates(): Promise<RealtimeTripSnapshot> {
  const knownIds = await getKnownRegionalTripIds();
  if (knownIds.size === 0) {
    return { updates: new Map(), fetchedAt: new Date().toISOString() };
  }

  const response = await fetch(polishRailConfig.feeds.realtimeTripUpdates, {
    cache: "no-store",
    headers: { "User-Agent": "Pasazer-Szczecin/0.2 (Szczecin transit assistant)" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Nie udało się pobrać aktualizacji GTFS-RT kolei (HTTP ${response.status}).`);
  }

  const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(await response.arrayBuffer()));
  const updates = new Map<string, RealtimeTripUpdate>();

  for (const entity of feed.entity) {
    const tripUpdate = entity.tripUpdate;
    const tripId = tripUpdate?.trip?.tripId;
    if (!tripUpdate || !tripId || !knownIds.has(tripId)) continue;

    const cancelled = tripUpdate.trip.scheduleRelationship === TRIP_CANCELED;
    const tripDelaySeconds =
      typeof tripUpdate.delay === "number" && Number.isFinite(tripUpdate.delay) ? tripUpdate.delay : null;
    const startDate = typeof tripUpdate.trip.startDate === "string" && tripUpdate.trip.startDate ? tripUpdate.trip.startDate : null;

    const stopsBySequence = new Map<number, StopUpdate>();
    const sortedStops: StopUpdate[] = [];

    for (const stopUpdate of tripUpdate.stopTimeUpdate ?? []) {
      if (stopUpdate.stopSequence === null || stopUpdate.stopSequence === undefined) continue;
      const departureDelaySeconds =
        typeof stopUpdate.departure?.delay === "number" && Number.isFinite(stopUpdate.departure.delay)
          ? stopUpdate.departure.delay
          : null;
      const arrivalDelaySeconds =
        typeof stopUpdate.arrival?.delay === "number" && Number.isFinite(stopUpdate.arrival.delay)
          ? stopUpdate.arrival.delay
          : null;
      const delaySeconds = departureDelaySeconds ?? arrivalDelaySeconds ?? tripDelaySeconds;

      const actualDepartureUnix = toUnixNumber(stopUpdate.departure?.time);
      const actualArrivalUnix = toUnixNumber(stopUpdate.arrival?.time);

      const entry: StopUpdate = {
        sequence: stopUpdate.stopSequence,
        delaySeconds,
        arrivalDelaySeconds,
        departureDelaySeconds,
        actualDepartureUnix,
        actualArrivalUnix,
        cancelled: stopUpdate.scheduleRelationship === STOP_SKIPPED,
      };
      stopsBySequence.set(stopUpdate.stopSequence, entry);
      sortedStops.push(entry);
    }

    sortedStops.sort((a, b) => a.sequence - b.sequence);
    const parsed: RealtimeTripUpdate = {
      cancelled,
      tripDelaySeconds,
      startDate,
      stopsBySequence,
      sortedStops,
    };

    // Zapisz po tripId:YYYYMMDD gdy startDate jest obecne, a pod gołym tripId tylko jako fallback gdy brak startDate
    if (startDate) {
      updates.set(`${tripId}:${startDate}`, parsed);
    } else if (!updates.has(tripId)) {
      updates.set(tripId, parsed);
    }
  }

  return {
    updates,
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Pobiera realne opóźnienia i odwołania pociągów PKP PLK (Polregio, SKM, PKP Intercity)
 * przefiltrowane wyłącznie do kursów województwa zachodniopomorskiego.
 */
export async function getRailRealtimeTripUpdates(): Promise<RealtimeTripSnapshot> {
  const now = Date.now();
  if (state.cached && now - state.cached.savedAt < CACHE_TTL_MS) {
    return state.cached.data;
  }

  if (state.failedAt && now - state.failedAt < FAIL_BACKOFF_MS) {
    if (state.cached && now - state.cached.savedAt < STALE_TTL_MS) return state.cached.data;
    throw new Error("GTFS-RT kolei chwilowo niedostępny (backoff).");
  }

  if (!state.inFlight) {
    state.inFlight = fetchRailRealtimeTripUpdates()
      .then((data) => {
        state.cached = { data, savedAt: Date.now() };
        state.failedAt = 0;
        return data;
      })
      .catch((err: unknown) => {
        state.failedAt = Date.now();
        if (state.cached && Date.now() - state.cached.savedAt < STALE_TTL_MS) {
          return state.cached.data;
        }
        throw err;
      })
      .finally(() => {
        state.inFlight = null;
      });
  }

  return state.inFlight;
}

/** Zwraca ostatni zapisany snapshot GTFS-RT kolei bez blokowania (do fallbacku przy limicie czasu). */
export function peekRailRealtimeTripUpdatesCache(): RealtimeTripSnapshot | null {
  if (!state.cached) return null;
  return Date.now() - state.cached.savedAt < STALE_TTL_MS ? state.cached.data : null;
}
