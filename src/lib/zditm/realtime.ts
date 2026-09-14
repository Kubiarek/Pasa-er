import GtfsRealtimeBindings from "gtfs-realtime-bindings";

import { zditm } from "./config";

type StopUpdate = {
  delaySeconds: number | null;
  cancelled: boolean;
};

export type RealtimeTripUpdate = {
  cancelled: boolean;
  stops: Map<string, StopUpdate>;
};

let cachedUpdates: Map<string, RealtimeTripUpdate> | undefined;
let cachedAt = 0;

/**
 * Ładuje oficjalne aktualizacje GTFS-Realtime dla kursów ZDiTM.
 * Krótki cache sprawia, że wielu pasażerów nie odpytuje źródła niezależnie.
 */
export async function getRealtimeTripUpdates() {
  if (cachedUpdates && Date.now() - cachedAt < 8_000) return cachedUpdates;

  const response = await fetch(zditm.feeds.tripUpdates, {
    cache: "no-store",
    headers: { "User-Agent": "Pasazer/0.1 (development)" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Nie udało się pobrać aktualizacji GTFS-Realtime ZDiTM.");

  const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(await response.arrayBuffer()));
  const updates = new Map<string, RealtimeTripUpdate>();

  for (const entity of feed.entity) {
    const tripUpdate = entity.tripUpdate;
    const tripId = tripUpdate?.trip.tripId;
    if (!tripUpdate || !tripId) continue;

    const cancelled = tripUpdate.trip.scheduleRelationship === 3;
    const stops = new Map<string, StopUpdate>();
    for (const stopUpdate of tripUpdate.stopTimeUpdate ?? []) {
      if (!stopUpdate.stopId) continue;
      const delaySeconds = stopUpdate.departure?.delay ?? stopUpdate.arrival?.delay ?? tripUpdate.delay ?? null;
      stops.set(stopUpdate.stopId, {
        delaySeconds,
        cancelled: stopUpdate.scheduleRelationship === 1,
      });
    }
    updates.set(tripId, { cancelled, stops });
  }

  cachedUpdates = updates;
  cachedAt = Date.now();
  return updates;
}
