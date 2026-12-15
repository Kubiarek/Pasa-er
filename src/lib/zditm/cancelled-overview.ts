import { db } from "@/lib/db";
import { getRailRealtimeTripUpdates } from "@/lib/rail/realtime";
import { getRailFeedIdCached } from "@/lib/rail/shapes";
import { zditm } from "./config";
import { getRealtimeTripUpdates, type RealtimeTripUpdate } from "./realtime";
import { formatGtfsTime, shiftDateKey, warsawClock } from "./service-date";

export type CancelledOverviewItem = {
  tripExternalId: string;
  source: "zditm" | "rail";
  line: string;
  mode: string;
  direction: string | null;
  originStop: string;
  destinationStop: string | null;
  departureTime: string;
  departureSeconds: number;
  partial: boolean;
  skippedStopsCount?: number;
  totalStopsCount?: number;
};

type CachedState = {
  cached: { data: CancelledOverviewItem[]; savedAt: number } | null;
  inFlight: Promise<CancelledOverviewItem[]> | null;
  zditmFeedId: { id: string | null; savedAt: number } | null;
};

const CACHE_TTL_MS = 30_000;
const FEED_ID_TTL_MS = 10 * 60_000;
const MAX_IDS_PER_SOURCE = 60;

const globalForOverview = globalThis as unknown as { __pasazerCancelledOverviewCache?: CachedState };
const state: CachedState = (globalForOverview.__pasazerCancelledOverviewCache ??= {
  cached: null,
  inFlight: null,
  zditmFeedId: null,
});

async function getZditmFeedIdCached(): Promise<string | null> {
  if (state.zditmFeedId && Date.now() - state.zditmFeedId.savedAt < FEED_ID_TTL_MS) {
    return state.zditmFeedId.id;
  }
  const feed = await db.transitFeed.findUnique({
    where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
    select: { id: true },
  });
  const id = feed?.id ?? null;
  state.zditmFeedId = { id, savedAt: Date.now() };
  return id;
}

function classifyCancellation(update: RealtimeTripUpdate): {
  kind: "none" | "full" | "partial";
  skippedCount: number;
} {
  const skippedCount = update.sortedStops.filter((s) => s.cancelled).length;
  const allSkipped = update.sortedStops.length > 0 && skippedCount === update.sortedStops.length;
  if (update.cancelled || allSkipped) {
    return { kind: "full", skippedCount };
  }
  if (skippedCount > 0) {
    return { kind: "partial", skippedCount };
  }
  return { kind: "none", skippedCount: 0 };
}

async function buildCancelledOverview(): Promise<CancelledOverviewItem[]> {
  const clock = warsawClock();
  const todayCompact = clock.dateKey.replace(/-/g, "");
  const allowedRailDates = new Set<string>([todayCompact]);
  if (clock.secondsSinceMidnight < 3 * 3600) {
    allowedRailDates.add(shiftDateKey(clock.dateKey, -1).dateKey.replace(/-/g, ""));
  }

  const [zditmRt, railRt] = await Promise.all([
    getRealtimeTripUpdates().catch(() => null),
    getRailRealtimeTripUpdates().catch(() => null),
  ]);

  const zditmCancelled = new Map<string, { partial: boolean; skippedCount: number }>();
  if (zditmRt) {
    for (const [tripId, update] of zditmRt.updates) {
      const cls = classifyCancellation(update);
      if (cls.kind === "none") continue;
      zditmCancelled.set(tripId, { partial: cls.kind === "partial", skippedCount: cls.skippedCount });
      if (zditmCancelled.size >= MAX_IDS_PER_SOURCE) break;
    }
  }

  const railCancelled = new Map<string, { partial: boolean; skippedCount: number }>();
  if (railRt) {
    for (const [key, update] of railRt.updates) {
      if (update.startDate && !allowedRailDates.has(update.startDate)) continue;
      const cls = classifyCancellation(update);
      if (cls.kind === "none") continue;
      const tripId = update.startDate && key.endsWith(`:${update.startDate}`)
        ? key.slice(0, -(update.startDate.length + 1))
        : key;
      const existing = railCancelled.get(tripId);
      // Prefer full cancellation over partial if duplicated
      if (!existing || (existing.partial && cls.kind === "full")) {
        railCancelled.set(tripId, { partial: cls.kind === "partial", skippedCount: cls.skippedCount });
      }
      if (railCancelled.size >= MAX_IDS_PER_SOURCE) break;
    }
  }

  if (zditmCancelled.size === 0 && railCancelled.size === 0) {
    return [];
  }

  const [zditmFeedId, railFeedId] = await Promise.all([
    zditmCancelled.size > 0 ? getZditmFeedIdCached().catch(() => null) : Promise.resolve(null),
    railCancelled.size > 0 ? getRailFeedIdCached().catch(() => null) : Promise.resolve(null),
  ]);

  const fetchTripsForSource = async (
    feedId: string | null,
    cancelledMap: Map<string, { partial: boolean; skippedCount: number }>,
    source: "zditm" | "rail",
  ): Promise<CancelledOverviewItem[]> => {
    if (!feedId || cancelledMap.size === 0) return [];
    const ids = [...cancelledMap.keys()];
    const rows = await db.trip.findMany({
      where: { feedId, externalId: { in: ids } },
      select: {
        externalId: true,
        headsign: true,
        route: { select: { shortName: true, mode: true } },
        stopTimes: {
          orderBy: { sequence: "asc" },
          select: {
            departureSeconds: true,
            arrivalSeconds: true,
            stop: { select: { name: true } },
          },
        },
      },
    });

    const items: CancelledOverviewItem[] = [];
    const minActiveSec = clock.secondsSinceMidnight - 45 * 60;

    for (const row of rows) {
      const meta = cancelledMap.get(row.externalId);
      if (!meta) continue;
      const first = row.stopTimes[0];
      const last = row.stopTimes[row.stopTimes.length - 1];
      const firstDepSec = first?.departureSeconds ?? first?.arrivalSeconds ?? 0;
      const lastArrSec = last?.arrivalSeconds ?? last?.departureSeconds ?? firstDepSec;
      // Pomijamy kursy zakończone ponad 45 min temu, żeby lista była aktualna
      if (lastArrSec < minActiveSec) continue;

      const originStop = first?.stop.name ?? "";
      const destinationStop = last?.stop.name ?? null;
      items.push({
        tripExternalId: row.externalId,
        source,
        line: row.route.shortName,
        mode: row.route.mode,
        direction: row.headsign || destinationStop,
        originStop,
        destinationStop,
        departureTime: formatGtfsTime(firstDepSec),
        departureSeconds: firstDepSec,
        partial: meta.partial,
        skippedStopsCount: meta.partial ? meta.skippedCount : undefined,
        totalStopsCount: meta.partial ? row.stopTimes.length : undefined,
      });
    }
    return items;
  };

  const [zditmItems, railItems] = await Promise.all([
    fetchTripsForSource(zditmFeedId, zditmCancelled, "zditm"),
    fetchTripsForSource(railFeedId, railCancelled, "rail"),
  ]);

  const combined = [...zditmItems, ...railItems].sort((a, b) => a.departureSeconds - b.departureSeconds);
  return combined.slice(0, 60);
}

/**
 * Zwraca zbiorczą listę aktualnie odwołanych kursów (ZDiTM Szczecin + Kolej Zachodniopomorskie)
 * do zakładki Powiadomienia (cache 30 s + deduplikacja równoległych żądań).
 */
export async function getActiveCancelledTripsOverview(): Promise<CancelledOverviewItem[]> {
  const now = Date.now();
  if (state.cached && now - state.cached.savedAt < CACHE_TTL_MS) {
    return state.cached.data;
  }
  if (!state.inFlight) {
    state.inFlight = buildCancelledOverview()
      .then((data) => {
        state.cached = { data, savedAt: Date.now() };
        return data;
      })
      .catch(() => state.cached?.data ?? [])
      .finally(() => {
        state.inFlight = null;
      });
  }
  return state.inFlight;
}
