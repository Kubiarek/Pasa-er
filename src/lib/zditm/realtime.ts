import GtfsRealtimeBindings from "gtfs-realtime-bindings";

import { zditm } from "./config";

const TRIP_CANCELED = GtfsRealtimeBindings.transit_realtime.TripDescriptor.ScheduleRelationship.CANCELED;
const STOP_SKIPPED = GtfsRealtimeBindings.transit_realtime.TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED;

export type StopUpdate = {
  sequence: number;
  delaySeconds: number | null;
  arrivalDelaySeconds?: number | null;
  departureDelaySeconds?: number | null;
  actualDepartureUnix?: number | null;
  actualArrivalUnix?: number | null;
  cancelled: boolean;
};

export type RealtimeTripUpdate = {
  cancelled: boolean;
  tripDelaySeconds: number | null;
  startDate?: string | null;
  stopsBySequence: Map<number, StopUpdate>;
  sortedStops: StopUpdate[];
};

export type RealtimeTripSnapshot = {
  updates: Map<string, RealtimeTripUpdate>;
  fetchedAt: string;
};

const CACHE_TTL_MS = 8_000;
const STALE_TTL_MS = 3 * 60_000;
const FAIL_BACKOFF_MS = 20_000;
const FETCH_TIMEOUT_MS = 2_800;

type RealtimeCacheState = {
  cached: { data: RealtimeTripSnapshot; savedAt: number } | null;
  failedAt: number;
  inFlight: Promise<RealtimeTripSnapshot> | null;
};

const globalForRealtime = globalThis as unknown as { __pasazerRealtimeCache?: RealtimeCacheState };
const state: RealtimeCacheState = (globalForRealtime.__pasazerRealtimeCache ??= {
  cached: null,
  failedAt: 0,
  inFlight: null,
});

async function fetchRealtimeTripUpdates(): Promise<RealtimeTripSnapshot> {
  const response = await fetch(zditm.feeds.tripUpdates, {
    cache: "no-store",
    headers: { "User-Agent": "Pasazer/0.1 (Szczecin transit assistant)" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Nie udało się pobrać aktualizacji GTFS-Realtime ZDiTM (HTTP ${response.status}).`);

  const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(await response.arrayBuffer()));
  const updates = new Map<string, RealtimeTripUpdate>();

  for (const entity of feed.entity) {
    const tripUpdate = entity.tripUpdate;
    const tripId = tripUpdate?.trip.tripId;
    if (!tripUpdate || !tripId) continue;

    const cancelled = tripUpdate.trip.scheduleRelationship === TRIP_CANCELED;
    const tripDelaySeconds = typeof tripUpdate.delay === "number" && Number.isFinite(tripUpdate.delay) ? tripUpdate.delay : null;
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

      const entry: StopUpdate = {
        sequence: stopUpdate.stopSequence,
        delaySeconds,
        arrivalDelaySeconds,
        departureDelaySeconds,
        cancelled: stopUpdate.scheduleRelationship === STOP_SKIPPED,
      };
      stopsBySequence.set(stopUpdate.stopSequence, entry);
      sortedStops.push(entry);
    }

    sortedStops.sort((a, b) => a.sequence - b.sequence);
    updates.set(tripId, { cancelled, tripDelaySeconds, stopsBySequence, sortedStops });
  }

  return {
    updates,
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Ładuje oficjalne aktualizacje GTFS-Realtime dla kursów ZDiTM z krótkim cache
 * oraz deduplikacją równoległych żądań.
 */
export async function getRealtimeTripUpdates(): Promise<RealtimeTripSnapshot> {
  const now = Date.now();
  if (state.cached && now - state.cached.savedAt < CACHE_TTL_MS) {
    return state.cached.data;
  }

  if (state.failedAt && now - state.failedAt < FAIL_BACKOFF_MS) {
    if (state.cached && now - state.cached.savedAt < STALE_TTL_MS) return state.cached.data;
    throw new Error("GTFS-Realtime ZDiTM chwilowo niedostępny (backoff).");
  }

  if (!state.inFlight) {
    state.inFlight = fetchRealtimeTripUpdates()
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

/** Zwraca ostatni zapisany snapshot GTFS-RT bez blokowania (do fallbacku przy przekroczeniu budżetu czasu). */
export function peekRealtimeTripUpdatesCache(): RealtimeTripSnapshot | null {
  if (!state.cached) return null;
  return Date.now() - state.cached.savedAt < STALE_TTL_MS ? state.cached.data : null;
}

/**
 * Pełne odwołanie kursu: flaga CANCELED albo pominięte (SKIPPED) wszystkie przystanki.
 * Pojedyncze pominięcia to objazd/skrócenie — kurs nadal jedzie. Spójne z /api/zditm/trip-status.
 */
export function isTripFullyCancelled(tripUpdate: RealtimeTripUpdate | undefined | null): boolean {
  if (!tripUpdate) return false;
  if (tripUpdate.cancelled) return true;
  return tripUpdate.sortedStops.length > 0 && tripUpdate.sortedStops.every((s) => s.cancelled);
}

/**
 * Wyznacza status realtime dla konkretnego przystanku na kursie.
 * Łączy wszystkie dostępne sygnały (dokładny timestamp rzeczywistego odjazdu/przyjazdu z SEPE2/PLK,
 * oddzielne opóźnienie przyjazdu i odjazdu oraz propagację opóźnienia z ostatniej miniętej stacji).
 */
export function resolveStopRealtime(
  tripUpdate: RealtimeTripUpdate | undefined,
  sequence: number,
  scheduledUnixSeconds?: number | null,
  eventKind: "departure" | "arrival" = "departure",
): { delaySeconds: number | null; cancelled: boolean } {
  if (!tripUpdate) return { delaySeconds: null, cancelled: false };
  if (tripUpdate.cancelled) return { delaySeconds: null, cancelled: true };

  const diffFromUnix = (unixSec: number | null | undefined): number | null => {
    if (
      scheduledUnixSeconds != null &&
      Number.isFinite(scheduledUnixSeconds) &&
      unixSec != null &&
      Number.isFinite(unixSec)
    ) {
      const diff = unixSec - scheduledUnixSeconds;
      // Ochrona przed błędnymi przesunięciami między dobami (> 6 h)
      if (Math.abs(diff) <= 6 * 3600) return diff;
    }
    return null;
  };

  const computeDelay = (stop: StopUpdate): number | null => {
    // 1. Najwyższa dokładność: dokładny czas rzeczywisty/prognozowany z GTFS-RT (np. rzeczywisty odjazd ze stacji wg SEPE2)
    if (eventKind === "arrival") {
      const exactArr = diffFromUnix(stop.actualArrivalUnix);
      if (exactArr !== null) return exactArr;
      if (typeof stop.arrivalDelaySeconds === "number") return stop.arrivalDelaySeconds;
      if (typeof stop.delaySeconds === "number") return stop.delaySeconds;
      const fallbackDep = diffFromUnix(stop.actualDepartureUnix);
      if (fallbackDep !== null) return fallbackDep;
      if (typeof stop.departureDelaySeconds === "number") return stop.departureDelaySeconds;
      return null;
    }

    const exactDep = diffFromUnix(stop.actualDepartureUnix);
    if (exactDep !== null) return exactDep;
    if (typeof stop.departureDelaySeconds === "number") return stop.departureDelaySeconds;
    if (typeof stop.delaySeconds === "number") return stop.delaySeconds;
    const fallbackArr = diffFromUnix(stop.actualArrivalUnix);
    if (fallbackArr !== null) return fallbackArr;
    if (typeof stop.arrivalDelaySeconds === "number") return stop.arrivalDelaySeconds;
    return null;
  };

  const exact = tripUpdate.stopsBySequence.get(sequence);
  if (exact) {
    return { delaySeconds: computeDelay(exact), cancelled: exact.cancelled };
  }

  // Propagacja opóźnienia z ostatniego wcześniejszego przystanku (preferuj opóźnienie odjazdu ze stacji!)
  let propagatedDelay: number | null = tripUpdate.tripDelaySeconds;
  for (const stop of tripUpdate.sortedStops) {
    if (stop.sequence > sequence) break;
    const stepDelay = stop.departureDelaySeconds ?? stop.delaySeconds ?? stop.arrivalDelaySeconds ?? null;
    if (stepDelay !== null) {
      propagatedDelay = stepDelay;
    }
  }

  return { delaySeconds: propagatedDelay, cancelled: false };
}
