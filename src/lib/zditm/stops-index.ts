import { db } from "@/lib/db";

export type CachedStopEntry = {
  id: string;
  externalId: string;
  name: string;
  normalized: string;
};

let cachedStopsIndex: { feedId: string; savedAt: number; stops: CachedStopEntry[] } | null = null;
const STOPS_CACHE_TTL_MS = 10 * 60_000;

export function normalizePolishSearch(value: string): string {
  return value
    .toLocaleLowerCase("pl-PL")
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export async function getStopsSearchIndex(feedId: string): Promise<CachedStopEntry[]> {
  if (
    cachedStopsIndex &&
    cachedStopsIndex.feedId === feedId &&
    Date.now() - cachedStopsIndex.savedAt < STOPS_CACHE_TTL_MS
  ) {
    return cachedStopsIndex.stops;
  }
  const rows = await db.stop.findMany({
    where: { feedId },
    select: { id: true, externalId: true, name: true },
  });
  const stops = rows.map((stop) => ({
    ...stop,
    normalized: normalizePolishSearch(stop.name.trim()),
  }));
  cachedStopsIndex = { feedId, savedAt: Date.now(), stops };
  return stops;
}

export function invalidateStopsSearchIndex() {
  cachedStopsIndex = null;
}
