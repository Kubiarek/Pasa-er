import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { normalizeSearchText } from "../src/lib/format";
import { lineColorHex } from "../src/lib/line-style";
import {
  classifyRailTrain,
  formatStopPlatformLabel,
  isGermanBorderName,
  isInRailRegion,
  parseRailHeadsign,
} from "../src/lib/rail/config";
import {
  computeTrainPosition,
  interpolateAlongTrack,
  type TimedTrainStop,
} from "../src/lib/rail/live-position";
import { getRailTripRealtimeUpdate } from "../src/lib/rail/realtime-lookup";
import type { RailShapeLatLng } from "../src/lib/rail/shapes";
import { resolveStopRealtime, type RealtimeTripUpdate } from "../src/lib/zditm/realtime";
import { formatGtfsTime, parseClockTime, warsawClock, warsawMidnightUnix } from "../src/lib/zditm/service-date";

function makeStops(): TimedTrainStop[] {
  return [
    {
      stopName: "Szczecin Główny",
      lat: 53.4189,
      lon: 14.5503,
      effArr: 10 * 3600,
      effDep: 10 * 3600,
      delaySec: 0,
      cancelled: false,
    },
    {
      stopName: "Szczecin Dąbie",
      lat: 53.3944,
      lon: 14.6775,
      effArr: 10 * 3600 + 600,
      effDep: 10 * 3600 + 660,
      delaySec: 120,
      cancelled: false,
    },
    {
      stopName: "Stargard",
      lat: 53.3367,
      lon: 15.0355,
      effArr: 10 * 3600 + 1800,
      effDep: 10 * 3600 + 1800,
      delaySec: 120,
      cancelled: false,
    },
  ];
}

describe("computeTrainPosition & interpolateAlongTrack", () => {
  it("places train at origin during pre-departure boarding window", () => {
    const stops = makeStops();
    const pos = computeTrainPosition(stops, 10 * 3600 - 300);
    assert.ok(pos);
    assert.equal(pos.status, "boarding");
    assert.equal(pos.previousStop, "Szczecin Główny");
    assert.equal(pos.nextStop, "Szczecin Dąbie");
    assert.equal(pos.stopsRemaining, 2);
    assert.equal(pos.progressPct, 0);
    assert.equal(pos.lat, Number(stops[0].lat.toFixed(5)));
  });

  it("keeps train at FINAL station during post-arrival grace window instead of teleporting to origin", () => {
    const stops = makeStops();
    // 60 seconds after arrival at Stargard (within default 120s post-arrival grace window)
    const pos = computeTrainPosition(stops, 10 * 3600 + 1860);
    assert.ok(pos);
    assert.equal(pos.status, "boarding");
    assert.equal(pos.previousStop, "Szczecin Dąbie");
    assert.equal(pos.nextStop, "Stargard");
    assert.equal(pos.stopsRemaining, 0);
    assert.equal(pos.progressPct, 100);
    assert.equal(pos.lat, Number(stops[2].lat.toFixed(5)));
    assert.equal(pos.lon, Number(stops[2].lon.toFixed(5)));
  });

  it("returns null outside pre-departure and post-arrival grace windows", () => {
    const stops = makeStops();
    assert.equal(computeTrainPosition(stops, 10 * 3600 - 15 * 60), null);
    assert.equal(computeTrainPosition(stops, 10 * 3600 + 1800 + 180), null);
  });

  it("handles intermediate dwell and in-transit snapping along track shape", () => {
    const stops = makeStops();
    const shape: RailShapeLatLng[] = [
      [53.4189, 14.5503],
      [53.406, 14.614],
      [53.3944, 14.6775],
      [53.365, 14.855],
      [53.3367, 15.0355],
    ];

    // Halfway between Szczecin Główny and Szczecin Dąbie
    const running = computeTrainPosition(stops, 10 * 3600 + 300, shape);
    assert.ok(running);
    assert.equal(running.status, "running");
    assert.equal(running.snappedToTrack, true);
    assert.equal(running.previousStop, "Szczecin Główny");
    assert.equal(running.nextStop, "Szczecin Dąbie");
    assert.equal(running.stopsRemaining, 2);

    // Dwelling at Szczecin Dąbie (between 10:10 and 10:11)
    const dwell = computeTrainPosition(stops, 10 * 3600 + 630, shape);
    assert.ok(dwell);
    assert.equal(dwell.status, "boarding");
    assert.equal(dwell.previousStop, "Szczecin Dąbie");
    assert.equal(dwell.nextStop, "Stargard");
    assert.equal(dwell.stopsRemaining, 1);
  });

  it("filters individually cancelled (SKIPPED) stops and drops fully cancelled trains", () => {
    const stops = makeStops();
    stops[1].cancelled = true;
    const pos = computeTrainPosition(stops, 10 * 3600 + 900);
    assert.ok(pos);
    assert.equal(pos.stopsTotal, 2);
    assert.equal(pos.previousStop, "Szczecin Główny");
    assert.equal(pos.nextStop, "Stargard");

    stops[2].cancelled = true;
    assert.equal(computeTrainPosition(stops, 10 * 3600 + 900), null);
  });

  it("normalizes non-monotonic GTFS-RT delays without gaps or backwards jumps", () => {
    const stops = makeStops();
    // Simulate inconsistent GTFS-RT: stop 1 delayed past stop 2 arrival
    stops[1].effArr = 10 * 3600 + 2100;
    stops[1].effDep = 10 * 3600 + 2160;
    stops[2].effArr = 10 * 3600 + 1800;
    stops[2].effDep = 10 * 3600 + 1800;

    const pos = computeTrainPosition(stops, 10 * 3600 + 2130);
    assert.ok(pos);
    assert.equal(pos.previousStop, "Szczecin Dąbie");
    assert.equal(pos.nextStop, "Stargard");
  });

  it("guards against absurd detours (>5x straight line) in interpolateAlongTrack", () => {
    const aLat = 53.4189;
    const aLon = 14.5503;
    const bLat = 53.3944;
    const bLon = 14.6775;
    const hugeDetourShape: RailShapeLatLng[] = [
      [aLat, aLon],
      [54.2, 16.0],
      [52.9, 16.1],
      [bLat, bLon],
    ];
    const res = interpolateAlongTrack(hugeDetourShape, aLat, aLon, bLat, bLon, 0.5);
    assert.equal(res.snapped, false);
    assert.ok(Math.abs(res.lat - (aLat + bLat) / 2) < 1e-6);
    assert.ok(Math.abs(res.lon - (aLon + bLon) / 2) < 1e-6);
  });
});

describe("getRailTripRealtimeUpdate & resolveStopRealtime", () => {
  const makeUpdate = (delaySeconds: number, startDate: string | null): RealtimeTripUpdate => ({
    cancelled: false,
    tripDelaySeconds: delaySeconds,
    startDate,
    stopsBySequence: new Map([
      [
        1,
        {
          sequence: 1,
          delaySeconds: null,
          actualArrivalUnix: 1_700_000_120,
          actualDepartureUnix: 1_700_000_300,
          cancelled: false,
        },
      ],
    ]),
    sortedStops: [
      {
        sequence: 1,
        delaySeconds: null,
        actualArrivalUnix: 1_700_000_120,
        actualDepartureUnix: 1_700_000_300,
        cancelled: false,
      },
    ],
  });

  it("matches exact service date and prevents cross-day delay bleed", () => {
    const yesterday = makeUpdate(900, "20261212");
    const today = makeUpdate(60, "20261213");
    const updates = new Map<string, RealtimeTripUpdate>([
      ["IC_8100:20261212", yesterday],
      ["IC_8100:20261213", today],
    ]);

    assert.equal(getRailTripRealtimeUpdate(updates, "IC_8100", "20261213"), today);
    assert.equal(getRailTripRealtimeUpdate(updates, "IC_8100", "20261212"), yesterday);
    assert.equal(getRailTripRealtimeUpdate(updates, "IC_8100", "20261214"), undefined);

    // Even if stored untagged with startDate of yesterday, must not bleed to today
    const untaggedWrongDay = new Map<string, RealtimeTripUpdate>([["IC_8100", yesterday]]);
    assert.equal(getRailTripRealtimeUpdate(untaggedWrongDay, "IC_8100", "20261213"), undefined);

    // Untagged without startDate is allowed as fallback
    const untaggedNoDate = makeUpdate(180, null);
    const fallbackMap = new Map<string, RealtimeTripUpdate>([["IC_8100", untaggedNoDate]]);
    assert.equal(getRailTripRealtimeUpdate(fallbackMap, "IC_8100", "20261213"), untaggedNoDate);
  });

  it("separates arrival vs departure unix timestamps in resolveStopRealtime", () => {
    const update = makeUpdate(0, "20261213");
    const schedUnix = 1_700_000_000;
    const arr = resolveStopRealtime(update, 1, schedUnix, "arrival");
    const dep = resolveStopRealtime(update, 1, schedUnix, "departure");
    assert.equal(arr.delaySeconds, 120);
    assert.equal(dep.delaySeconds, 300);
  });

  it("keeps separate arrivalDelaySeconds vs departureDelaySeconds and propagates departure delay downstream", () => {
    const stop1 = {
      sequence: 1,
      delaySeconds: 240,
      arrivalDelaySeconds: 480,
      departureDelaySeconds: 240,
      cancelled: false,
    };
    const update: RealtimeTripUpdate = {
      cancelled: false,
      tripDelaySeconds: 600,
      startDate: "20261215",
      stopsBySequence: new Map([[1, stop1]]),
      sortedStops: [stop1],
    };
    assert.equal(resolveStopRealtime(update, 1, undefined, "arrival").delaySeconds, 480);
    assert.equal(resolveStopRealtime(update, 1, undefined, "departure").delaySeconds, 240);
    // Downstream station without its own StopTimeUpdate inherits the actual departure delay (240s, not tripDelay 600s)
    assert.equal(resolveStopRealtime(update, 3, undefined, "arrival").delaySeconds, 240);
  });
});

describe("warsawMidnightUnix & DST handling", () => {
  it("satisfies GTFS noon - 12h rule across CET, CEST, and both DST transition Sundays", () => {
    const testDates = [
      "2026-01-15", // Winter CET (UTC+1)
      "2026-03-29", // Spring forward DST Sunday (02:00 -> 03:00, noon is CEST UTC+2)
      "2026-07-15", // Summer CEST (UTC+2)
      "2026-10-25", // Autumn fall back DST Sunday (03:00 -> 02:00, noon is CET UTC+1)
    ];

    for (const dateKey of testDates) {
      const midnightUnix = warsawMidnightUnix(dateKey);
      const noonDate = new Date((midnightUnix + 12 * 3600) * 1000);
      const clock = warsawClock(noonDate);
      assert.equal(clock.dateKey, dateKey, `dateKey mismatch on ${dateKey}`);
      assert.equal(clock.secondsSinceMidnight, 12 * 3600, `noon mismatch on ${dateKey}`);
    }
  });

  it("formats overnight GTFS times and rejects invalid clock strings", () => {
    assert.equal(formatGtfsTime(25 * 3600 + 15 * 60), "01:15");
    assert.equal(formatGtfsTime(-120), "23:58");
    assert.equal(parseClockTime("00:05"), 300);
    assert.equal(parseClockTime("24:05"), null);
  });
});

describe("rail config, border detection, normalization, and color consistency", () => {
  it("includes Pasewalk and Angermünde inside regionBbox", () => {
    assert.equal(isInRailRegion(53.505, 13.988), true, "Pasewalk should be inside bbox");
    assert.equal(isInRailRegion(53.015, 13.996), true, "Angermünde should be inside bbox");
    assert.equal(isInRailRegion(53.4189, 14.5503), true, "Szczecin Główny should be inside bbox");
    assert.equal(isInRailRegion(52.2297, 21.0122), false, "Warszawa should be outside bbox");
  });

  it("detects Unicode German border station names cleanly", () => {
    assert.equal(isGermanBorderName("Löcknitz"), true);
    assert.equal(isGermanBorderName("Angermünde"), true);
    assert.equal(isGermanBorderName("Lübeck Hbf"), true);
    assert.equal(isGermanBorderName("Ueckermünde Stadthafen"), true);
    assert.equal(isGermanBorderName("Szczecin Główny"), false);
  });

  it("normalizes Polish and German diacritics for search", () => {
    assert.equal(normalizeSearchText("Świnoujście"), "swinoujscie");
    assert.equal(normalizeSearchText("Szczecin Główny"), "szczecin glowny");
    assert.equal(normalizeSearchText("Kołobrzeg"), "kolobrzeg");
    assert.equal(normalizeSearchText("Löcknitz"), "locknitz");
    assert.equal(normalizeSearchText("Groß Zicker"), "gross zicker");
  });

  it("parses headsigns and formats platform labels consistently", () => {
    assert.deepEqual(parseRailHeadsign("Warszawa Wschodnia · Bolesław Prus [EIC 8100]"), {
      destination: "Warszawa Wschodnia",
      trainName: "Bolesław Prus",
      trainCode: "EIC 8100",
    });
    assert.equal(formatStopPlatformLabel("rail:12345_RAIL_2_4"), "peron 2 t. 4");
    assert.equal(formatStopPlatformLabel("rail:12345_FALLBACK"), null);
    assert.equal(formatStopPlatformLabel("80211"), "stan. 80211");
  });

  it("keeps rail category colors unified between classifyRailTrain and lineColorHex", () => {
    assert.equal(classifyRailTrain("S1").colorHex, lineColorHex("S1", "TRAIN"));
    assert.equal(classifyRailTrain("IC").colorHex, lineColorHex("IC", "TRAIN"));
    assert.equal(classifyRailTrain("EN").colorHex, lineColorHex("EN", "TRAIN"));
    assert.equal(classifyRailTrain("REG").colorHex, lineColorHex("REG", "TRAIN"));
    assert.equal(classifyRailTrain("ZKA").colorHex, lineColorHex("ZKA", "TRAIN"));
    assert.equal(classifyRailTrain("REG", "Szczecin", ["Szczecin Główny", "Pasewalk"]).category, "crossborder-de");
  });
});
