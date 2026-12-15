import {
  computeKinematicSegmentState,
  type TrainKinematicsProfile,
  type TrainMotionPhase,
} from "./kinematics";
import type { RailShapeLatLng } from "./shapes";

export type TimedTrainStop = {
  stopName: string;
  lat: number;
  lon: number;
  effArr: number;
  effDep: number;
  delaySec: number | null;
  cancelled: boolean;
};

export type ComputedTrainPosition = {
  lat: number;
  lon: number;
  bearing: number | null;
  originStop: string;
  finalStop: string;
  previousStop: string;
  nextStop: string;
  nextArrivalSec: number;
  stopsTotal: number;
  stopsRemaining: number;
  progressPct: number;
  activeDelaySec: number | null;
  status: "running" | "boarding";
  snappedToTrack: boolean;
  speedKmh: number | null;
  motionPhase: TrainMotionPhase;
  tractionLabel: string | null;
};

export function sqDist(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = lat2 - lat1;
  const dLon = (lon2 - lon1) * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  return dLat * dLat + dLon * dLon;
}

export function calcBearing(lat1: number, lon1: number, lat2: number, lon2: number): number | null {
  const dLat = lat2 - lat1;
  const dLon = (lon2 - lon1) * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  if (Math.hypot(dLat, dLon) < 0.00005) return null;
  return Math.round(((Math.atan2(dLon, dLat) * 180) / Math.PI + 360) % 360);
}

function approxMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return Math.sqrt(sqDist(lat1, lon1, lat2, lon2)) * 111_320;
}

/**
 * Interpoluje pozycję pociągu DOKŁADNIE wzdłuż rzeczywistej krzywej torów kolejowych (`RouteShape`),
 * z ochroną przed skokami po pętlach/odnogach (sprawdzanie stosunku długości krzywej do odcinka prostego).
 */
export function interpolateAlongTrack(
  shape: RailShapeLatLng[] | undefined,
  aLat: number,
  aLon: number,
  bLat: number,
  bLon: number,
  t: number,
): { lat: number; lon: number; bearing: number | null; snapped: boolean; segmentMeters: number } {
  const clamped = Math.max(0, Math.min(1, t));
  const straightMeters = approxMeters(aLat, aLon, bLat, bLon);
  const linearFallback = () => ({
    lat: aLat + (bLat - aLat) * clamped,
    lon: aLon + (bLon - aLon) * clamped,
    bearing: calcBearing(aLat, aLon, bLat, bLon),
    snapped: false,
    segmentMeters: Math.round(straightMeters * 1.12),
  });

  if (!shape || shape.length < 2) {
    return linearFallback();
  }

  // Zbierz lokalne dopasowania dla obu stacji (chroni przed błędnym wyborem przejazdu na liniach ze zmianą czoła/pętlą)
  const MAX_SNAP_SQ = 0.0008;
  const candA: { idx: number; distSq: number }[] = [];
  const candB: { idx: number; distSq: number }[] = [];
  let bestAIdx = 0;
  let bestADist = Number.POSITIVE_INFINITY;
  let bestBIdx = 0;
  let bestBDist = Number.POSITIVE_INFINITY;

  for (let i = 0; i < shape.length; i += 1) {
    const [pLat, pLon] = shape[i];
    const dA = sqDist(pLat, pLon, aLat, aLon);
    if (dA < bestADist) {
      bestADist = dA;
      bestAIdx = i;
    }
    if (dA <= MAX_SNAP_SQ) {
      const prev = candA[candA.length - 1];
      if (!prev || i - prev.idx > 4) candA.push({ idx: i, distSq: dA });
      else if (dA < prev.distSq) candA[candA.length - 1] = { idx: i, distSq: dA };
    }

    const dB = sqDist(pLat, pLon, bLat, bLon);
    if (dB < bestBDist) {
      bestBDist = dB;
      bestBIdx = i;
    }
    if (dB <= MAX_SNAP_SQ) {
      const prev = candB[candB.length - 1];
      if (!prev || i - prev.idx > 4) candB.push({ idx: i, distSq: dB });
      else if (dB < prev.distSq) candB[candB.length - 1] = { idx: i, distSq: dB };
    }
  }

  if (bestADist > MAX_SNAP_SQ || bestBDist > MAX_SNAP_SQ) {
    return linearFallback();
  }
  if (candA.length === 0) candA.push({ idx: bestAIdx, distSq: bestADist });
  if (candB.length === 0) candB.push({ idx: bestBIdx, distSq: bestBDist });

  // Wybierz parę (idxA, idxB) o najmniejszym rozstawie indeksów (unika okrążania pętli gdy stacja pojawia się 2 razy)
  let idxA = bestAIdx;
  let idxB = bestBIdx;
  let bestPairScore = Number.POSITIVE_INFINITY;
  for (const ca of candA) {
    for (const cb of candB) {
      if (ca.idx === cb.idx) continue;
      const span = Math.abs(cb.idx - ca.idx);
      const score = span + (ca.distSq + cb.distSq) * 2000;
      if (score < bestPairScore) {
        bestPairScore = score;
        idxA = ca.idx;
        idxB = cb.idx;
      }
    }
  }

  if (idxA === idxB) {
    return linearFallback();
  }

  const segment: RailShapeLatLng[] =
    idxA < idxB ? shape.slice(idxA, idxB + 1) : shape.slice(idxB, idxA + 1).reverse();

  const cum: number[] = [0];
  for (let i = 1; i < segment.length; i += 1) {
    const step = Math.sqrt(sqDist(segment[i - 1][0], segment[i - 1][1], segment[i][0], segment[i][1]));
    cum.push(cum[i - 1] + step);
  }
  const totalLen = cum[cum.length - 1];
  const straightLen = Math.sqrt(sqDist(aLat, aLon, bLat, bLon));

  // Ochrona przed uszkodzonym kształtem: jeśli ścieżka po torach jest > 5x dłuższa niż odcinek prosty (przy dystansie > ~1 km), użyj fallbacku
  if (totalLen <= 0 || (straightLen > 0.01 && totalLen > straightLen * 5)) {
    return linearFallback();
  }

  const segmentMeters = Math.round(totalLen * 111_320);
  const targetDist = clamped * totalLen;
  for (let i = 1; i < segment.length; i += 1) {
    if (cum[i] >= targetDist || i === segment.length - 1) {
      const segSpan = Math.max(1e-9, cum[i] - cum[i - 1]);
      const localT = Math.max(0, Math.min(1, (targetDist - cum[i - 1]) / segSpan));
      const [p1Lat, p1Lon] = segment[i - 1];
      const [p2Lat, p2Lon] = segment[i];
      return {
        lat: p1Lat + (p2Lat - p1Lat) * localT,
        lon: p1Lon + (p2Lon - p1Lon) * localT,
        bearing: calcBearing(p1Lat, p1Lon, p2Lat, p2Lon),
        snapped: true,
        segmentMeters,
      };
    }
  }

  const last = segment[segment.length - 1];
  return {
    lat: last[0],
    lon: last[1],
    bearing: calcBearing(aLat, aLon, bLat, bLon),
    snapped: true,
    segmentMeters,
  };
}

/**
 * Wyznacza spójną pozycję i status aktywnego pociągu na trasie (z pełną ochroną przed:
 * - teleportacją do stacji początkowej po przyjeździe na stację końcową,
 * - niespójnymi opóźnieniami RT łamiącymi monotoniczność czasów,
 * - pojedynczymi odwołanymi/pomijanymi postojami,
 * - oraz z realistyczną krzywą przyspieszania/hamowania dopasowaną do typu składu!).
 */
export function computeTrainPosition(
  rawStops: TimedTrainStop[],
  evalSec: number,
  trackShape?: RailShapeLatLng[],
  options?: {
    preDepartureGraceSec?: number;
    postArrivalGraceSec?: number;
    kinematicsProfile?: TrainKinematicsProfile;
  },
): ComputedTrainPosition | null {
  const preGrace = options?.preDepartureGraceSec ?? 12 * 60;
  const postGrace = options?.postArrivalGraceSec ?? 2 * 60;
  const profile = options?.kinematicsProfile;
  const tractionLabel = profile?.label ?? null;

  // Odfiltruj indywidualnie pominięte (SKIPPED) postoje; jeśli cały kurs odwołany (< 2 postoje) -> brak pociągu na mapie
  const activeRaw = rawStops.filter((s) => !s.cancelled);
  if (activeRaw.length < 2) return null;

  // Wymuś monotoniczność czasów efektywnych, żeby rozbieżne opóźnienia z GTFS-RT nie tworzyły „dziur” ani cofania pociągu
  const stops: TimedTrainStop[] = [];
  for (let i = 0; i < activeRaw.length; i += 1) {
    const cur = activeRaw[i];
    const prev = stops[i - 1];
    const effArr = prev ? Math.max(prev.effDep, cur.effArr) : cur.effArr;
    const effDep = Math.max(effArr, cur.effDep);
    stops.push({ ...cur, effArr, effDep });
  }

  const first = stops[0];
  const last = stops[stops.length - 1];

  if (evalSec < first.effDep - preGrace || evalSec > last.effArr + postGrace) {
    return null;
  }

  const totalSpan = Math.max(60, last.effArr - first.effDep);
  const progressPct = Math.round(Math.max(0, Math.min(100, ((evalSec - first.effDep) / totalSpan) * 100)));

  // 1. Pociąg stoi na stacji początkowej przed odjazdem (boarding)
  if (evalSec <= first.effDep) {
    const next = stops[1];
    return {
      lat: Number(first.lat.toFixed(5)),
      lon: Number(first.lon.toFixed(5)),
      bearing: calcBearing(first.lat, first.lon, next.lat, next.lon),
      originStop: first.stopName,
      finalStop: last.stopName,
      previousStop: first.stopName,
      nextStop: next.stopName,
      nextArrivalSec: next.effArr,
      stopsTotal: stops.length,
      stopsRemaining: stops.length - 1,
      progressPct: 0,
      activeDelaySec: first.delaySec ?? next.delaySec,
      status: "boarding",
      snappedToTrack: true,
      speedKmh: 0,
      motionPhase: "boarding",
      tractionLabel,
    };
  }

  // 2. Pociąg dotarł na stację końcową (w oknie 2 min po przyjeździe — NIGDY nie teleportuj do stacji startowej!)
  if (evalSec >= last.effArr) {
    const prev = stops[stops.length - 2];
    return {
      lat: Number(last.lat.toFixed(5)),
      lon: Number(last.lon.toFixed(5)),
      bearing: calcBearing(prev.lat, prev.lon, last.lat, last.lon),
      originStop: first.stopName,
      finalStop: last.stopName,
      previousStop: prev.stopName,
      nextStop: last.stopName,
      nextArrivalSec: last.effArr,
      stopsTotal: stops.length,
      stopsRemaining: 0,
      progressPct: 100,
      activeDelaySec: last.delaySec ?? prev.delaySec,
      status: "boarding",
      snappedToTrack: true,
      speedKmh: 0,
      motionPhase: "boarding",
      tractionLabel,
    };
  }

  // 3. Pociąg w trasie między stacjami albo podczas postoju na stacji pośredniej
  for (let i = 0; i < stops.length - 1; i += 1) {
    const a = stops[i];
    const b = stops[i + 1];

    if (evalSec >= a.effDep && evalSec <= b.effArr) {
      const span = Math.max(1, b.effArr - a.effDep);
      const elapsed = Math.max(0, Math.min(span, evalSec - a.effDep));
      const linearT = elapsed / span;

      // Pierwszy pomiar po torze daje dokładną długość odcinka w metrach, z której liczymy krzywą rozruchu/hamowania!
      const probe = interpolateAlongTrack(trackShape, a.lat, a.lon, b.lat, b.lon, linearT);
      let pos = probe;
      let speedKmh: number | null = null;
      let motionPhase: TrainMotionPhase = "cruising";

      if (profile) {
        const kin = computeKinematicSegmentState({
          elapsedSec: elapsed,
          durationSec: span,
          distanceMeters: probe.segmentMeters,
          profile,
        });
        speedKmh = kin.speedKmh;
        motionPhase = kin.motionPhase;
        if (Math.abs(kin.progress - linearT) > 0.001) {
          pos = interpolateAlongTrack(trackShape, a.lat, a.lon, b.lat, b.lon, kin.progress);
        }
      }

      return {
        lat: Number(pos.lat.toFixed(5)),
        lon: Number(pos.lon.toFixed(5)),
        bearing: pos.bearing,
        originStop: first.stopName,
        finalStop: last.stopName,
        previousStop: a.stopName,
        nextStop: b.stopName,
        nextArrivalSec: b.effArr,
        stopsTotal: stops.length,
        stopsRemaining: Math.max(0, stops.length - (i + 1)),
        progressPct,
        activeDelaySec: b.delaySec ?? a.delaySec,
        status: "running",
        snappedToTrack: pos.snapped,
        speedKmh,
        motionPhase,
        tractionLabel,
      };
    }

    if (evalSec > b.effArr && evalSec <= b.effDep) {
      const nextIdx = Math.min(i + 2, stops.length - 1);
      const next = stops[nextIdx];
      return {
        lat: Number(b.lat.toFixed(5)),
        lon: Number(b.lon.toFixed(5)),
        bearing: calcBearing(b.lat, b.lon, next.lat, next.lon),
        originStop: first.stopName,
        finalStop: last.stopName,
        previousStop: b.stopName,
        nextStop: next.stopName,
        nextArrivalSec: next.effArr,
        stopsTotal: stops.length,
        stopsRemaining: Math.max(0, stops.length - nextIdx),
        progressPct,
        activeDelaySec: next.delaySec ?? b.delaySec,
        status: "boarding",
        snappedToTrack: true,
        speedKmh: 0,
        motionPhase: "boarding",
        tractionLabel,
      };
    }
  }

  // Bezpieczny fallback na stację końcową (nieosiągalny po normalizacji monotonicznej)
  const prev = stops[stops.length - 2];
  return {
    lat: Number(last.lat.toFixed(5)),
    lon: Number(last.lon.toFixed(5)),
    bearing: calcBearing(prev.lat, prev.lon, last.lat, last.lon),
    originStop: first.stopName,
    finalStop: last.stopName,
    previousStop: prev.stopName,
    nextStop: last.stopName,
    nextArrivalSec: last.effArr,
    stopsTotal: stops.length,
    stopsRemaining: 0,
    progressPct: 100,
    activeDelaySec: last.delaySec ?? prev.delaySec,
    status: "boarding",
    snappedToTrack: true,
    speedKmh: 0,
    motionPhase: "boarding",
    tractionLabel,
  };
}
