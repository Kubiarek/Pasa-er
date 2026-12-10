export type LatLngPoint = [number, number]; // [lat, lon]

type SegmentMatch = {
  segIdx: number;
  t: number;
  point: LatLngPoint;
  distMeters: number;
};

const DEG_TO_RAD = Math.PI / 180;
const METERS_PER_DEG_LAT = 111_320;

function projectPointOnSegment(
  a: LatLngPoint,
  b: LatLngPoint,
  p: { lat: number; lon: number },
): { t: number; point: LatLngPoint; distMeters: number } {
  const cosLat = Math.cos(p.lat * DEG_TO_RAD);
  const scaleLon = METERS_PER_DEG_LAT * cosLat;
  const ax = (a[1] - p.lon) * scaleLon;
  const ay = (a[0] - p.lat) * METERS_PER_DEG_LAT;
  const bx = (b[1] - p.lon) * scaleLon;
  const by = (b[0] - p.lat) * METERS_PER_DEG_LAT;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq)) : 0;
  const px = ax + t * dx;
  const py = ay + t * dy;
  return {
    t,
    point: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])],
    distMeters: Math.hypot(px, py),
  };
}

/**
 * Przycina oficjalną polilinię GTFS `shapes.txt` (współrzędne ulic i torowisk)
 * dokładnie między przystankiem/stacją początkową a końcową z rzutowaniem na odcinki
 * (działa idealnie zarówno dla krętych ulic ZDiTM, linii pętlowych, jak i długich prostych torów PKP!).
 */
export function sliceGtfsShape(
  shapeLonLat: [number, number][],
  stops: { lat: number; lon: number }[],
  maxSnapMeters = 350,
): LatLngPoint[] | null {
  if (shapeLonLat.length < 2 || stops.length < 2) return null;

  const shapeLatLng: LatLngPoint[] = shapeLonLat.map(([lon, lat]) => [lat, lon]);
  const segCount = shapeLatLng.length - 1;
  const board = stops[0];
  const alight = stops[stops.length - 1];
  const mid = stops[Math.floor(stops.length / 2)];

  const nearBoard: SegmentMatch[] = [];
  let globalBestBoard: SegmentMatch | null = null;

  for (let i = 0; i < segCount; i += 1) {
    const proj = projectPointOnSegment(shapeLatLng[i], shapeLatLng[i + 1], board);
    const match: SegmentMatch = { segIdx: i, ...proj };
    if (!globalBestBoard || match.distMeters < globalBestBoard.distMeters) {
      globalBestBoard = match;
    }
    if (match.distMeters <= Math.min(maxSnapMeters, 300)) {
      nearBoard.push(match);
    }
  }
  if (!globalBestBoard || globalBestBoard.distMeters > maxSnapMeters) return null;
  if (nearBoard.length === 0) nearBoard.push(globalBestBoard);

  // Deduplikuj sąsiednie segmenty startowe (zostaw lokalne minima dla pętli)
  const candidateStarts: SegmentMatch[] = [];
  for (const m of nearBoard) {
    const prev = candidateStarts[candidateStarts.length - 1];
    if (!prev || m.segIdx - prev.segIdx > 4) {
      candidateStarts.push(m);
    } else if (m.distMeters < prev.distMeters) {
      candidateStarts[candidateStarts.length - 1] = m;
    }
  }
  if (!candidateStarts.some((c) => Math.abs(c.segIdx - globalBestBoard!.segIdx) <= 4)) {
    candidateStarts.push(globalBestBoard);
  }

  let bestPair: { start: SegmentMatch; end: SegmentMatch; cost: number } | null = null;

  for (const start of candidateStarts) {
    let bestEnd: SegmentMatch | null = null;
    for (let j = start.segIdx; j < segCount; j += 1) {
      const proj = projectPointOnSegment(shapeLatLng[j], shapeLatLng[j + 1], alight);
      if (j === start.segIdx && proj.t <= start.t + 1e-4) continue;
      if (!bestEnd || proj.distMeters < bestEnd.distMeters) {
        bestEnd = { segIdx: j, ...proj };
      }
    }
    if (!bestEnd || bestEnd.distMeters > maxSnapMeters) continue;

    let midDist = 0;
    if (stops.length > 2) {
      midDist = Infinity;
      const span = Math.max(1, bestEnd.segIdx - start.segIdx);
      const step = Math.max(1, Math.floor(span / 50));
      for (let k = start.segIdx; k <= bestEnd.segIdx; k += step) {
        const dm = projectPointOnSegment(shapeLatLng[k], shapeLatLng[k + 1], mid).distMeters;
        if (dm < midDist) midDist = dm;
      }
    }

    const cost = start.distMeters + bestEnd.distMeters + midDist * 1.5;
    if (!bestPair || cost < bestPair.cost) {
      bestPair = { start, end: bestEnd, cost };
    }
  }

  if (!bestPair) return null;

  const out: LatLngPoint[] = [[board.lat, board.lon], bestPair.start.point];
  for (let i = bestPair.start.segIdx + 1; i <= bestPair.end.segIdx; i += 1) {
    out.push(shapeLatLng[i]);
  }
  out.push(bestPair.end.point, [alight.lat, alight.lon]);
  return out.length >= 2 ? out : null;
}
