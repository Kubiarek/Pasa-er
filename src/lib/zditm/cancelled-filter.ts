import { formatGtfsTime } from "./service-date";

export type CancelledTripSummary = {
  tripExternalId: string;
  line: string;
  mode: string;
  direction: string | null;
  stopName: string;
  departureTime: string;
  departureSeconds: number;
};

/** @deprecated alias zachowany dla zgodności — używaj CancelledTripSummary. */
export type FilteredCancelledTripSummary = CancelledTripSummary;

export type EncounteredCancelledTripStop = {
  stopIdx: number;
  stopName: string;
  normalizedName: string;
  depSec: number;
  arrSec: number;
  pickup: boolean;
  dropOff: boolean;
  /** Przystanek pominięty (SKIPPED) w GTFS-RT — objazd/skrócenie trasy. */
  skipped?: boolean;
};

export type EncounteredCancelledTrip = {
  tripExternalId: string;
  routeExternalId: string;
  line: string;
  mode: string;
  direction: string | null;
  /** true = kurs odwołany w całości; false/undefined = tylko pominięte przystanki (objazd). */
  fullyCancelled?: boolean;
  stops: EncounteredCancelledTripStop[];
};

export type ArrivalTimes = number | number[];

export type RelevantJourneyLegRef = {
  line: string;
  routeExternalId: string;
  mode: string;
  boardNormalizedName: string;
  alightNormalizedName: string;
  departureSeconds: number;
  arrivalSeconds: number;
};

export type RelevantJourneyRef = {
  isDirect: boolean;
  totalDepartureSeconds: number;
  totalArrivalSeconds: number;
  legs: RelevantJourneyLegRef[];
};

type LegSignature = {
  lineNorm: string;
  routeExternalId: string;
  mode: string;
  boardNorm: string;
  alightNorm: string;
  minDepSec: number;
  maxDepSec: number;
};

function isSegmentAffected(
  trip: EncounteredCancelledTrip,
  seg: { boardPos: number; alightPos: number } | null,
): boolean {
  if (!seg) return false;
  if (trip.fullyCancelled !== false) return true;
  return Boolean(trip.stops[seg.boardPos]?.skipped || trip.stops[seg.alightPos]?.skipped);
}

function findDirectSegment(
  stops: EncounteredCancelledTripStop[],
  originStopIndices: Set<number>,
  destStopIndices: Set<number>,
): { boardPos: number; alightPos: number } | null {
  let firstBoard = -1;
  for (let i = 0; i < stops.length; i += 1) {
    if (stops[i].pickup && originStopIndices.has(stops[i].stopIdx)) {
      firstBoard = i;
      break;
    }
  }
  if (firstBoard < 0) return null;
  for (let j = firstBoard + 1; j < stops.length; j += 1) {
    if (stops[j].dropOff && destStopIndices.has(stops[j].stopIdx)) {
      return { boardPos: firstBoard, alightPos: j };
    }
  }
  return null;
}

function findNamedSegment(
  stops: EncounteredCancelledTripStop[],
  boardNorm: string,
  alightNorm: string,
): { boardPos: number; alightPos: number } | null {
  let firstBoard = -1;
  for (let i = 0; i < stops.length; i += 1) {
    if (stops[i].pickup && stops[i].normalizedName === boardNorm) {
      firstBoard = i;
      break;
    }
  }
  if (firstBoard < 0) return null;
  for (let j = firstBoard + 1; j < stops.length; j += 1) {
    if (stops[j].dropOff && stops[j].normalizedName === alightNorm) {
      return { boardPos: firstBoard, alightPos: j };
    }
  }
  return null;
}

/**
 * Filtruje odwołane kursy napotkane podczas skanowania RAPTOR wyłącznie do tych,
 * które realnie dotyczą wyszukiwanej relacji Skąd -> Dokąd:
 *  1. Bezpośrednie połączenia start -> cel (nawet jeśli wszystkie kursy danej linii zostały odwołane).
 *  2. Kursy tych samych linii/korytarzy (w tym samym kierunku), co etapy zwróconych podróży
 *     (np. odwołana linia B albo odwołana 73 w przesiadce A + 73, a także dowolny pociąg na tym samym odcinku).
 *  3. Konkurencyjny 2. etap przesiadki kończący się u celu (z przystanku osiągniętego w 1. rundzie),
 *     gdy cała alternatywna przesiadka przepadła przez odwołanie.
 */
export function filterRelevantCancelledTrips(params: {
  encountered: EncounteredCancelledTrip[];
  journeys: RelevantJourneyRef[];
  originStopIndices: Set<number>;
  destStopIndices: Set<number>;
  round1ReachedStops?: Map<number, ArrivalTimes>;
  /** Kursy obecne w zwróconych podróżach — nie są „pominięte”. */
  excludeTripIds?: Set<string>;
  windowStartSec: number;
  windowEndSec: number;
  limit?: number;
}): FilteredCancelledTripSummary[] {
  const {
    encountered,
    journeys,
    originStopIndices,
    destStopIndices,
    round1ReachedStops,
    excludeTripIds,
    windowStartSec,
    windowEndSec,
    limit = 20,
  } = params;

  if (encountered.length === 0) return [];

  // Zbuduj unikalne sygnatury etapów występujących w wynikach wyszukiwania
  const legSigMap = new Map<string, LegSignature>();
  for (const j of journeys) {
    for (const leg of j.legs) {
      const lineNorm = leg.line.trim().toUpperCase();
      // Dla kolei kluczujemy po relacji stacji, bo każdy pociąg na tym samym odcinku jest realną alternatywą
      const key =
        leg.mode === "TRAIN"
          ? `TRAIN|${leg.boardNormalizedName}|${leg.alightNormalizedName}`
          : `${leg.mode}|${lineNorm}|${leg.boardNormalizedName}|${leg.alightNormalizedName}`;
      const existing = legSigMap.get(key);
      if (existing) {
        if (leg.departureSeconds < existing.minDepSec) existing.minDepSec = leg.departureSeconds;
        if (leg.departureSeconds > existing.maxDepSec) existing.maxDepSec = leg.departureSeconds;
      } else {
        legSigMap.set(key, {
          lineNorm,
          routeExternalId: leg.routeExternalId,
          mode: leg.mode,
          boardNorm: leg.boardNormalizedName,
          alightNorm: leg.alightNormalizedName,
          minDepSec: leg.departureSeconds,
          maxDepSec: leg.departureSeconds,
        });
      }
    }
  }
  const legSignatures = [...legSigMap.values()];

  const hasDirectJourney = journeys.some((j) => j.isDirect);
  const bestJourneyArrival =
    journeys.length > 0 ? Math.min(...journeys.map((j) => j.totalArrivalSeconds)) : null;
  const bestDirectArrival = hasDirectJourney
    ? Math.min(...journeys.filter((j) => j.isDirect).map((j) => j.totalArrivalSeconds))
    : null;

  const kept: FilteredCancelledTripSummary[] = [];
  const seenTripIds = new Set<string>();

  for (const trip of encountered) {
    if (seenTripIds.has(trip.tripExternalId) || trip.stops.length < 2) continue;
    if (excludeTripIds?.has(trip.tripExternalId)) continue;

    let matchedBoardPos: number | null = null;

    // Reguła 1: Bezpośredni kurs start -> cel
    const directSeg = findDirectSegment(trip.stops, originStopIndices, destStopIndices);
    if (directSeg && isSegmentAffected(trip, directSeg)) {
      const depSec = trip.stops[directSeg.boardPos].depSec;
      if (depSec >= windowStartSec - 20 * 60 && depSec <= windowEndSec + 25 * 60) {
        matchedBoardPos = directSeg.boardPos;
      }
    }

    // Reguła 2: Linia i kierunek obecne w etapach znalezionych przejazdów (np. A + 73 -> odwołane 73)
    if (matchedBoardPos === null && legSignatures.length > 0) {
      const tripLineNorm = trip.line.trim().toUpperCase();
      for (const sig of legSignatures) {
        if (trip.mode !== sig.mode) continue;
        if (
          sig.mode !== "TRAIN" &&
          tripLineNorm !== sig.lineNorm &&
          trip.routeExternalId !== sig.routeExternalId
        ) {
          continue;
        }
        const seg = findNamedSegment(trip.stops, sig.boardNorm, sig.alightNorm);
        if (!seg || !isSegmentAffected(trip, seg)) continue;
        const depSec = trip.stops[seg.boardPos].depSec;
        const winLow = Math.min(windowStartSec - 20 * 60, sig.minDepSec - 25 * 60);
        const winHigh = Math.max(windowEndSec + 25 * 60, sig.maxDepSec + 25 * 60);
        if (depSec >= winLow && depSec <= winHigh) {
          matchedBoardPos = seg.boardPos;
          break;
        }
      }
    }

    // Reguła 3: Odwołany 2. etap przesiadki kończącej się u celu (gdy wszystkie kursy tej linii przepadły)
    if (matchedBoardPos === null && round1ReachedStops && round1ReachedStops.size > 0) {
      let destPos = -1;
      for (let i = 1; i < trip.stops.length; i += 1) {
        if (trip.stops[i].dropOff && destStopIndices.has(trip.stops[i].stopIdx)) {
          destPos = i;
          break;
        }
      }
      if (destPos > 0) {
        const destArrSec = trip.stops[destPos].arrSec;
        const isCompetitive =
          bestJourneyArrival === null
            ? true
            : hasDirectJourney && bestDirectArrival !== null
              ? destArrSec < bestDirectArrival
              : destArrSec <= bestJourneyArrival + 12 * 60;

        if (isCompetitive) {
          for (let i = 0; i < destPos; i += 1) {
            const st = trip.stops[i];
            if (!st.pickup) continue;
            if (trip.fullyCancelled === false && !st.skipped && !trip.stops[destPos].skipped) continue;
            const reachedRaw = round1ReachedStops.get(st.stopIdx);
            if (reachedRaw === undefined) continue;
            const reachedList = Array.isArray(reachedRaw) ? reachedRaw : [reachedRaw];
            const hasMatchingArrival = reachedList.some((reachedAt) => {
              const waitSec = st.depSec - reachedAt;
              return waitSec >= 60 && waitSec <= 25 * 60;
            });
            if (
              hasMatchingArrival &&
              st.depSec >= windowStartSec - 20 * 60 &&
              st.depSec <= windowEndSec + 45 * 60
            ) {
              matchedBoardPos = i;
              break;
            }
          }
        }
      }
    }

    if (matchedBoardPos === null) continue;

    seenTripIds.add(trip.tripExternalId);
    const boardStop = trip.stops[matchedBoardPos];
    kept.push({
      tripExternalId: trip.tripExternalId,
      line: trip.line,
      mode: trip.mode,
      direction: trip.direction,
      stopName: boardStop.stopName,
      departureTime: formatGtfsTime(boardStop.depSec),
      departureSeconds: boardStop.depSec,
    });
  }

  kept.sort((a, b) => a.departureSeconds - b.departureSeconds);
  return kept.slice(0, limit);
}
