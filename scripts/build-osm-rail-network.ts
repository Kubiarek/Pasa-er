/**
 * Buduje czystą, zdeduplikowaną sieć rzeczywistych torów kolejowych z OpenStreetMap (Overpass API)
 * wyłącznie dla aktywnych pasażerskich korytarzy kolejowych z naszego feedu GTFS (woj. zachodniopomorskie + PL↔DE).
 *
 * Uruchomienie:
 *   npx tsx --env-file=.env scripts/build-osm-rail-network.ts
 *
 * Wynik:
 *   src/lib/rail/osm-rail-network.json
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { db } from "../src/lib/db";
import { getRailFeedIdCached } from "../src/lib/rail/shapes";

type LatLon = [number, number];

type OverpassElement =
  | { type: "node"; id: number; lat: number; lon: number }
  | { type: "way"; id: number; nodes: number[]; tags?: Record<string, string> };

type OverpassResponse = {
  elements?: OverpassElement[];
};

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

// Bbox obejmujący całe woj. zachodniopomorskie + korytarze przygraniczne Pasewalk / Angermünde + granice sąsiednich województw
const BBOX = { south: 52.72, west: 13.92, north: 54.32, east: 16.45 };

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

function angleDiffDeg(a: number, b: number): number {
  let diff = Math.abs(a - b) * (180 / Math.PI);
  if (diff > 180) diff = 360 - diff;
  return diff;
}

function simplifyRDP(points: LatLon[], toleranceDeg = 0.00009): LatLon[] {
  if (points.length <= 2) {
    return points.map(([lat, lon]) => [Number(lat.toFixed(5)), Number(lon.toFixed(5))]);
  }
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

  const out: LatLon[] = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i]) {
      out.push([Number(points[i][0].toFixed(5)), Number(points[i][1].toFixed(5))]);
    }
  }
  return out;
}

async function fetchOsmRailways(): Promise<OverpassResponse> {
  const cachePath = process.env.OSM_CACHE_PATH;
  if (cachePath && existsSync(cachePath)) {
    console.log(`Wczytuję cache OSM z ${cachePath}...`);
    return JSON.parse(readFileSync(cachePath, "utf8")) as OverpassResponse;
  }

  // Pobieramy wszystkie czynne tory kolejowe (bez bocznic towarowych/yardów i bez linii przemysłowych/wojskowych/turystycznych).
  // Dodatkowo w rejonie dworca Koszalin dociągamy wszystkie tory stacyjne, żeby nie było rozłączonych peronów.
  const query = `[out:json][timeout:90];
(
  way["railway"="rail"]["service"!~"^(yard|siding)$"]["usage"!~"^(industrial|military|tourism)$"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["railway"="rail"](54.17,16.14,54.21,16.20);
);
(._;>;);
out body;`;

  let lastErr: unknown = null;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      console.log(`Pobieram tory OSM z ${url}...`);
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          Accept: "*/*",
          "User-Agent": "Pasazer-Szczecin/1.0 (https://pasazer-szczecin.vercel.app; rail track builder)",
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) {
        console.warn(`  HTTP ${res.status} z ${url}`);
        continue;
      }
      const data = (await res.json()) as OverpassResponse;
      if (Array.isArray(data.elements) && data.elements.length > 0) {
        console.log(`  OK! Pobrano ${data.elements.length} elementów OSM.`);
        if (cachePath) {
          writeFileSync(cachePath, JSON.stringify(data), "utf8");
          console.log(`  Zapisano cache OSM do ${cachePath}.`);
        }
        return data;
      }
    } catch (err) {
      lastErr = err;
      console.warn(`  Błąd dla ${url}:`, (err as Error).message);
    }
  }
  throw new Error(`Nie udało się pobrać danych OSM z Overpass: ${String(lastErr)}`);
}

type RawEdge = {
  id: number;
  u: number; // compact node index
  v: number;
  meters: number;
  weightFactor: number; // 1.0 main/branch, 1.2 crossover/spur
  bearingUV: number;
  bearingVU: number;
  isDe: boolean;
};

class MinHeap<T> {
  private data: { priority: number; value: T }[] = [];
  get size() {
    return this.data.length;
  }
  push(priority: number, value: T) {
    this.data.push({ priority, value });
    let i = this.data.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.data[p].priority <= this.data[i].priority) break;
      const tmp = this.data[p];
      this.data[p] = this.data[i];
      this.data[i] = tmp;
      i = p;
    }
  }
  pop(): { priority: number; value: T } | undefined {
    if (this.data.length === 0) return undefined;
    const top = this.data[0];
    const last = this.data.pop()!;
    if (this.data.length > 0) {
      this.data[0] = last;
      let i = 0;
      const n = this.data.length;
      while (true) {
        const l = i * 2 + 1;
        const r = i * 2 + 2;
        let s = i;
        if (l < n && this.data[l].priority < this.data[s].priority) s = l;
        if (r < n && this.data[r].priority < this.data[s].priority) s = r;
        if (s === i) break;
        const tmp = this.data[i];
        this.data[i] = this.data[s];
        this.data[s] = tmp;
        i = s;
      }
    }
    return top;
  }
}

async function main() {
  const feedId = await getRailFeedIdCached();
  if (!feedId) throw new Error("Brak feedu kolejowego w bazie danych.");

  // 1. Pobierz unikalne pary sąsiednich stacji kolejowych z bazy (bez ZKA/BUS)
  const trips = await db.trip.findMany({
    where: { feedId },
    select: {
      route: { select: { shortName: true } },
      stopTimes: {
        orderBy: { sequence: "asc" },
        select: {
          stop: { select: { name: true, latitude: true, longitude: true } },
        },
      },
    },
  });

  type StationPair = {
    aName: string;
    bName: string;
    a: LatLon;
    b: LatLon;
    count: number;
    straightMeters: number;
  };
  const pairMap = new Map<string, StationPair>();
  const stationCoords = new Map<string, LatLon>();

  for (const t of trips) {
    const upper = t.route.shortName.trim().toUpperCase();
    if (upper.startsWith("ZKA") || upper.startsWith("BUS")) continue;
    for (let i = 0; i < t.stopTimes.length; i += 1) {
      const s = t.stopTimes[i].stop;
      if (!stationCoords.has(s.name)) {
        stationCoords.set(s.name, [Number(s.latitude), Number(s.longitude)]);
      }
      if (i > 0) {
        const prev = t.stopTimes[i - 1].stop;
        if (prev.name === s.name) continue;
        const k = prev.name < s.name ? `${prev.name}||${s.name}` : `${s.name}||${prev.name}`;
        const existing = pairMap.get(k);
        if (existing) {
          existing.count += 1;
        } else {
          const a: LatLon = [Number(prev.latitude), Number(prev.longitude)];
          const b: LatLon = [Number(s.latitude), Number(s.longitude)];
          pairMap.set(k, {
            aName: prev.name,
            bName: s.name,
            a,
            b,
            count: 1,
            straightMeters: approxMeters(a[0], a[1], b[0], b[1]),
          });
        }
      }
    }
  }
  console.log(`Unikalne stacje kolejowe: ${stationCoords.size}, pary sąsiednich stacji: ${pairMap.size}`);

  // 2. Pobierz tory z OSM Overpass
  const osm = await fetchOsmRailways();
  const osmNodeCoords = new Map<number, LatLon>();
  const osmWays: { id: number; nodes: number[]; tags: Record<string, string> }[] = [];

  for (const el of osm.elements ?? []) {
    if (el.type === "node") {
      osmNodeCoords.set(el.id, [el.lat, el.lon]);
    } else if (el.type === "way" && el.nodes.length >= 2) {
      const tags = el.tags ?? {};
      // Dodatkowe odfiltrowanie torów wyłączonych z ruchu / towarowych
      if (tags.passenger === "no") continue;
      if (tags.railway !== "rail") continue;
      if (tags.service === "yard") continue;
      osmWays.push({ id: el.id, nodes: el.nodes, tags });
    }
  }
  console.log(`OSM: ${osmNodeCoords.size} węzłów, ${osmWays.length} odcinków railway=rail.`);

  // 3. Zbuduj graf torów OSM
  const osmIdToIdx = new Map<number, number>();
  const nodeCoords: LatLon[] = [];
  const getOrAddNode = (osmId: number): number | null => {
    const existing = osmIdToIdx.get(osmId);
    if (existing !== undefined) return existing;
    const coord = osmNodeCoords.get(osmId);
    if (!coord) return null;
    const idx = nodeCoords.length;
    osmIdToIdx.set(osmId, idx);
    nodeCoords.push(coord);
    return idx;
  };

  const edges: RawEdge[] = [];
  const adj: number[][] = [];
  const nodePreferredMain: boolean[] = [];

  for (const w of osmWays) {
    const usage = w.tags.usage ?? "";
    const service = w.tags.service ?? "";
    const isMainOrBranch = !service && (usage === "main" || usage === "branch");
    const weightFactor =
      service === "siding"
        ? 4.5
        : service === "crossover"
          ? 1.4
          : service === "spur"
            ? 1.25
            : isMainOrBranch
              ? 1.0
              : 1.08;

    for (let i = 1; i < w.nodes.length; i += 1) {
      const u = getOrAddNode(w.nodes[i - 1]);
      const v = getOrAddNode(w.nodes[i]);
      if (u === null || v === null || u === v) continue;
      while (adj.length < nodeCoords.length) {
        adj.push([]);
        nodePreferredMain.push(false);
      }
      if (isMainOrBranch) {
        nodePreferredMain[u] = true;
        nodePreferredMain[v] = true;
      }
      const [lat1, lon1] = nodeCoords[u];
      const [lat2, lon2] = nodeCoords[v];
      const rawMeters = approxMeters(lat1, lon1, lat2, lon2);
      const meters = Math.max(0.5, rawMeters);
      const midLat = (lat1 + lat2) / 2;
      const midLon = (lon1 + lon2) / 2;
      const isDe = midLon < 14.375 && midLat < 53.65;
      const id = edges.length;
      edges.push({
        id,
        u,
        v,
        meters,
        weightFactor,
        bearingUV: bearingRad(lat1, lon1, lat2, lon2),
        bearingVU: bearingRad(lat2, lon2, lat1, lon1),
        isDe,
      });
      adj[u].push(id);
      adj[v].push(id);
    }
  }
  console.log(`Graf OSM: ${nodeCoords.length} wierzchołków, ${edges.length} krawędzi.`);

  // Indeks przestrzenny węzłów OSM (siatka 0.02° ≈ 2 km) do szybkiego snapowania stacji
  const CELL = 0.02;
  const grid = new Map<string, number[]>();
  const cellKey = (lat: number, lon: number) => `${Math.floor(lat / CELL)},${Math.floor(lon / CELL)}`;
  for (let i = 0; i < nodeCoords.length; i += 1) {
    const k = cellKey(nodeCoords[i][0], nodeCoords[i][1]);
    let list = grid.get(k);
    if (!list) {
      list = [];
      grid.set(k, list);
    }
    list.push(i);
  }

  // Znajdź najbliższe węzły toru do danej stacji (po 1 najlepszym węźle z każdego osobnego odcinka/toru,
  // dzięki czemu na wielotorowych dworcach jak Koszalin czy Szczecin Gł. trafiamy na wszystkie linie!)
  const nodeWayId = new Int32Array(nodeCoords.length);
  for (let wIdx = 0; wIdx < osmWays.length; wIdx += 1) {
    for (const osmNodeId of osmWays[wIdx].nodes) {
      const idx = osmIdToIdx.get(osmNodeId);
      if (idx !== undefined) nodeWayId[idx] = wIdx + 1;
    }
  }

  function findNearestNodes(lat: number, lon: number, maxMeters = 1400, limit = 16): number[] {
    const cLat = Math.floor(lat / CELL);
    const cLon = Math.floor(lon / CELL);
    const cands: { idx: number; score: number; dist: number; wayKey: number }[] = [];
    for (let dLat = -1; dLat <= 1; dLat += 1) {
      for (let dLon = -1; dLon <= 1; dLon += 1) {
        const list = grid.get(`${cLat + dLat},${cLon + dLon}`);
        if (!list) continue;
        for (const idx of list) {
          const d = approxMeters(lat, lon, nodeCoords[idx][0], nodeCoords[idx][1]);
          if (d <= maxMeters) {
            const bonus = nodePreferredMain[idx] ? 0 : 40;
            cands.push({ idx, dist: d, score: d + bonus, wayKey: nodeWayId[idx] });
          }
        }
      }
    }
    cands.sort((a, b) => a.score - b.score);
    const picked: number[] = [];
    const seenWay = new Set<number>();
    for (const c of cands) {
      if (seenWay.has(c.wayKey)) continue;
      seenWay.add(c.wayKey);
      picked.push(c.idx);
      if (picked.length >= limit) break;
    }
    return picked;
  }

  // 4. Wyznacz ścieżki dla wszystkich par stacji (sortowane od najkrótszych i najczęstszych,
  //    aby krótsze odcinki lokalne ustaliły kanoniczny pojedynczy tor na liniach dwutorowych!)
  const pairs = [...pairMap.values()].sort((a, b) => {
    // Najpierw krótsze odcinki lokalne (< 20 km) o największym ruchu, potem ekspresowe
    const aShort = a.straightMeters < 20_000 ? 0 : 1;
    const bShort = b.straightMeters < 20_000 ? 0 : 1;
    if (aShort !== bShort) return aShort - bShort;
    return b.count - a.count;
  });

  const usedEdgeIds = new Set<number>();
  const usedEdgeDe = new Map<number, boolean>();
  const snappedStationNode = new Map<string, number>();

  // Dijkstra z uwzględnieniem kąta skrętu (pociąg nie robi zawrotki 180° w środku szlaku!)
  // oraz z bonusem 0.80x dla już wybranych krawędzi (konsolidacja linii dwutorowych w 1 czysty tor!).
  function routeOnOsmGraph(startNodes: number[], endNodesSet: Set<number>, maxCostMeters: number): number[] | null {
    // Stan: (nodeIdx, incomingDirBucket) — wystarczy przechowywać najlepszy koszt dla każdego skierowanego pół-krawędziowego wejścia!
    // Ponieważ każda krawędź jest mała i stopień wierzchołka <= 4, kluczujemy stan przez directedEdgeKey = edgeId * 2 + dir (0: u->v, 1: v->u), plus -1 dla startu.
    const numStates = edges.length * 2;
    const dist = new Float64Array(numStates);
    dist.fill(Number.POSITIVE_INFINITY);
    const parentState = new Int32Array(numStates);
    parentState.fill(-1);
    const stateEdge = new Int32Array(numStates);

    const heap = new MinHeap<number>();

    // Inicjalizuj od wszystkich krawędzi wychodzących ze startNodes
    for (const sNode of startNodes) {
      if (endNodesSet.has(sNode)) return [];
      for (const eId of adj[sNode]) {
        const e = edges[eId];
        const dir = e.u === sNode ? 0 : 1;
        const nextNode = dir === 0 ? e.v : e.u;
        const state = eId * 2 + dir;
        const reuseFactor = usedEdgeIds.has(eId) ? 0.78 : 1.0;
        const cost = e.meters * e.weightFactor * reuseFactor;
        if (cost < dist[state]) {
          dist[state] = cost;
          parentState[state] = -1;
          stateEdge[state] = eId;
          heap.push(cost, state);
          if (endNodesSet.has(nextNode)) {
            // Zostaw w kopcu, żeby znaleźć absolutnie najkrótszą
          }
        }
      }
    }

    let bestGoalState = -1;
    let bestGoalCost = maxCostMeters;

    while (heap.size > 0) {
      const top = heap.pop()!;
      const curState = top.value;
      const curCost = top.priority;
      if (curCost > dist[curState]) continue;
      if (curCost >= bestGoalCost) break;

      const curEdgeId = curState >> 1;
      const curDir = curState & 1;
      const curEdge = edges[curEdgeId];
      const curNode = curDir === 0 ? curEdge.v : curEdge.u;
      const inBearing = curDir === 0 ? curEdge.bearingUV : curEdge.bearingVU;

      if (endNodesSet.has(curNode)) {
        bestGoalState = curState;
        bestGoalCost = curCost;
        break;
      }

      for (const nextEdgeId of adj[curNode]) {
        if (nextEdgeId === curEdgeId) continue; // nie cofaj się po tej samej krawędzi
        const ne = edges[nextEdgeId];
        const nextDir = ne.u === curNode ? 0 : 1;
        const outBearing = nextDir === 0 ? ne.bearingUV : ne.bearingVU;
        const turn = angleDiffDeg(inBearing, outBearing);
        // Ostre zawrotki > 85° są fizycznie niemożliwe na torach kolejowych w biegu (bez zmiany czoła)
        if (turn > 85) continue;
        const turnPenalty = turn > 45 ? 120 : 0;
        const reuseFactor = usedEdgeIds.has(nextEdgeId) ? 0.78 : 1.0;
        const nextCost = curCost + ne.meters * ne.weightFactor * reuseFactor + turnPenalty;
        if (nextCost >= bestGoalCost) continue;

        const nextState = nextEdgeId * 2 + nextDir;
        if (nextCost < dist[nextState]) {
          dist[nextState] = nextCost;
          parentState[nextState] = curState;
          stateEdge[nextState] = nextEdgeId;
          heap.push(nextCost, nextState);
        }
      }
    }

    if (bestGoalState < 0) return null;
    const pathEdges: number[] = [];
    let st = bestGoalState;
    while (st >= 0) {
      pathEdges.push(stateEdge[st]);
      st = parentState[st];
    }
    pathEdges.reverse();
    return pathEdges;
  }

  let routedCount = 0;
  const failedPairs: string[] = [];

  for (const pair of pairs) {
    // Preferuj już raz przypięty kanoniczny węzeł danej stacji, a w razie braku połączenia rozszerz o pobliskie węzły (najpierw w promieniu 350 m!)
    const cachedA = snappedStationNode.get(pair.aName);
    const cachedB = snappedStationNode.get(pair.bName);
    const tightA = findNearestNodes(pair.a[0], pair.a[1], 350, 12);
    const tightB = findNearestNodes(pair.b[0], pair.b[1], 350, 12);
    const nearA = tightA.length > 0 ? tightA : findNearestNodes(pair.a[0], pair.a[1], 1400, 24);
    const nearB = tightB.length > 0 ? tightB : findNearestNodes(pair.b[0], pair.b[1], 1400, 24);
    const candsA = cachedA !== undefined ? [cachedA, ...nearA.filter((n) => n !== cachedA)] : nearA;
    const candsB = cachedB !== undefined ? [cachedB, ...nearB.filter((n) => n !== cachedB)] : nearB;

    if (candsA.length === 0 || candsB.length === 0) {
      failedPairs.push(`${pair.aName} <-> ${pair.bName} (brak węzłów OSM)`);
      continue;
    }

    const maxAllowed = Math.max(10_000, pair.straightMeters * 2.4);
    // Najpierw spróbuj między kanonicznymi węzłami stacji (dla idealnej spójności węzłów!)
    let path: number[] | null = null;
    if (cachedA !== undefined && cachedB !== undefined) {
      path = routeOnOsmGraph([cachedA], new Set([cachedB]), maxAllowed);
    }
    if (!path) {
      path = routeOnOsmGraph(candsA.slice(0, 6), new Set(candsB.slice(0, 6)), maxAllowed);
    }
    if (!path) {
      const wideA = findNearestNodes(pair.a[0], pair.a[1], 1400, 24);
      const wideB = findNearestNodes(pair.b[0], pair.b[1], 1400, 24);
      path = routeOnOsmGraph(
        cachedA !== undefined ? [cachedA, ...wideA] : wideA,
        new Set(cachedB !== undefined ? [cachedB, ...wideB] : wideB),
        maxAllowed * 1.4,
      );
    }

    if (!path) {
      failedPairs.push(`${pair.aName} <-> ${pair.bName} (${Math.round(pair.straightMeters / 1000)} km)`);
      continue;
    }

    routedCount += 1;
    if (path.length > 0) {
      const firstE = edges[path[0]];
      const lastE = edges[path[path.length - 1]];
      if (cachedA === undefined) {
        snappedStationNode.set(pair.aName, candsA.includes(firstE.u) ? firstE.u : firstE.v);
      }
      if (cachedB === undefined) {
        snappedStationNode.set(pair.bName, candsB.includes(lastE.v) ? lastE.v : lastE.u);
      }
    }

    const pairIsDe = (pair.a[1] < 14.375 && pair.a[0] < 53.65) || (pair.b[1] < 14.375 && pair.b[0] < 53.65);
    for (const eId of path) {
      usedEdgeIds.add(eId);
      if (edges[eId].isDe || (pairIsDe && (nodeCoords[edges[eId].u][1] < 14.48 || nodeCoords[edges[eId].v][1] < 14.48))) {
        usedEdgeDe.set(eId, true);
      }
    }
  }

  // Dodatkowe realne warianty pasażerskie z węzła szczecińskiego (Linia 273 Szczecin Główny → Pomorzany → Wstowo → Dziewoklicz → Most Gryfitów → Zdroje)
  const extraViaCorridors: { name: string; waypoints: LatLon[] }[] = [
    {
      name: "Linia 273 Szczecin Główny – Pomorzany – Most Gryfitów – Zdroje",
      waypoints: [
        [53.41848, 14.54975], // Szczecin Główny
        [53.38467, 14.53116], // Pomorzany / Wstowo (Linia 273)
        [53.37883, 14.63695], // Szczecin Zdroje (ciągły przejazd przez most nad Odrą Zachodnią i Most Gryfitów!)
      ],
    },
  ];
  for (const extra of extraViaCorridors) {
    let ok = true;
    const collected: number[] = [];
    let prevEndNode: number | null = null;
    for (let i = 1; i < extra.waypoints.length; i += 1) {
      const a = extra.waypoints[i - 1];
      const b = extra.waypoints[i];
      const maxDist = Math.max(8_000, approxMeters(a[0], a[1], b[0], b[1]) * 2.5);
      const nearA = findNearestNodes(a[0], a[1], 800, 16);
      const cb = findNearestNodes(b[0], b[1], 800, 16);
      let p: number[] | null = prevEndNode !== null ? routeOnOsmGraph([prevEndNode], new Set(cb), maxDist) : null;
      if (!p) {
        p = routeOnOsmGraph(nearA, new Set(cb), maxDist);
      }
      if (!p || p.length === 0) {
        ok = false;
        break;
      }
      collected.push(...p);
      const lastE: RawEdge = edges[p[p.length - 1]];
      if (p.length === 1) {
        prevEndNode = (prevEndNode !== null ? [prevEndNode] : nearA).includes(lastE.u) ? lastE.v : lastE.u;
      } else {
        const prevE: RawEdge = edges[p[p.length - 2]];
        prevEndNode = lastE.u === prevE.u || lastE.u === prevE.v ? lastE.v : lastE.u;
      }
    }
    if (ok && collected.length > 0) {
      for (const eId of collected) usedEdgeIds.add(eId);
      console.log(`Dodano wariant: ${extra.name} (${collected.length} krawędzi OSM).`);
    }
  }

  // 4b. Automatyczne łatanie mikro-przerw w węzłach/stacjach:
  //     Jeśli dwa końcowe węzły (deg === 1) naszej sieci leżą w odległości < 2.2 km od siebie i łączą się w pełnym grafie OSM,
  //     dospawaj łączący je odcinek torów (eliminuje przerwy na dwutorowych stacjach typu Löcknitz / Dziewoklicz!).
  {
    const degMap = new Map<number, number>();
    for (const eId of usedEdgeIds) {
      const e = edges[eId];
      degMap.set(e.u, (degMap.get(e.u) ?? 0) + 1);
      degMap.set(e.v, (degMap.get(e.v) ?? 0) + 1);
    }
    const deadEnds = [...degMap.entries()].filter(([, d]) => d === 1).map(([n]) => n);
    let healed = 0;
    for (let i = 0; i < deadEnds.length; i += 1) {
      for (let j = i + 1; j < deadEnds.length; j += 1) {
        const a = deadEnds[i];
        const b = deadEnds[j];
        const d = approxMeters(nodeCoords[a][0], nodeCoords[a][1], nodeCoords[b][0], nodeCoords[b][1]);
        if (d > 2_200) continue;
        const bridge = routeOnOsmGraph([a], new Set([b]), Math.max(3_500, d * 2.2));
        if (bridge && bridge.length > 0) {
          const isDeBridge =
            (nodeCoords[a][1] < 14.48 && nodeCoords[a][0] < 53.65) ||
            (nodeCoords[b][1] < 14.48 && nodeCoords[b][0] < 53.65);
          for (const eId of bridge) {
            usedEdgeIds.add(eId);
            if (edges[eId].isDe || isDeBridge) usedEdgeDe.set(eId, true);
          }
          healed += 1;
        }
      }
    }
    if (healed > 0) {
      console.log(`Załatano ${healed} mikro-przerw stacyjnych w sieci OSM.`);
    }
  }

  console.log(`Wyznaczono trasy OSM: ${routedCount}/${pairs.length} par stacji.`);
  console.log(`Unikalne wykorzystane krawędzie OSM: ${usedEdgeIds.size}`);
  if (failedPairs.length > 0) {
    console.warn(`Nieudane pary (${failedPairs.length}):`, failedPairs.slice(0, 20));
  }

  // 5. Zbuduj kompaktowy graf topologiczny TYLKO z używanych krawędzi (scalanie łańcuchów stopnia 2!)
  const usedAdj = new Map<number, number[]>();
  for (const eId of usedEdgeIds) {
    const e = edges[eId];
    let lu = usedAdj.get(e.u);
    if (!lu) {
      lu = [];
      usedAdj.set(e.u, lu);
    }
    lu.push(eId);
    let lv = usedAdj.get(e.v);
    if (!lv) {
      lv = [];
      usedAdj.set(e.v, lv);
    }
    lv.push(eId);
  }

  // Wierzchołki topologiczne = skrzyżowania (deg != 2) lub punkty zmiany flagi PL/DE
  const isTopoVertex = (nodeIdx: number): boolean => {
    const inc = usedAdj.get(nodeIdx);
    if (!inc || inc.length !== 2) return true;
    const d0 = Boolean(usedEdgeDe.get(inc[0]));
    const d1 = Boolean(usedEdgeDe.get(inc[1]));
    return d0 !== d1;
  };

  const visitedChainEdges = new Set<number>();
  const topoNodeMap = new Map<number, number>();
  const topoNodes: LatLon[] = [];
  const getTopoNode = (origIdx: number): number => {
    const existing = topoNodeMap.get(origIdx);
    if (existing !== undefined) return existing;
    const idx = topoNodes.length;
    topoNodeMap.set(origIdx, idx);
    const [lat, lon] = nodeCoords[origIdx];
    topoNodes.push([Number(lat.toFixed(5)), Number(lon.toFixed(5))]);
    return idx;
  };

  type CompactEdge = {
    u: number;
    v: number;
    isDe: boolean;
    lengthMeters: number;
    points: LatLon[];
  };
  let compactEdges: CompactEdge[] = [];

  for (const [startNode, inc] of usedAdj.entries()) {
    if (!isTopoVertex(startNode)) continue;
    for (const startEdgeId of inc) {
      if (visitedChainEdges.has(startEdgeId)) continue;
      const chainPoints: LatLon[] = [nodeCoords[startNode]];
      let curNode = startNode;
      let curEdgeId = startEdgeId;
      let chainLen = 0;
      const isDe = Boolean(usedEdgeDe.get(startEdgeId));

      while (true) {
        visitedChainEdges.add(curEdgeId);
        const e = edges[curEdgeId];
        chainLen += e.meters;
        const nextNode = e.u === curNode ? e.v : e.u;
        chainPoints.push(nodeCoords[nextNode]);
        curNode = nextNode;
        if (isTopoVertex(curNode)) break;
        const nextInc = usedAdj.get(curNode)!;
        const nextEdge = nextInc[0] === curEdgeId ? nextInc[1] : nextInc[0];
        if (visitedChainEdges.has(nextEdge)) break;
        curEdgeId = nextEdge;
      }

      // Tolerancja ~8-10 m: idealnie gładkie zakręty i mosty nawet na zoom 16!
      const simplified = simplifyRDP(chainPoints, 0.000085);
      const u = getTopoNode(startNode);
      const v = getTopoNode(curNode);
      compactEdges.push({
        u,
        v,
        isDe,
        lengthMeters: Math.round(chainLen),
        points: simplified,
      });
    }
  }

  // Obsługa ewentualnych czystych pętli bez wierzchołków deg != 2
  for (const eId of usedEdgeIds) {
    if (visitedChainEdges.has(eId)) continue;
    const startEdge = edges[eId];
    const startNode = startEdge.u;
    const chainPoints: LatLon[] = [nodeCoords[startNode]];
    let curNode = startNode;
    let curEdgeId = eId;
    let chainLen = 0;
    const isDe = Boolean(usedEdgeDe.get(eId));
    while (!visitedChainEdges.has(curEdgeId)) {
      visitedChainEdges.add(curEdgeId);
      const e = edges[curEdgeId];
      chainLen += e.meters;
      const nextNode = e.u === curNode ? e.v : e.u;
      chainPoints.push(nodeCoords[nextNode]);
      curNode = nextNode;
      const nextInc = usedAdj.get(curNode)!;
      const nextEdge = nextInc.find((id) => !visitedChainEdges.has(id));
      if (nextEdge === undefined) break;
      curEdgeId = nextEdge;
    }
    const simplified = simplifyRDP(chainPoints, 0.000085);
    const u = getTopoNode(startNode);
    const v = getTopoNode(curNode);
    compactEdges.push({ u, v, isDe, lengthMeters: Math.round(chainLen), points: simplified });
  }

  // 6. Usuń krótkie ślepe odnogi równoległego toru (np. 1.5 km sąsiedni tor na tej samej stacji obok głównej linii)
  const pointToSegmentMeters = (pt: LatLon, a: LatLon, b: LatLon): number => {
    const cosLat = Math.cos(((a[0] + b[0]) / 2) * (Math.PI / 180));
    const ax = a[1] * cosLat;
    const ay = a[0];
    const bx = b[1] * cosLat;
    const by = b[0];
    const px = pt[1] * cosLat;
    const py = pt[0];
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let t = lenSq > 0 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const qx = ax + t * dx;
    const qy = ay + t * dy;
    return Math.hypot((py - qy) * 111_320, (px - qx) * 111_320);
  };
  const minDistToOtherEdges = (pt: LatLon, excludeIdx: number): number => {
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < compactEdges.length; i += 1) {
      if (i === excludeIdx) continue;
      const pts = compactEdges[i].points;
      for (let j = 1; j < pts.length; j += 1) {
        const d = pointToSegmentMeters(pt, pts[j - 1], pts[j]);
        if (d < best) best = d;
      }
    }
    return best;
  };
  const beforePrune = compactEdges.length;
  // Iteracyjnie przytnij krótkie ślepe odnogi równoległego toru (w razie kaskady po usunięciu odnogi)
  let pruned = true;
  while (pruned) {
    pruned = false;
    const deg = new Int32Array(topoNodes.length);
    for (const ce of compactEdges) {
      deg[ce.u] += 1;
      deg[ce.v] += 1;
    }
    const nextEdges: CompactEdge[] = [];
    for (let idx = 0; idx < compactEdges.length; idx += 1) {
      const ce = compactEdges[idx];
      if (ce.lengthMeters <= 2_500) {
        const isDeadEnd = deg[ce.u] === 1 || deg[ce.v] === 1;
        if (isDeadEnd) {
          const deadTip = deg[ce.u] === 1 ? ce.points[0] : ce.points[ce.points.length - 1];
          const midPt = ce.points[Math.floor(ce.points.length / 2)];
          if (minDistToOtherEdges(deadTip, idx) < 120 && minDistToOtherEdges(midPt, idx) < 120) {
            pruned = true;
            continue;
          }
        }
      }
      nextEdges.push(ce);
    }
    compactEdges = nextEdges;
  }
  if (compactEdges.length < beforePrune) {
    console.log(`Usunięto ${beforePrune - compactEdges.length} krótkich równoległych odnóg torów.`);
  }

  // Statystyki jakości
  let totalPoints = 0;
  let totalKm = 0;
  let zdrojeEdges = 0;
  for (const ce of compactEdges) {
    totalPoints += ce.points.length;
    totalKm += ce.lengthMeters / 1000;
    if (ce.points.some(([lat, lon]) => lat >= 53.372 && lat <= 53.385 && lon >= 14.60 && lon <= 14.64)) {
      zdrojeEdges += 1;
    }
  }

  const output = {
    version: 1,
    generatedAt: new Date().toISOString(),
    attribution: "© OpenStreetMap contributors (ODbL)",
    nodes: topoNodes,
    edges: compactEdges.map((e) => ({
      u: e.u,
      v: e.v,
      ...(e.isDe ? { de: 1 } : {}),
      m: e.lengthMeters,
      p: e.points,
    })),
  };

  const outPath = resolve("src/lib/rail/osm-rail-network.json");
  const json = JSON.stringify(output);
  writeFileSync(outPath, json, "utf8");

  console.log(`\nZapisano ${outPath}`);
  console.log(`Rozmiar pliku: ${(Buffer.byteLength(json, "utf8") / 1024).toFixed(1)} KB`);
  console.log(`Węzły topologiczne: ${topoNodes.length}, Odcinki torów: ${compactEdges.length}`);
  console.log(`Łączna długość sieci: ${totalKm.toFixed(1)} km, Łączna liczba punktów: ${totalPoints}`);
  console.log(`Liczba odcinków torów przechodzących przez Zdroje: ${zdrojeEdges}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
