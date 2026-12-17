import assert from "node:assert/strict";
import test from "node:test";

import {
  filterRelevantCancelledTrips,
  type EncounteredCancelledTrip,
  type RelevantJourneyRef,
} from "../src/lib/zditm/cancelled-filter";

function makeStop(
  stopIdx: number,
  stopName: string,
  depMin: number,
  arrMin: number = depMin,
) {
  return {
    stopIdx,
    stopName,
    normalizedName: stopName.toLowerCase(),
    depSec: depMin * 60,
    arrSec: arrMin * 60,
    pickup: true,
    dropOff: true,
  };
}

test("odrzuca niepowiązane linie 77 i 97 na trasie Plac Rodła -> Rondo Ułanów Podolskich", () => {
  const encountered: EncounteredCancelledTrip[] = [
    {
      tripExternalId: "t-77",
      routeExternalId: "r-77",
      line: "77",
      mode: "BUS",
      direction: "Osiedle Bukowe",
      stops: [makeStop(10, "Wiosenna", 16 * 60 + 7), makeStop(11, "Osiedle Bukowe", 16 * 60 + 25)],
    },
    {
      tripExternalId: "t-97",
      routeExternalId: "r-97",
      line: "97",
      mode: "BUS",
      direction: "Zakłady Drobiarskie",
      stops: [makeStop(12, "Emilii Gierczak", 16 * 60 + 44), makeStop(13, "Zakłady Drobiarskie", 16 * 60 + 55)],
    },
  ];

  const journeys: RelevantJourneyRef[] = [
    {
      isDirect: true,
      totalDepartureSeconds: 16 * 3600 + 60,
      totalArrivalSeconds: 16 * 3600 + 17 * 60,
      legs: [
        {
          line: "B",
          routeExternalId: "r-B",
          mode: "BUS",
          boardNormalizedName: "plac rodla",
          alightNormalizedName: "rondo ulanow podolskich",
          departureSeconds: 16 * 3600 + 60,
          arrivalSeconds: 16 * 3600 + 17 * 60,
        },
      ],
    },
  ];

  const filtered = filterRelevantCancelledTrips({
    encountered,
    journeys,
    originStopIndices: new Set([1]),
    destStopIndices: new Set([2]),
    round1ReachedStops: new Map([[10, 16 * 3600 + 10 * 60]]),
    windowStartSec: 16 * 3600,
    windowEndSec: 17 * 3600 + 30 * 60,
  });

  assert.equal(filtered.length, 0);
});

test("zachowuje odwołaną linię B we właściwym kierunku i odrzuca kierunek przeciwny", () => {
  const encountered: EncounteredCancelledTrip[] = [
    {
      tripExternalId: "t-B-forward",
      routeExternalId: "r-B",
      line: "B",
      mode: "BUS",
      direction: "Osiedle Słoneczne",
      stops: [
        makeStop(0, "Osiedle Arkońskie", 15 * 60 + 50),
        makeStop(1, "Plac Rodła", 16 * 60 + 7),
        makeStop(2, "Rondo Ułanów Podolskich", 16 * 60 + 23),
      ],
    },
    {
      tripExternalId: "t-B-reverse",
      routeExternalId: "r-B",
      line: "B",
      mode: "BUS",
      direction: "Osiedle Arkońskie",
      stops: [
        makeStop(2, "Rondo Ułanów Podolskich", 16 * 60 + 10),
        makeStop(1, "Plac Rodła", 16 * 60 + 26),
      ],
    },
  ];

  const filtered = filterRelevantCancelledTrips({
    encountered,
    journeys: [],
    originStopIndices: new Set([1]),
    destStopIndices: new Set([2]),
    windowStartSec: 16 * 3600,
    windowEndSec: 17 * 3600,
  });

  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].tripExternalId, "t-B-forward");
  assert.equal(filtered[0].stopName, "Plac Rodła");
  assert.equal(filtered[0].departureTime, "16:07");
});

test("zachowuje odwołaną linię 73 z przesiadki A + 73 (zarówno gdy późniejsze 73 istnieje, jak i gdy przepadło całe 73)", () => {
  const cancelled73: EncounteredCancelledTrip = {
    tripExternalId: "t-73-cancelled",
    routeExternalId: "r-73",
    line: "73",
    mode: "BUS",
    direction: "Zdroje",
    stops: [
      makeStop(50, "Basen Górniczy", 16 * 60 + 18),
      makeStop(99, "Cel", 16 * 60 + 28),
    ],
  };

  // Przypadek A: A + 73 jest w wynikach (późniejszy kurs 73)
  const journeysWith73: RelevantJourneyRef[] = [
    {
      isDirect: false,
      totalDepartureSeconds: 16 * 3600 + 5 * 60,
      totalArrivalSeconds: 16 * 3600 + 40 * 60,
      legs: [
        {
          line: "A",
          routeExternalId: "r-A",
          mode: "BUS",
          boardNormalizedName: "start",
          alightNormalizedName: "basen górniczy",
          departureSeconds: 16 * 3600 + 5 * 60,
          arrivalSeconds: 16 * 3600 + 14 * 60,
        },
        {
          line: "73",
          routeExternalId: "r-73",
          mode: "BUS",
          boardNormalizedName: "basen górniczy",
          alightNormalizedName: "cel",
          departureSeconds: 16 * 3600 + 30 * 60,
          arrivalSeconds: 16 * 3600 + 40 * 60,
        },
      ],
    },
  ];

  const resA = filterRelevantCancelledTrips({
    encountered: [cancelled73],
    journeys: journeysWith73,
    originStopIndices: new Set([1]),
    destStopIndices: new Set([99]),
    windowStartSec: 16 * 3600,
    windowEndSec: 17 * 3600,
  });
  assert.equal(resA.length, 1);
  assert.equal(resA[0].line, "73");
  assert.equal(resA[0].stopName, "Basen Górniczy");

  // Przypadek B: jedyne 73 przepadło, przeżyła tylko wolniejsza przesiadka B + 68
  const journeysOnlyB68: RelevantJourneyRef[] = [
    {
      isDirect: false,
      totalDepartureSeconds: 16 * 3600 + 5 * 60,
      totalArrivalSeconds: 16 * 3600 + 34 * 60,
      legs: [
        {
          line: "B",
          routeExternalId: "r-B",
          mode: "BUS",
          boardNormalizedName: "start",
          alightNormalizedName: "węzeł",
          departureSeconds: 16 * 3600 + 5 * 60,
          arrivalSeconds: 16 * 3600 + 18 * 60,
        },
        {
          line: "68",
          routeExternalId: "r-68",
          mode: "BUS",
          boardNormalizedName: "węzeł",
          alightNormalizedName: "cel",
          departureSeconds: 16 * 3600 + 22 * 60,
          arrivalSeconds: 16 * 3600 + 34 * 60,
        },
      ],
    },
  ];

  const resB = filterRelevantCancelledTrips({
    encountered: [cancelled73],
    journeys: journeysOnlyB68,
    originStopIndices: new Set([1]),
    destStopIndices: new Set([99]),
    round1ReachedStops: new Map([[50, 16 * 3600 + 14 * 60]]),
    windowStartSec: 16 * 3600,
    windowEndSec: 17 * 3600,
  });
  assert.equal(resB.length, 1);
  assert.equal(resB[0].line, "73");
});

test("dla pociągów pokazuje odwołany pociąg w tej samej relacji, a odrzuca inne kierunki z tego samego dworca", () => {
  const encountered: EncounteredCancelledTrip[] = [
    {
      tripExternalId: "rail-stargard",
      routeExternalId: "r-R",
      line: "R",
      mode: "TRAIN",
      direction: "R 88421 Stargard",
      stops: [
        makeStop(100, "Szczecin Główny", 16 * 60 + 12),
        makeStop(101, "Szczecin Dąbie", 16 * 60 + 26),
        makeStop(102, "Stargard", 16 * 60 + 48),
      ],
    },
    {
      tripExternalId: "rail-gryfino",
      routeExternalId: "r-R",
      line: "R",
      mode: "TRAIN",
      direction: "R 88100 Gryfino",
      stops: [
        makeStop(100, "Szczecin Główny", 16 * 60 + 15),
        makeStop(200, "Gryfino", 16 * 60 + 41),
      ],
    },
  ];

  const journeys: RelevantJourneyRef[] = [
    {
      isDirect: true,
      totalDepartureSeconds: 16 * 3600 + 35 * 60,
      totalArrivalSeconds: 17 * 3600 + 5 * 60,
      legs: [
        {
          line: "IC",
          routeExternalId: "r-IC",
          mode: "TRAIN",
          boardNormalizedName: "szczecin główny",
          alightNormalizedName: "stargard",
          departureSeconds: 16 * 3600 + 35 * 60,
          arrivalSeconds: 17 * 3600 + 5 * 60,
        },
      ],
    },
  ];

  const filtered = filterRelevantCancelledTrips({
    encountered,
    journeys,
    originStopIndices: new Set([100]),
    destStopIndices: new Set([102]),
    windowStartSec: 16 * 3600,
    windowEndSec: 18 * 3600,
  });

  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].tripExternalId, "rail-stargard");
  assert.equal(filtered[0].stopName, "Szczecin Główny");
  assert.equal(filtered[0].departureTime, "16:12");
});

function directJourneyB(): RelevantJourneyRef[] {
  return [
    {
      isDirect: true,
      totalDepartureSeconds: 16 * 3600,
      totalArrivalSeconds: 16 * 3600 + 17 * 60,
      legs: [
        {
          line: "B",
          routeExternalId: "r-B",
          mode: "BUS",
          boardNormalizedName: "a",
          alightNormalizedName: "c",
          departureSeconds: 16 * 3600,
          arrivalSeconds: 16 * 3600 + 17 * 60,
        },
      ],
    },
  ];
}

function tripWithSkip(opts: { fullyCancelled: boolean; skipped: number[] }): EncounteredCancelledTrip {
  const stops = [makeStop(1, "A", 16 * 60 + 5), makeStop(2, "B", 16 * 60 + 10), makeStop(3, "C", 16 * 60 + 20)];
  return {
    tripExternalId: "t-skip",
    routeExternalId: "r-B",
    line: "B",
    mode: "BUS",
    direction: "C",
    fullyCancelled: opts.fullyCancelled,
    stops: stops.map((s) => ({ ...s, skipped: opts.skipped.includes(s.stopIdx) })),
  };
}

const baseParams = {
  originStopIndices: new Set([1]),
  destStopIndices: new Set([3]),
  windowStartSec: 16 * 3600,
  windowEndSec: 17 * 3600,
};

test("objazd: pominięty tylko przystanek pośredni NIE jest odwołaniem", () => {
  const result = filterRelevantCancelledTrips({
    ...baseParams,
    encountered: [tripWithSkip({ fullyCancelled: false, skipped: [2] })],
    journeys: directJourneyB(),
  });
  assert.equal(result.length, 0);
});

test("objazd: pominięty przystanek wsiadania/wysiadania jest odwołaniem", () => {
  for (const skipped of [[1], [3]]) {
    const result = filterRelevantCancelledTrips({
      ...baseParams,
      encountered: [tripWithSkip({ fullyCancelled: false, skipped })],
      journeys: directJourneyB(),
    });
    assert.equal(result.length, 1, `skipped=${skipped}`);
  }
});

test("pełne odwołanie zawsze jest pokazywane", () => {
  const result = filterRelevantCancelledTrips({
    ...baseParams,
    encountered: [tripWithSkip({ fullyCancelled: true, skipped: [] })],
    journeys: directJourneyB(),
  });
  assert.equal(result.length, 1);
});

test("wyklucza kursy, które są w zwróconych wynikach", () => {
  const result = filterRelevantCancelledTrips({
    ...baseParams,
    encountered: [tripWithSkip({ fullyCancelled: true, skipped: [] })],
    journeys: directJourneyB(),
    excludeTripIds: new Set(["t-skip"]),
  });
  assert.equal(result.length, 0);
});

test("reguła 3: dopasowuje dowolny z kilku czasów dotarcia (nie tylko najwcześniejszy)", () => {
  const trip: EncounteredCancelledTrip = {
    tripExternalId: "t-73",
    routeExternalId: "r-73",
    line: "73",
    mode: "BUS",
    direction: "Cel",
    fullyCancelled: true,
    stops: [makeStop(20, "Przesiadka", 16 * 60 + 40), makeStop(3, "Cel", 16 * 60 + 55)],
  };
  const common = {
    encountered: [trip],
    journeys: [] as RelevantJourneyRef[],
    originStopIndices: new Set([1]),
    destStopIndices: new Set([3]),
    windowStartSec: 16 * 3600,
    windowEndSec: 17 * 3600,
  };
  // Najwcześniejsze dotarcie (16:00) to 40 min przed odjazdem — poza oknem 1–25 min
  const onlyEarliest = filterRelevantCancelledTrips({
    ...common,
    round1ReachedStops: new Map([[20, 16 * 3600]]),
  });
  assert.equal(onlyEarliest.length, 0);
  // Drugie dotarcie (16:30) mieści się w oknie
  const multi = filterRelevantCancelledTrips({
    ...common,
    round1ReachedStops: new Map([[20, [16 * 3600, 16 * 3600 + 30 * 60]]]),
  });
  assert.equal(multi.length, 1);
});
