import GtfsRealtimeBindings from "gtfs-realtime-bindings";

import { zditm } from "./config";

const TRIP_CANCELED = GtfsRealtimeBindings.transit_realtime.TripDescriptor.ScheduleRelationship.CANCELED;
const STOP_SKIPPED = GtfsRealtimeBindings.transit_realtime.TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED;

type StopUpdate = {
  sequence: number;
  delaySeconds: number | null;
  cancelled: boolean;
};

export type RealtimeTripUpdate = {
  cancelled: boolean;
  tripDelaySeconds: number | null;
  stopsBySequence: Map<number, StopUpdate>;
  sortedStops: StopUpdate[];
};

export type RealtimeTripSnapshot = {
  updates: Map<string, RealtimeTripUpdate>;
  fetchedAt: string;
};

const CACHE_TTL_MS = 8_000;

let cachedSnapshot: { data: RealtimeTripSnapshot; savedAt: number } | null = null;
let inFlight: Promise<RealtimeTripSnapshot> | null = null;

async function fetchRealtimeTripUpdates(): Promise<RealtimeTripSnapshot> {
  const response = await fetch(zditm.feeds.tripUpdates, {
    cache: "no-store",
    headers: { "User-Agent": "Pasazer/0.1 (Szczecin transit assistant)" },
    signal: AbortSignal.timeout(10_000),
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
      const delaySeconds =
        typeof stopUpdate.departure?.delay === "number"
          ? stopUpdate.departure.delay
          : typeof stopUpdate.arrival?.delay === "number"
            ? stopUpdate.arrival.delay
            : tripDelaySeconds;

      const entry: StopUpdate = {
        sequence: stopUpdate.stopSequence,
        delaySeconds,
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
  if (cachedSnapshot && Date.now() - cachedSnapshot.savedAt < CACHE_TTL_MS) {
    return cachedSnapshot.data;
  }

  if (!inFlight) {
    inFlight = fetchRealtimeTripUpdates()
      .then((data) => {
        cachedSnapshot = { data, savedAt: Date.now() };
        return data;
      })
      .finally(() => {
        inFlight = null;
      });
  }

  return inFlight;
}

/**
 * Wyznacza status realtime dla konkretnego przystanku na kursie.
 * Zgodnie ze specyfikacją GTFS-Realtime, jeśli przewoźnik nie podał wpisu
 * dokładnie dla tej sekwencji, propaguje opóźnienie z najbliższego wcześniejszego
 * przystanku (lub ogólnego opóźnienia kursu).
 */
export function resolveStopRealtime(
  tripUpdate: RealtimeTripUpdate | undefined,
  sequence: number,
): { delaySeconds: number | null; cancelled: boolean } {
  if (!tripUpdate) return { delaySeconds: null, cancelled: false };
  if (tripUpdate.cancelled) return { delaySeconds: null, cancelled: true };

  const exact = tripUpdate.stopsBySequence.get(sequence);
  if (exact) {
    return { delaySeconds: exact.delaySeconds, cancelled: exact.cancelled };
  }

  // Propagacja opóźnienia z ostatniego wcześniejszego przystanku
  let propagatedDelay: number | null = tripUpdate.tripDelaySeconds;
  for (const stop of tripUpdate.sortedStops) {
    if (stop.sequence > sequence) break;
    if (stop.delaySeconds !== null) {
      propagatedDelay = stop.delaySeconds;
    }
  }

  return { delaySeconds: propagatedDelay, cancelled: false };
}
