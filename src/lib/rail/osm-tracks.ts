import rawNetwork from "./osm-rail-network.json";
import type { RailShapeLatLng } from "./shapes";

type RawOsmEdge = {
  u: number;
  v: number;
  de?: number;
  m: number;
  p: [number, number][];
};

type RawOsmNetwork = {
  version: number;
  generatedAt: string;
  attribution: string;
  nodes: [number, number][];
  edges: RawOsmEdge[];
};

type IndexedEdge = {
  id: number;
  u: number;
  v: number;
  isDe: boolean;
  lengthMeters: number;
  points: RailShapeLatLng[];
  cumMeters: number[];
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  startBearing: number; // bearing leaving u along edge
  endBearing: number;   // bearing arriving at v along edge (so leaving v is reversed)
};

export type OsmRailCorridor = {
  points: RailShapeLatLng[];
  isCrossBorderDe: boolean;
};

type SnapProjection = {
  edgeId: number;
  segIdx: number;
  t: number;
  lat: number;
  lon: number;
  distMeters: number;
  distAlongEdge: number;
};

const ROUTE_CACHE_MAX = 300;
const routeCache = new Map<string, RailShapeLatLng[]>();

function approxMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * 111_320;
  const dLon = (lon2 - lon1) * 111_320 * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  return Math.hypot(dLat, dLon);
}

function bearingRad(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = lat2 - lat1;
  const dLon = (lon2 - lon1) * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  return Math.atan2(dLon, dLat);
}

function reverseBearing(rad: number): number {
  return rad > 0 ? rad - Math.PI : rad + Math.PI;
}

function angleDiffDeg(a: number, b: number): number {
  let diff = Math.abs(a - b) * (180 / Math.PI);
  if (diff > 180) diff = 360 - diff;
  return diff;
}

// Zbuduj raz leniwie indeksowany graf torów OSM (128 węzłów, ~85 krawędzi -> mikrosekundy w RAM)
let cachedGraph: {
  nodesCount: number;
  edges: IndexedEdge[];
  adj: number[][];
  mergedCorridors: OsmRailCorridor[];
} | null = null;

function getGraph() {
  if (cachedGraph) return cachedGraph;
  const net = rawNetwork as RawOsmNetwork;
  const nodesCount = net.nodes.length;
  const adj: number[][] = Array.from({ length: nodesCount }, () => []);
  const edges: IndexedEdge[] = [];

  for (let id = 0; id < net.edges.length; id += 1) {
    const raw = net.edges[id];
    const pts = raw.p as RailShapeLatLng[];
    if (pts.length < 2) continue;

    const cum: number[] = [0];
    let minLat = pts[0][0];
    let maxLat = pts[0][0];
    let minLon = pts[0][1];
    let maxLon = pts[0][1];

    for (let i = 1; i < pts.length; i += 1) {
      const [lat, lon] = pts[i];
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      cum.push(cum[i - 1] + approxMeters(pts[i - 1][0], pts[i - 1][1], lat, lon));
    }

    const totalLen = Math.max(1, cum[cum.length - 1]);
    const p0 = pts[0];
    const p1 = pts[1];
    const pn1 = pts[pts.length - 2];
    const pn = pts[pts.length - 1];

    const edge: IndexedEdge = {
      id: edges.length,
      u: raw.u,
      v: raw.v,
      isDe: raw.de === 1,
      lengthMeters: totalLen,
      points: pts,
      cumMeters: cum,
      minLat,
      maxLat,
      minLon,
      maxLon,
      startBearing: bearingRad(p0[0], p0[1], p1[0], p1[1]),
      endBearing: bearingRad(pn1[0], pn1[1], pn[0], pn[1]),
    };
    edges.push(edge);
    if (raw.u < nodesCount) adj[raw.u].push(edge.id);
    if (raw.v < nodesCount) adj[raw.v].push(edge.id);
  }

  // Zbuduj gładkie, ciągłe polilinie korytarzy w tle (scalając łańcuchy stopnia 2 o tym samym fladze PL/DE)
  const visited = new Uint8Array(edges.length);
  const mergedCorridors: OsmRailCorridor[] = [];

  const isStopNode = (nodeId: number): boolean => {
    const inc = adj[nodeId];
    if (!inc || inc.length !== 2) return true;
    return edges[inc[0]].isDe !== edges[inc[1]].isDe;
  };

  for (let nodeId = 0; nodeId < nodesCount; nodeId += 1) {
    if (!isStopNode(nodeId)) continue;
    for (const startEdgeId of adj[nodeId]) {
      if (visited[startEdgeId]) continue;
      const isDe = edges[startEdgeId].isDe;
      const pts: RailShapeLatLng[] = [];
      let curNode = nodeId;
      let curEdgeId = startEdgeId;

      while (true) {
        visited[curEdgeId] = 1;
        const e = edges[curEdgeId];
        const forward = e.u === curNode;
        const segPts = forward ? e.points : [...e.points].reverse();
        if (pts.length === 0) {
          pts.push(...segPts);
        } else {
          pts.push(...segPts.slice(1));
        }
        curNode = forward ? e.v : e.u;
        if (isStopNode(curNode)) break;
        const nextInc = adj[curNode];
        const nextEdgeId = nextInc[0] === curEdgeId ? nextInc[1] : nextInc[0];
        if (visited[nextEdgeId]) break;
        curEdgeId = nextEdgeId;
      }

      if (pts.length >= 2) {
        mergedCorridors.push({ points: pts, isCrossBorderDe: isDe });
      }
    }
  }

  // Ewentualne pozostałe zamknięte pętle
  for (let edgeId = 0; edgeId < edges.length; edgeId += 1) {
    if (visited[edgeId]) continue;
    visited[edgeId] = 1;
    mergedCorridors.push({ points: edges[edgeId].points, isCrossBorderDe: edges[edgeId].isDe });
  }

  cachedGraph = { nodesCount, edges, adj, mergedCorridors };
  return cachedGraph;
}

/**
 * Zwraca czystą, zdeduplikowaną sieć rzeczywistych torów kolejowych OpenStreetMap dla regionu
 * (1 gładka linia na każdy korytarz pasażerski — zero nakładających się 20 linii na tym samym torze!).
 */
export function getOsmRailCorridors(): OsmRailCorridor[] {
  return getGraph().mergedCorridors;
}

/**
 * Rzutuje dowolny punkt (np. stację kolejową) na najbliższe odcinki sieci torów OSM w promieniu `maxMeters`.
 */
function snapPointToEdges(lat: number, lon: number, maxMeters = 1_400, maxResults = 3): SnapProjection[] {
  const { edges } = getGraph();
  const degPadLat = maxMeters / 111_000 + 0.002;
  const degPadLon = maxMeters / (111_000 * Math.cos((lat * Math.PI) / 180)) + 0.003;
  const cosLat = Math.cos((lat * Math.PI) / 180);

  const hits: SnapProjection[] = [];

  for (const edge of edges) {
    if (
      lat < edge.minLat - degPadLat ||
      lat > edge.maxLat + degPadLat ||
      lon < edge.minLon - degPadLon ||
      lon > edge.maxLon + degPadLon
    ) {
      continue;
    }

    let bestDist = maxMeters + 1;
    let bestSeg = 0;
    let bestT = 0;
    let bestLat = lat;
    let bestLon = lon;

    const pts = edge.points;
    for (let i = 1; i < pts.length; i += 1) {
      const aLat = pts[i - 1][0];
      const aLon = pts[i - 1][1];
      const bLat = pts[i][0];
      const bLon = pts[i][1];

      const ax = aLon * cosLat;
      const ay = aLat;
      const bx = bLon * cosLat;
      const by = bLat;
      const px = lon * cosLat;
      const py = lat;

      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      let t = lenSq > 0 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;

      const qLat = aLat + (bLat - aLat) * t;
      const qLon = aLon + (bLon - aLon) * t;
      const d = approxMeters(lat, lon, qLat, qLon);
      if (d < bestDist) {
        bestDist = d;
        bestSeg = i - 1;
        bestT = t;
        bestLat = qLat;
        bestLon = qLon;
      }
    }

    if (bestDist <= maxMeters) {
      const segLen = edge.cumMeters[bestSeg + 1] - edge.cumMeters[bestSeg];
      hits.push({
        edgeId: edge.id,
        segIdx: bestSeg,
        t: bestT,
        lat: Number(bestLat.toFixed(5)),
        lon: Number(bestLon.toFixed(5)),
        distMeters: bestDist,
        distAlongEdge: edge.cumMeters[bestSeg] + segLen * bestT,
      });
    }
  }

  hits.sort((a, b) => a.distMeters - b.distMeters);
  return hits.slice(0, maxResults);
}

/**
 * Wycina fragment geometrii pojedynczej krawędzi pomiędzy dwoma rzutami lub od rzutu do jednego z końców.
 */
function sliceEdgePoints(edge: IndexedEdge, fromDist: number, toDist: number): RailShapeLatLng[] {
  const pts = edge.points;
  const cum = edge.cumMeters;
  const forward = fromDist <= toDist;
  const lo = Math.max(0, Math.min(fromDist, toDist));
  const hi = Math.min(edge.lengthMeters, Math.max(fromDist, toDist));

  const interpolateAt = (target: number): RailShapeLatLng => {
    if (target <= 0) return pts[0];
    if (target >= edge.lengthMeters) return pts[pts.length - 1];
    for (let i = 1; i < cum.length; i += 1) {
      if (cum[i] >= target) {
        const span = Math.max(1e-6, cum[i] - cum[i - 1]);
        const t = Math.max(0, Math.min(1, (target - cum[i - 1]) / span));
        return [
          Number((pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t).toFixed(5)),
          Number((pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t).toFixed(5)),
        ];
      }
    }
    return pts[pts.length - 1];
  };

  const out: RailShapeLatLng[] = [interpolateAt(lo)];
  for (let i = 1; i < pts.length - 1; i += 1) {
    if (cum[i] > lo + 1 && cum[i] < hi - 1) {
      out.push(pts[i]);
    }
  }
  out.push(interpolateAt(hi));

  if (!forward) out.reverse();
  return out;
}

/**
 * Najkrótsza fizyczna trasa po torach OSM pomiędzy dwoma kolejnymi stacjami (a -> b).
 * Uwzględnia brak zawrotek na rozjazdach (kąt skrętu <= 100°) oraz obsługuje warianty
 * (np. Linia 273 przez Pomorzany, jeśli przekazany hint GTFS wyraźnie przez nią prowadzi).
 */
function routeSingleRailLeg(
  a: RailShapeLatLng,
  b: RailShapeLatLng,
  preferViaPomorzany: boolean,
): RailShapeLatLng[] | null {
  const straightMeters = approxMeters(a[0], a[1], b[0], b[1]);
  if (straightMeters < 30) return [a, b];

  const snapsA = snapPointToEdges(a[0], a[1], 1_400, 3);
  const snapsB = snapPointToEdges(b[0], b[1], 1_400, 3);
  if (snapsA.length === 0 || snapsB.length === 0) return null;

  const { edges, adj } = getGraph();
  const maxCost = Math.max(6_000, straightMeters * 2.5);

  // Szybka ścieżka: obie stacje leżą na tej samej krawędzi topologicznej (najczęstszy przypadek!)
  for (const sa of snapsA) {
    for (const sb of snapsB) {
      if (sa.edgeId === sb.edgeId) {
        const segMeters = Math.abs(sb.distAlongEdge - sa.distAlongEdge);
        if (segMeters <= maxCost) {
          return sliceEdgePoints(edges[sa.edgeId], sa.distAlongEdge, sb.distAlongEdge);
        }
      }
    }
  }

  // Mapa szybkiego sprawdzania, czy dana krawędź należy do końcowych snapów
  const endByEdge = new Map<number, SnapProjection>();
  for (const sb of snapsB) {
    const prev = endByEdge.get(sb.edgeId);
    if (!prev || sb.distMeters < prev.distMeters) endByEdge.set(sb.edgeId, sb);
  }

  // Pomocnicza kara dla wariantu przez Port Centralny (linia 351),
  // jeśli kształt GTFS wskazuje, że ten konkretny pociąg jedzie linią 273 przez Pomorzany
  const edgeWeight = (edge: IndexedEdge): number => {
    if (!preferViaPomorzany) return edge.lengthMeters;
    const mid = edge.points[Math.floor(edge.points.length / 2)];
    if (mid[0] >= 53.378 && mid[0] <= 53.422 && mid[1] >= 14.555 && mid[1] <= 14.59) {
      return edge.lengthMeters * 2.2;
    }
    return edge.lengthMeters;
  };

  // Graf ma tylko ~85 krawędzi (~170 stanów skierowanych), więc prosta Dijkstra zajmuje < 0.05 ms!
  type SearchState = {
    cost: number;
    nodeId: number;
    inBearing: number;
    edgePath: { edgeId: number; forward: boolean }[];
    startSnap: SnapProjection;
    startForward: boolean;
  };

  // Stan kluczowany przez (edgeId * 2 + forward)
  const bestDist = new Float64Array(edges.length * 2);
  bestDist.fill(Number.POSITIVE_INFINITY);
  const queue: SearchState[] = [];

  for (const sa of snapsA) {
    const e = edges[sa.edgeId];
    // Kierunek 1: w stronę v (forward = true)
    const costToV = e.lengthMeters - sa.distAlongEdge + sa.distMeters * 0.25;
    if (costToV < maxCost) {
      const stKey = sa.edgeId * 2 + 1;
      if (costToV < bestDist[stKey]) {
        bestDist[stKey] = costToV;
        queue.push({
          cost: costToV,
          nodeId: e.v,
          inBearing: e.endBearing,
          edgePath: [],
          startSnap: sa,
          startForward: true,
        });
      }
    }
    // Kierunek 2: w stronę u (forward = false)
    const costToU = sa.distAlongEdge + sa.distMeters * 0.25;
    if (costToU < maxCost) {
      const stKey = sa.edgeId * 2;
      if (costToU < bestDist[stKey]) {
        bestDist[stKey] = costToU;
        queue.push({
          cost: costToU,
          nodeId: e.u,
          inBearing: reverseBearing(e.startBearing),
          edgePath: [],
          startSnap: sa,
          startForward: false,
        });
      }
    }
  }

  let bestSolution: {
    totalCost: number;
    startSnap: SnapProjection;
    startForward: boolean;
    midEdges: { edgeId: number; forward: boolean }[];
    endSnap: SnapProjection;
    endForward: boolean;
  } | null = null;

  while (queue.length > 0) {
    // Wyjmij stan o najniższym koszcie (dla < 170 stanów liniowy scan jest szybszy niż alokacja obiektów kopca)
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i += 1) {
      if (queue[i].cost < queue[bestIdx].cost) bestIdx = i;
    }
    const cur = queue[bestIdx];
    queue[bestIdx] = queue[queue.length - 1];
    queue.pop();

    if (bestSolution && cur.cost >= bestSolution.totalCost) continue;
    if (cur.cost >= maxCost) continue;

    for (const nextEdgeId of adj[cur.nodeId]) {
      const ne = edges[nextEdgeId];
      const forward = ne.u === cur.nodeId;
      const outBearing = forward ? ne.startBearing : reverseBearing(ne.endBearing);
      const turn = angleDiffDeg(cur.inBearing, outBearing);
      // Blokada nierealnych ostrych zawrotek na rozjazdach (w trakcie jednego przelotu międzystacyjnego)
      if (turn > 105) continue;
      const turnPenalty = turn > 55 ? 80 : 0;

      // Czy krawędź docelowa zawiera stację B?
      const endSnap = endByEdge.get(nextEdgeId);
      if (endSnap) {
        const partDist = forward ? endSnap.distAlongEdge : ne.lengthMeters - endSnap.distAlongEdge;
        const totalCost = cur.cost + partDist + turnPenalty + endSnap.distMeters * 0.25;
        if (totalCost < maxCost && (!bestSolution || totalCost < bestSolution.totalCost)) {
          bestSolution = {
            totalCost,
            startSnap: cur.startSnap,
            startForward: cur.startForward,
            midEdges: cur.edgePath,
            endSnap,
            endForward: forward,
          };
        }
      }

      const nextNode = forward ? ne.v : ne.u;
      const nextCost = cur.cost + edgeWeight(ne) + turnPenalty;
      if (nextCost >= maxCost || (bestSolution && nextCost >= bestSolution.totalCost)) continue;

      const stKey = nextEdgeId * 2 + (forward ? 1 : 0);
      if (nextCost < bestDist[stKey]) {
        bestDist[stKey] = nextCost;
        queue.push({
          cost: nextCost,
          nodeId: nextNode,
          inBearing: forward ? ne.endBearing : reverseBearing(ne.startBearing),
          edgePath: [...cur.edgePath, { edgeId: nextEdgeId, forward }],
          startSnap: cur.startSnap,
          startForward: cur.startForward,
        });
      }
    }
  }

  if (!bestSolution) return null;

  // Złóż pełną polilinię z krawędzi startowej, pośrednich i końcowej
  const out: RailShapeLatLng[] = [];
  const appendPoints = (pts: RailShapeLatLng[]) => {
    for (const p of pts) {
      const last = out[out.length - 1];
      if (!last || Math.abs(last[0] - p[0]) > 1e-6 || Math.abs(last[1] - p[1]) > 1e-6) {
        out.push(p);
      }
    }
  };

  const startEdge = edges[bestSolution.startSnap.edgeId];
  appendPoints(
    sliceEdgePoints(
      startEdge,
      bestSolution.startSnap.distAlongEdge,
      bestSolution.startForward ? startEdge.lengthMeters : 0,
    ),
  );

  for (const step of bestSolution.midEdges) {
    const me = edges[step.edgeId];
    appendPoints(step.forward ? me.points : [...me.points].reverse());
  }

  const endEdge = edges[bestSolution.endSnap.edgeId];
  appendPoints(
    sliceEdgePoints(
      endEdge,
      bestSolution.endForward ? 0 : endEdge.lengthMeters,
      bestSolution.endSnap.distAlongEdge,
    ),
  );

  return out.length >= 2 ? out : null;
}

function shapePassesNearPomorzany(shape: RailShapeLatLng[] | null | undefined): boolean {
  if (!shape || shape.length < 3) return false;
  // Linia 273 przez Pomorzany (Ustowska / Elektrociepłownia Pomorzany: lat 53.380..53.405, lon 14.520..14.545)
  return shape.some(([lat, lon]) => lat >= 53.38 && lat <= 53.405 && lon >= 14.52 && lon <= 14.545);
}

/**
 * Wyznacza dokładną, gładką ścieżkę pociągu wzdłuż rzeczywistych torów OpenStreetMap
 * dla zadanej sekwencji stacji `[lat, lon][]`. Zwraca `null`, jeśli większość odcinków
 * leży poza zasięgiem regionalnej sieci kolejowej OSM (wtedy caller używa bezpiecznego fallbacku).
 */
export function routeAlongOsmRailNetwork(
  stops: RailShapeLatLng[],
  gtfsShapeHint?: RailShapeLatLng[] | null,
): RailShapeLatLng[] | null {
  if (stops.length < 2) return null;

  const preferPomorzany = shapePassesNearPomorzany(gtfsShapeHint);
  const cacheKey = `${preferPomorzany ? "P:" : "N:"}${stops
    .map(([lat, lon]) => `${lat.toFixed(4)},${lon.toFixed(4)}`)
    .join(";")}`;
  const cached = routeCache.get(cacheKey);
  if (cached) return cached;

  const full: RailShapeLatLng[] = [];
  let routedLegs = 0;
  let totalLegs = 0;

  for (let i = 1; i < stops.length; i += 1) {
    const a = stops[i - 1];
    const b = stops[i];
    if (approxMeters(a[0], a[1], b[0], b[1]) < 20) continue;
    totalLegs += 1;

    const legPts = routeSingleRailLeg(a, b, preferPomorzany);
    if (legPts && legPts.length >= 2) {
      routedLegs += 1;
      for (const pt of legPts) {
        const last = full[full.length - 1];
        if (!last || Math.abs(last[0] - pt[0]) > 1e-6 || Math.abs(last[1] - pt[1]) > 1e-6) {
          full.push(pt);
        }
      }
    } else {
      // Fallback dla pojedynczego odcinka spoza grafu
      for (const pt of [a, b]) {
        const last = full[full.length - 1];
        if (!last || Math.abs(last[0] - pt[0]) > 1e-6 || Math.abs(last[1] - pt[1]) > 1e-6) {
          full.push(pt);
        }
      }
    }
  }

  if (totalLegs === 0 || routedLegs === 0 || full.length < 2) {
    return null;
  }

  // Jeśli mniej niż połowa odcinków trafiła w naszą sieć OSM, oddaj kontrolę do fallbacku GTFS
  if (routedLegs * 2 < totalLegs) {
    return null;
  }

  if (routeCache.size >= ROUTE_CACHE_MAX) {
    const oldest = routeCache.keys().next().value;
    if (oldest) routeCache.delete(oldest);
  }
  routeCache.set(cacheKey, full);
  return full;
}
