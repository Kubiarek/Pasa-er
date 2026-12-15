import type { RailShapeLatLng } from "./shapes";

const ROAD_CACHE_TTL_MS = 24 * 3_600_000;
const ROAD_FAIL_COOLDOWN_MS = 60_000;
const ROAD_CACHE_MAX = 200;

const OSRM_DRIVING_ENDPOINTS = [
  "https://routing.openstreetmap.de/routed-car/route/v1/driving",
  "https://router.project-osrm.org/route/v1/driving",
] as const;

type RoadCacheEntry = {
  savedAt: number;
  points: RailShapeLatLng[];
};

type RoadGeometryGlobalState = {
  cache: Map<string, RoadCacheEntry>;
  failAt: Map<string, number>;
  inFlight: Map<string, Promise<RailShapeLatLng[] | null>>;
};

const globalForRoad = globalThis as unknown as { __pasazerRoadGeometry?: RoadGeometryGlobalState };
const roadState: RoadGeometryGlobalState = (globalForRoad.__pasazerRoadGeometry ??= {
  cache: new Map(),
  failAt: new Map(),
  inFlight: new Map(),
});

export function clearRoadGeometryCache() {
  roadState.cache.clear();
  roadState.failAt.clear();
  roadState.inFlight.clear();
}

function approxMeters(a: RailShapeLatLng, b: RailShapeLatLng): number {
  const dLat = (b[0] - a[0]) * 111_320;
  const dLon = (b[1] - a[1]) * 111_320 * Math.cos(((a[0] + b[0]) / 2) * (Math.PI / 180));
  return Math.hypot(dLat, dLon);
}

/**
 * Usuwa sąsiednie duplikaty / punkty odległe o mniej niż `minDistMeters`
 * i ogranicza liczbę punktów pośrednich dla zapytań OSRM.
 */
export function dedupeWaypoints(points: RailShapeLatLng[], minDistMeters = 40, maxPoints = 25): RailShapeLatLng[] {
  const clean: RailShapeLatLng[] = [];
  for (const pt of points) {
    if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
    const prev = clean[clean.length - 1];
    if (!prev || approxMeters(prev, pt) >= minDistMeters) {
      clean.push([Number(pt[0].toFixed(5)), Number(pt[1].toFixed(5))]);
    }
  }
  if (clean.length <= maxPoints) return clean;
  const sampled: RailShapeLatLng[] = [clean[0]];
  const step = (clean.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i += 1) {
    sampled.push(clean[Math.round(i * step)]);
  }
  sampled.push(clean[clean.length - 1]);
  return sampled;
}

export function canonicalWaypointsKey(points: RailShapeLatLng[]): string {
  return points.map(([lat, lon]) => `${lat.toFixed(4)},${lon.toFixed(4)}`).join(";");
}

export function undirectedWaypointsKey(points: RailShapeLatLng[]): string {
  const fwd = points.map(([lat, lon]) => `${lat.toFixed(3)},${lon.toFixed(3)}`).join("|");
  const rev = [...points]
    .reverse()
    .map(([lat, lon]) => `${lat.toFixed(3)},${lon.toFixed(3)}`)
    .join("|");
  return fwd < rev ? fwd : rev;
}

/**
 * Wykrywa zdegenerowane kształty typu „linia prosta od punktu do punktu”
 * (np. 2 punkty na dystansie 50 km albo wyłącznie surowe punkty stacji bez krzywizny trasy).
 */
export function isStraightFallbackShape(points: RailShapeLatLng[] | null | undefined): boolean {
  if (!points || points.length < 2) return true;
  let totalMeters = 0;
  let maxSegMeters = 0;
  for (let i = 1; i < points.length; i += 1) {
    const seg = approxMeters(points[i - 1], points[i]);
    totalMeters += seg;
    if (seg > maxSegMeters) maxSegMeters = seg;
  }
  if (totalMeters < 4_000) return false;
  // 2-punktowa kreska na dystansie > 4 km to zawsze surowy odcinek prosty
  if (points.length === 2) return true;
  // Jeśli średni odstęp między wierzchołkami przekracza 3.5 km i istnieje odcinek prosty > 6 km,
  // to niemal na pewno są to surowe współrzędne stacji zamiast rzeczywistej geometrii trasy.
  const avgSegMeters = totalMeters / (points.length - 1);
  return points.length <= 12 && maxSegMeters > 6_000 && avgSegMeters > 3_500;
}

/**
 * Upraszcza polilinię drogową (Douglas-Peucker), aby zachować wyraźne zakręty przy małym rozmiarze JSON.
 */
export function simplifyRoadPolyline(points: RailShapeLatLng[], toleranceDeg = 0.00022): RailShapeLatLng[] {
  if (points.length <= 2) return points;
  const sqTol = toleranceDeg * toleranceDeg;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let maxDistSq = 0;
    let index = first;
    const [ax, ay] = points[first];
    const [bx, by] = points[last];
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;

    for (let i = first + 1; i < last; i += 1) {
      const [px, py] = points[i];
      let t = lenSq > 0 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const projX = ax + t * dx;
      const projY = ay + t * dy;
      const distSq = (px - projX) * (px - projX) + (py - projY) * (py - projY);
      if (distSq > maxDistSq) {
        maxDistSq = distSq;
        index = i;
      }
    }

    if (maxDistSq > sqTol && index > first && index < last) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }

  const out: RailShapeLatLng[] = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i]) {
      out.push([Number(points[i][0].toFixed(5)), Number(points[i][1].toFixed(5))]);
    }
  }
  return out;
}

/**
 * Gdy zewnętrzny router OSRM jest chwilowo niedostępny i zostały tylko surowe punkty przystanków,
 * odfiltrowuje 2-punktowe „skróty po prostej” między końcami korytarza, jeśli istnieje pełniejszy
 * wieloprzystankowy wariant między tymi samymi stacjami końcowymi.
 */
export function filterRedundantStraightCorridors<T extends { pts: RailShapeLatLng[]; routed?: boolean }>(
  entries: T[],
): T[] {
  const endpointKey = (pts: RailShapeLatLng[]) => {
    const a = pts[0];
    const b = pts[pts.length - 1];
    const k1 = `${a[0].toFixed(2)},${a[1].toFixed(2)}|${b[0].toFixed(2)},${b[1].toFixed(2)}`;
    const k2 = `${b[0].toFixed(2)},${b[1].toFixed(2)}|${a[0].toFixed(2)},${a[1].toFixed(2)}`;
    return k1 < k2 ? k1 : k2;
  };

  const richerByEndpoints = new Set<string>();
  for (const e of entries) {
    if (e.pts.length >= 3 || e.routed) {
      richerByEndpoints.add(endpointKey(e.pts));
    }
  }

  return entries.filter((e) => {
    if (e.routed || e.pts.length >= 3) return true;
    return !richerByEndpoints.has(endpointKey(e.pts));
  });
}

function saveRoadCache(key: string, points: RailShapeLatLng[]) {
  if (roadState.cache.has(key)) roadState.cache.delete(key);
  roadState.cache.set(key, { savedAt: Date.now(), points });
  roadState.failAt.delete(key);
  while (roadState.cache.size > ROAD_CACHE_MAX) {
    const oldest = roadState.cache.keys().next().value;
    if (!oldest) break;
    roadState.cache.delete(oldest);
  }
}

function isInExtendedRoadRegion(lat: number, lon: number): boolean {
  return lat >= 51.0 && lat <= 55.5 && lon >= 12.0 && lon <= 19.0;
}

/**
 * Wyznacza rzeczywisty przebieg drogi (autostrady / drogi krajowe i regionalne) między kolejnymi
 * przystankami autobusu zastępczego ZKA lub kursu bez `shape_id` za pomocą OSRM driving (OSM).
 * Wyniki są cache'owane 24 h w pamięci procesu, z deduplikacją równoległych żądań i krótkim backoffem błędów.
 */
export async function routeRoadGeometry(rawWaypoints: RailShapeLatLng[]): Promise<RailShapeLatLng[] | null> {
  const waypoints = dedupeWaypoints(rawWaypoints);
  if (waypoints.length < 2) return null;

  const key = canonicalWaypointsKey(waypoints);
  const cached = roadState.cache.get(key);
  if (cached && Date.now() - cached.savedAt < ROAD_CACHE_TTL_MS) {
    return cached.points;
  }

  const lastFail = roadState.failAt.get(key);
  if (lastFail && Date.now() - lastFail < ROAD_FAIL_COOLDOWN_MS) {
    return null;
  }

  const pending = roadState.inFlight.get(key);
  if (pending) return pending;

  const promise = (async (): Promise<RailShapeLatLng[] | null> => {
    const coordsStr = waypoints.map(([lat, lon]) => `${lon.toFixed(5)},${lat.toFixed(5)}`).join(";");

    for (const baseUrl of OSRM_DRIVING_ENDPOINTS) {
      try {
        const url = `${baseUrl}/${coordsStr}?overview=full&geometries=geojson`;
        const response = await fetch(url, {
          headers: {
            Accept: "application/json",
            "User-Agent": "Pasazer-Szczecin/0.2 (Szczecin transit assistant)",
          },
          signal: AbortSignal.timeout(4_500),
        });
        if (!response.ok) continue;

        const payload = (await response.json()) as {
          code?: string;
          routes?: { geometry?: { coordinates?: [number, number][] } }[];
        };
        const coords = payload.routes?.[0]?.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) continue;

        const points: RailShapeLatLng[] = [];
        let valid = true;
        for (const pair of coords) {
          if (
            !Array.isArray(pair) ||
            pair.length < 2 ||
            !Number.isFinite(pair[0]) ||
            !Number.isFinite(pair[1]) ||
            !isInExtendedRoadRegion(pair[1], pair[0])
          ) {
            valid = false;
            break;
          }
          points.push([pair[1], pair[0]]);
        }
        if (!valid || points.length < 2) continue;

        const simplified = simplifyRoadPolyline(points, 0.00022);
        if (simplified.length >= 2) {
          saveRoadCache(key, simplified);
          return simplified;
        }
      } catch {
        // Spróbuj kolejnego endpointu OSRM
      }
    }

    roadState.failAt.set(key, Date.now());
    return null;
  })().finally(() => {
    roadState.inFlight.delete(key);
  });

  roadState.inFlight.set(key, promise);
  return promise;
}
