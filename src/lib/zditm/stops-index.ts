import { db } from "@/lib/db";

export type CachedStopEntry = {
  id: string;
  externalId: string;
  name: string;
  normalized: string;
  latitude: number;
  longitude: number;
};

type StopsIndexCache = { feedId: string; savedAt: number; stops: CachedStopEntry[] } | null;
const globalForStops = globalThis as unknown as { __pasazerStopsIndex?: StopsIndexCache };
const STOPS_CACHE_TTL_MS = 10 * 60_000;

export function normalizePolishSearch(value: string): string {
  return value
    .toLocaleLowerCase("pl-PL")
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export async function getStopsSearchIndex(feedId: string): Promise<CachedStopEntry[]> {
  const cached = globalForStops.__pasazerStopsIndex ?? null;
  if (cached && cached.feedId === feedId && Date.now() - cached.savedAt < STOPS_CACHE_TTL_MS) {
    return cached.stops;
  }
  const rows = await db.stop.findMany({
    where: { feedId },
    select: { id: true, externalId: true, name: true, latitude: true, longitude: true },
  });
  const stops = rows.map((stop) => ({
    id: stop.id,
    externalId: stop.externalId,
    name: stop.name,
    normalized: normalizePolishSearch(stop.name.trim()),
    latitude: Number(stop.latitude),
    longitude: Number(stop.longitude),
  }));
  globalForStops.__pasazerStopsIndex = { feedId, savedAt: Date.now(), stops };
  return stops;
}

export function invalidateStopsSearchIndex() {
  globalForStops.__pasazerStopsIndex = null;
}
