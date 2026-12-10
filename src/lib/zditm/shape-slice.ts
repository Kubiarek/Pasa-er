import { metersBetween } from "./raptor";

export type LatLngPoint = [number, number]; // [lat, lon]

/**
 * Przycina oficjalną polilinię GTFS `shapes.txt` (współrzędne ulic i torowisk)
 * dokładnie między przystankiem początkowym a końcowym (weryfikując środek trasy —
 * bezpieczne dla linii pętlowych oraz kursów skróconych, np. 66 do Bagiennej).
 */
export function sliceGtfsShape(
  shapeLonLat: [number, number][],
  stops: { lat: number; lon: number }[],
): LatLngPoint[] | null {
  if (shapeLonLat.length < 2 || stops.length < 2) return null;

  const shapeLatLng: LatLngPoint[] = shapeLonLat.map(([lon, lat]) => [lat, lon]);
  const board = stops[0];
  const alight = stops[stops.length - 1];
  const mid = stops[Math.floor(stops.length / 2)];

  const nearBoardIndices: number[] = [];
  let globalBestBoard = 0;
  let globalBestBoardDist = Infinity;

  for (let i = 0; i < shapeLatLng.length; i += 1) {
    const d = metersBetween({ lat: shapeLatLng[i][0], lon: shapeLatLng[i][1] }, board);
    if (d < globalBestBoardDist) {
      globalBestBoardDist = d;
      globalBestBoard = i;
    }
    if (d <= 220) nearBoardIndices.push(i);
  }
  if (globalBestBoardDist > 350) return null;
  if (nearBoardIndices.length === 0) nearBoardIndices.push(globalBestBoard);

  let bestPair: { start: number; end: number; cost: number } | null = null;
  const candidateStarts = nearBoardIndices.filter(
    (idx, pos) => pos === 0 || idx - nearBoardIndices[pos - 1] > 5,
  );
  if (!candidateStarts.includes(globalBestBoard)) candidateStarts.push(globalBestBoard);

  for (const start of candidateStarts) {
    let bestEnd = -1;
    let bestEndDist = Infinity;
    for (let j = start + 1; j < shapeLatLng.length; j += 1) {
      const d = metersBetween({ lat: shapeLatLng[j][0], lon: shapeLatLng[j][1] }, alight);
      if (d < bestEndDist) {
        bestEndDist = d;
        bestEnd = j;
      }
    }
    if (bestEnd === -1 || bestEndDist > 350) continue;

    let midDist = 0;
    if (stops.length > 2) {
      midDist = Infinity;
      const step = Math.max(1, Math.floor((bestEnd - start) / 40));
      for (let k = start; k <= bestEnd; k += step) {
        const dm = metersBetween({ lat: shapeLatLng[k][0], lon: shapeLatLng[k][1] }, mid);
        if (dm < midDist) midDist = dm;
      }
    }

    const startDist = metersBetween({ lat: shapeLatLng[start][0], lon: shapeLatLng[start][1] }, board);
    const cost = startDist + bestEndDist + midDist * 1.5;
    if (!bestPair || cost < bestPair.cost) {
      bestPair = { start, end: bestEnd, cost };
    }
  }

  if (!bestPair) return null;

  const sliced = shapeLatLng.slice(bestPair.start, bestPair.end + 1);
  if (sliced.length < 2) return null;

  return [[board.lat, board.lon], ...sliced, [alight.lat, alight.lon]];
}
