import { NextRequest, NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/rate-limit";
import { routeAlongOsmRailNetwork } from "@/lib/rail/osm-tracks";
import { isStraightFallbackShape, routeRoadGeometry } from "@/lib/rail/road-geometry";
import { getRailTripShapePoints } from "@/lib/rail/shapes";
import { getRouteShape } from "@/lib/zditm/gtfs";
import { metersBetween } from "@/lib/zditm/raptor";
import { sliceGtfsShape } from "@/lib/zditm/shape-slice";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

type LatLng = [number, number]; // [lat, lon]

type TransitLegInput = {
  line: string;
  tripId: string;
  mode: string;
  stops: { lat: number; lon: number }[];
};

type WalkSegmentInput = {
  from: LatLng;
  to: LatLng;
};

type GeometryRequestBody = {
  legs: TransitLegInput[];
  walks: WalkSegmentInput[];
};

const WALK_CACHE_TTL_MS = 24 * 3_600_000;
const WALK_CACHE_MAX = 300;
const globalForWalk = globalThis as unknown as {
  __pasazerWalkCache?: Map<string, { savedAt: number; points: LatLng[]; routed: boolean }>;
};
const walkCache = (globalForWalk.__pasazerWalkCache ??= new Map<
  string,
  { savedAt: number; points: LatLng[]; routed: boolean }
>());

function isInServiceRegion(lat: number, lon: number): boolean {
  // Całe województwo zachodniopomorskie (aglomeracja szczecińska + korytarze kolejowe Stargard / Goleniów / Nowogard / Gryfino / Świnoujście / Kołobrzeg / Koszalin)
  return lat >= 52.6 && lat <= 54.6 && lon >= 13.8 && lon <= 16.8;
}

function isValidLatLng(value: unknown): value is LatLng {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === "number" &&
    typeof value[1] === "number" &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1]) &&
    isInServiceRegion(value[0], value[1])
  );
}

function walkCacheKey(from: LatLng, to: LatLng): string {
  return `${from[0].toFixed(4)},${from[1].toFixed(4)}->${to[0].toFixed(4)},${to[1].toFixed(4)}`;
}

function saveWalkCache(key: string, points: LatLng[], routed: boolean) {
  if (walkCache.has(key)) walkCache.delete(key);
  walkCache.set(key, { savedAt: Date.now(), points, routed });
  while (walkCache.size > WALK_CACHE_MAX) {
    const oldest = walkCache.keys().next().value;
    if (!oldest) break;
    walkCache.delete(oldest);
  }
}

/**
 * Wyznacza realną trasę pieszą po chodnikach/przejściach za pomocą publicznego
 * routera pieszego OpenStreetMap (FOSSGIS OSRM foot). Z cache 24 h i bezpiecznym fallbackiem.
 */
async function routeWalkSegment(from: LatLng, to: LatLng): Promise<{ points: LatLng[]; routed: boolean }> {
  const straightMeters = metersBetween({ lat: from[0], lon: from[1] }, { lat: to[0], lon: to[1] });
  if (straightMeters < 20 || straightMeters > 5_000) {
    return { points: [from, to], routed: false };
  }

  const key = walkCacheKey(from, to);
  const cached = walkCache.get(key);
  if (cached && Date.now() - cached.savedAt < WALK_CACHE_TTL_MS) {
    return { points: cached.points, routed: cached.routed };
  }

  try {
    const url = `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${from[1]},${from[0]};${to[1]},${to[0]}?overview=full&geometries=geojson`;
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Pasazer-Szczecin/0.1 (Szczecin transit assistant)",
      },
      signal: AbortSignal.timeout(3_500),
    });
    if (!response.ok) throw new Error("OSRM foot error");
    const payload = (await response.json()) as {
      routes?: { geometry?: { coordinates?: [number, number][] } }[];
    };
    const coords = payload.routes?.[0]?.geometry?.coordinates;
    if (coords && coords.length >= 2) {
      const points: LatLng[] = coords.map(([lon, lat]) => [lat, lon]);
      saveWalkCache(key, points, true);
      return { points, routed: true };
    }
  } catch {
    // Fallback na linię przerywaną między punktami, jeśli OSRM jest chwilowo niedostępny
  }

  return { points: [from, to], routed: false };
}

export async function POST(request: NextRequest) {
  const rl = checkRateLimit(request, "plan-geometry", 60, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Zbyt wiele zapytań o mapę trasy. Spróbuj za chwilę." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  let body: GeometryRequestBody;
  try {
    body = (await request.json()) as GeometryRequestBody;
  } catch {
    return NextResponse.json({ error: "Nieprawidłowy JSON." }, { status: 400 });
  }

  const legs = Array.isArray(body.legs)
    ? body.legs
        .filter(
          (l): l is TransitLegInput =>
            Boolean(l && typeof l.line === "string" && l.line.length <= 24 && typeof l.tripId === "string" && l.tripId.length <= 128),
        )
        .slice(0, 6)
        .map((l) => ({
          ...l,
          stops: Array.isArray(l.stops)
            ? l.stops
                .filter(
                  (s) =>
                    s &&
                    typeof s.lat === "number" &&
                    typeof s.lon === "number" &&
                    Number.isFinite(s.lat) &&
                    Number.isFinite(s.lon) &&
                    isInServiceRegion(s.lat, s.lon),
                )
                .slice(0, 120)
            : [],
        }))
    : [];
  const walks = Array.isArray(body.walks)
    ? body.walks
        .filter((w) => w && isValidLatLng(w.from) && isValidLatLng(w.to))
        .slice(0, 8)
    : [];

  try {
    const [legGeometries, walkGeometries] = await Promise.all([
      Promise.all(
        legs.map(async (leg) => {
          const fallback: LatLng[] = (leg.stops ?? []).map((s) => [s.lat, s.lon]);
          try {
            if (leg.mode?.toUpperCase() === "TRAIN") {
              const railShape = await getRailTripShapePoints(leg.tripId);
              const isReplacementBus = /^(ZKA|BUS)\b/i.test(leg.line.trim());
              if (!isReplacementBus && fallback.length >= 2) {
                const osmTrack = routeAlongOsmRailNetwork(fallback, railShape);
                if (osmTrack && osmTrack.length >= 2) {
                  return { points: osmTrack, source: "osm-rail" as const };
                }
              }
              if (railShape && !isStraightFallbackShape(railShape) && leg.stops?.length >= 2) {
                const shapeLonLat: [number, number][] = railShape.map(([lat, lon]) => [lon, lat]);
                const sliced = sliceGtfsShape(shapeLonLat, leg.stops, 700);
                if (sliced && sliced.length >= 2) {
                  return { points: sliced, source: "gtfs-shape" as const };
                }
              }
              if (fallback.length >= 2) {
                const roadPts = await routeRoadGeometry(fallback);
                if (roadPts && roadPts.length >= 2) {
                  return { points: roadPts, source: "osrm-road" as const };
                }
              }
            } else {
              const shape = await getRouteShape({ line: leg.line, tripId: leg.tripId });
              if (shape && leg.stops?.length >= 2) {
                const sliced = sliceGtfsShape(shape.points, leg.stops);
                if (sliced && sliced.length >= 2) {
                  return { points: sliced, source: "gtfs-shape" as const };
                }
              }
            }
          } catch {
            // Fallback na współrzędne kolejnych przystanków / stacji
          }
          return { points: fallback, source: "stops" as const };
        }),
      ),
      Promise.all(walks.map((walk) => routeWalkSegment(walk.from, walk.to))),
    ]);

    return NextResponse.json(
      { legs: legGeometries, walks: walkGeometries },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json({ error: "Nie udało się wyznaczyć geometrii trasy." }, { status: 502 });
  }
}
