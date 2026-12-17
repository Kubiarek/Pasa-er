import { db } from "@/lib/db";
import { getRailRealtimeTripUpdates } from "@/lib/rail/realtime";
import { getRailFeedIdCached } from "@/lib/rail/shapes";
import { zditm } from "./config";
import { getRealtimeTripUpdates, type RealtimeTripUpdate } from "./realtime";
import {
  capCancelledIds,
  createOverviewResolver,
  isTripStillRelevant,
  railDayShift,
  sortAndLimitOverview,
} from "./cancelled-overview-core";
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

type FeedIdCache = { id: string | null; savedAt: number } | null;

const FEED_ID_TTL_MS = 10 * 60_000;

const globalForOverview = globalThis as unknown as {
  __pasazerCancelledOverviewFeedId?: { value: FeedIdCache };
  __pasazerCancelledOverviewResolver?: ReturnType<typeof createOverviewResolver<CancelledOverviewItem>>;
};
const feedIdState = (globalForOverview.__pasazerCancelledOverviewFeedId ??= { value: null });

async function getZditmFeedIdCached(): Promise<string | null> {
  if (feedIdState.value && Date.now() - feedIdState.value.savedAt < FEED_ID_TTL_MS) {
    return feedIdState.value.id;
  }
  const feed = await db.transitFeed.findUnique({
    where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
    select: { id: true },
  });
  const id = feed?.id ?? null;
  feedIdState.value = { id, savedAt: Date.now() };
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

  type CancelMeta = { partial: boolean; skippedCount: number; startDate?: string | null };
  const zditmCandidates: Array<[string, CancelMeta]> = [];
  if (zditmRt) {
    for (const [tripId, update] of zditmRt.updates) {
      const cls = classifyCancellation(update);
      if (cls.kind === "none") continue;
      zditmCandidates.push([tripId, { partial: cls.kind === "partial", skippedCount: cls.skippedCount }]);
    }
  }
  const zditmCancelled = capCancelledIds(zditmCandidates);

  const railCandidates = new Map<string, CancelMeta>();
  if (railRt) {
    for (const [key, update] of railRt.updates) {
      if (update.startDate && !allowedRailDates.has(update.startDate)) continue;
      const cls = classifyCancellation(update);
      if (cls.kind === "none") continue;
      const tripId = update.startDate && key.endsWith(`:${update.startDate}`)
        ? key.slice(0, -(update.startDate.length + 1))
        : key;
      const existing = railCandidates.get(tripId);
      // Prefer full cancellation over partial if duplicated
      if (!existing || (existing.partial && cls.kind === "full")) {
        railCandidates.set(tripId, {
          partial: cls.kind === "partial",
          skippedCount: cls.skippedCount,
          startDate: update.startDate,
        });
      }
    }
  }
  const railCancelled = capCancelledIds([...railCandidates.entries()]);

  if (zditmCancelled.size === 0 && railCancelled.size === 0) {
    return [];
  }

  const [zditmFeedId, railFeedId] = await Promise.all([
    zditmCancelled.size > 0 ? getZditmFeedIdCached().catch(() => null) : Promise.resolve(null),
    railCancelled.size > 0 ? getRailFeedIdCached().catch(() => null) : Promise.resolve(null),
  ]);

  const fetchTripsForSource = async (
    feedId: string | null,
    cancelledMap: Map<string, CancelMeta>,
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

    for (const row of rows) {
      const meta = cancelledMap.get(row.externalId);
      if (!meta) continue;
      const first = row.stopTimes[0];
      const last = row.stopTimes[row.stopTimes.length - 1];
      const firstDepSec = first?.departureSeconds ?? first?.arrivalSeconds ?? 0;
      const lastArrSec = last?.arrivalSeconds ?? last?.departureSeconds ?? firstDepSec;
      // Pomijamy kursy zakończone ponad 45 min temu (dla wczorajszych kursów kolejowych przesuwamy „teraz” o dobę)
      const dayShift = source === "rail" ? railDayShift(meta.startDate, todayCompact) : 0;
      if (
        !isTripStillRelevant({
          lastArrivalSeconds: lastArrSec,
          nowSecondsSinceMidnight: clock.secondsSinceMidnight,
          dayShift,
        })
      ) {
        continue;
      }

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

  return sortAndLimitOverview([...zditmItems, ...railItems]);
}

/**
 * Zwraca zbiorczą listę aktualnie odwołanych kursów (ZDiTM Szczecin + Kolej Zachodniopomorskie)
 * do zakładki Powiadomienia (cache 30 s + deduplikacja równoległych żądań).
 */
export async function getActiveCancelledTripsOverview(): Promise<CancelledOverviewItem[]> {
  return getResolver().get();
}

/** Ostatni zapamiętany wynik (bez wywoływania feedów) — do odpowiedzi awaryjnych po timeoucie. */
export function peekCancelledTripsOverviewCache(): CancelledOverviewItem[] | null {
  return getResolver().peek();
}

function getResolver() {
  return (globalForOverview.__pasazerCancelledOverviewResolver ??= createOverviewResolver(buildCancelledOverview));
}
