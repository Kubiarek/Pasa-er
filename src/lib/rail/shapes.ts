import { db } from "@/lib/db";
import { polishRailConfig } from "./config";

export type RailShapeLatLng = [number, number];

const MAX_CACHE_ENTRIES = 250;
const CACHE_TTL_MS = 30 * 60_000;

const globalForRailShapes = globalThis as unknown as {
  __pasazerRailShapesCache?: Map<string, { savedAt: number; points: RailShapeLatLng[] | null }>;
  __pasazerRailFeedIdCache?: { id: string | null; savedAt: number };
};

const shapeCache = (globalForRailShapes.__pasazerRailShapesCache ??= new Map());

export function invalidateRailShapesCache() {
  shapeCache.clear();
  globalForRailShapes.__pasazerRailFeedIdCache = undefined;
  (globalThis as unknown as { __pasazerRailCorridorsV2?: unknown }).__pasazerRailCorridorsV2 = undefined;
}

export async function getRailFeedIdCached(): Promise<string | null> {
  const cached = globalForRailShapes.__pasazerRailFeedIdCache;
  if (cached && Date.now() - cached.savedAt < 5 * 60_000) {
    return cached.id;
  }
  const feed = await db.transitFeed.findUnique({
    where: { provider_city: { provider: polishRailConfig.provider, city: polishRailConfig.region } },
    select: { id: true },
  });
  const id = feed?.id ?? null;
  globalForRailShapes.__pasazerRailFeedIdCache = { id, savedAt: Date.now() };
  return id;
}

/**
 * Pobiera realny przebieg torów kolejowych z tabeli `RouteShape` dla danego kursu (`tripExternalId`).
 * Działa w < 5 ms na Vercel serverless bez pobierania 34 MB archiwum ZIP.
 */
export async function getRailTripShapePoints(tripExternalId: string): Promise<RailShapeLatLng[] | null> {
  if (!tripExternalId) return null;
  const cached = shapeCache.get(tripExternalId);
  if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS) {
    return cached.points;
  }

  const feedId = await getRailFeedIdCached();
  if (!feedId) return null;

  const trip = await db.trip.findUnique({
    where: { feedId_externalId: { feedId, externalId: tripExternalId } },
    select: { shapeExternalId: true },
  });
  if (!trip?.shapeExternalId) {
    cacheEntry(tripExternalId, null);
    return null;
  }

  const shape = await db.routeShape.findUnique({
    where: { feedId_shapeExternalId: { feedId, shapeExternalId: trip.shapeExternalId } },
    select: { pointsJson: true },
  });
  if (!shape?.pointsJson) {
    cacheEntry(tripExternalId, null);
    return null;
  }

  try {
    const parsed = JSON.parse(shape.pointsJson) as unknown;
    if (Array.isArray(parsed) && parsed.length >= 2) {
      const points: RailShapeLatLng[] = [];
      for (const p of parsed) {
        if (Array.isArray(p) && p.length === 2 && typeof p[0] === "number" && typeof p[1] === "number") {
          points.push([p[0], p[1]]);
        }
      }
      const result = points.length >= 2 ? points : null;
      cacheEntry(tripExternalId, result);
      return result;
    }
  } catch {
    // Uszkodzony JSON kształtu — fallback na współrzędne stacji
  }

  cacheEntry(tripExternalId, null);
  return null;
}

function cacheEntry(key: string, points: RailShapeLatLng[] | null) {
  if (shapeCache.has(key)) shapeCache.delete(key);
  shapeCache.set(key, { savedAt: Date.now(), points });
  while (shapeCache.size > MAX_CACHE_ENTRIES) {
    const oldest = shapeCache.keys().next().value;
    if (!oldest) break;
    shapeCache.delete(oldest);
  }
}
