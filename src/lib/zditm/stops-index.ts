import { db } from "@/lib/db";

export type CachedStopEntry = {
  id: string;
  externalId: string;
  name: string;
  normalized: string;
  latitude: number;
  longitude: number;
  parentExternalId: string | null;
};

type StopsIndexCacheEntry = { savedAt: number; stops: CachedStopEntry[] };
const globalForStops = globalThis as unknown as {
  __pasazerStopsIndexMap?: Map<string, StopsIndexCacheEntry>;
};
const stopsIndexMap = (globalForStops.__pasazerStopsIndexMap ??= new Map<string, StopsIndexCacheEntry>());
const STOPS_CACHE_TTL_MS = 10 * 60_000;

export function normalizePolishSearch(value: string): string {
  return value
    .toLocaleLowerCase("pl-PL")
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export async function getStopsSearchIndex(feedId: string): Promise<CachedStopEntry[]> {
  const cached = stopsIndexMap.get(feedId);
  if (cached && Date.now() - cached.savedAt < STOPS_CACHE_TTL_MS) {
    return cached.stops;
  }
  const rows = await db.stop.findMany({
    where: { feedId },
    select: { id: true, externalId: true, name: true, latitude: true, longitude: true, parentExternalId: true },
  });
  const stops = rows.map((stop) => ({
    id: stop.id,
    externalId: stop.externalId,
    name: stop.name,
    normalized: normalizePolishSearch(stop.name.trim()),
    latitude: Number(stop.latitude),
    longitude: Number(stop.longitude),
    parentExternalId: stop.parentExternalId,
  }));
  stopsIndexMap.set(feedId, { savedAt: Date.now(), stops });
  return stops;
}

export function invalidateStopsSearchIndex() {
  stopsIndexMap.clear();
}
