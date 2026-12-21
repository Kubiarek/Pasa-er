import assert from "node:assert/strict";
import test from "node:test";

import {
  computeTimetableSlice,
  hasIntermediateStopLoop,
  isNightHourSeconds,
  isRailBacktrackTransfer,
  raceWithBudget,
  sliceCoversRange,
} from "../src/lib/zditm/raptor-slice";

test("isNightHourSeconds rozpoznaje godziny nocne 22:30–05:30", () => {
  assert.equal(isNightHourSeconds(2 * 3600 + 58 * 60), true);
  assert.equal(isNightHourSeconds(5 * 3600 + 29 * 60), true);
  assert.equal(isNightHourSeconds(5 * 3600 + 30 * 60), false);
  assert.equal(isNightHourSeconds(14 * 3600), false);
  assert.equal(isNightHourSeconds(22 * 3600 + 29 * 60), false);
  assert.equal(isNightHourSeconds(22 * 3600 + 30 * 60), true);
  assert.equal(isNightHourSeconds(-30 * 60), true);
});

test("computeTimetableSlice w dzień (14:00) pomija zbędne zapytania do poprzedniej i następnej doby", () => {
  const slice = computeTimetableSlice({
    anchorSec: 14 * 3600,
    reqMinSec: 13 * 3600,
    reqMaxSec: 19 * 3600,
  });
  assert.equal(slice.needPrevDay, false);
  assert.equal(slice.needNextDay, false);
  assert.equal(sliceCoversRange(slice, 13 * 3600, 19 * 3600), true);
  assert.ok(slice.sliceStartSec <= 10 * 3600);
  assert.ok(slice.sliceEndSec >= 22 * 3600);
});

test("computeTimetableSlice w nocy (02:58) dołącza wczorajsze kursy nocne, ale pomija jutro", () => {
  const anchor = 2 * 3600 + 58 * 60;
  const slice = computeTimetableSlice({
    anchorSec: anchor,
    reqMinSec: anchor - 3600,
    reqMaxSec: anchor + 5 * 3600,
  });
  assert.equal(slice.needPrevDay, true);
  assert.equal(slice.needNextDay, false);
  assert.ok(slice.prevMinRawSec >= 20 * 3600 && slice.prevMinRawSec <= 23 * 3600);
  assert.equal(sliceCoversRange(slice, anchor - 3600, anchor + 8 * 3600), true);
});

test("computeTimetableSlice późnym wieczorem (23:00) dołącza wczesnonocne kursy następnej doby", () => {
  const anchor = 23 * 3600;
  const slice = computeTimetableSlice({
    anchorSec: anchor,
    reqMinSec: 22 * 3600,
    reqMaxSec: 27 * 3600,
  });
  assert.equal(slice.needPrevDay, false);
  assert.equal(slice.needNextDay, true);
  assert.ok(slice.nextMaxRawSec >= 2 * 3600 && slice.nextMaxRawSec <= 8 * 3600);
});

test("raceWithBudget zwraca szybki wynik albo fallback przy przekroczeniu budżetu / błędzie", async () => {
  const fast = await raceWithBudget(Promise.resolve("fresh"), 200, "stale");
  assert.equal(fast, "fresh");

  const slow = await raceWithBudget(
    new Promise<string>((resolve) => setTimeout(() => resolve("late"), 120)),
    20,
    "stale",
  );
  assert.equal(slow, "stale");

  const errored = await raceWithBudget(Promise.reject(new Error("boom")), 200, "stale");
  assert.equal(errored, "stale");
});

test("hasIntermediateStopLoop wykrywa pętle przez wcześniej odwiedzone stacje, a przepuszcza normalne przesiadki", () => {
  // Absurd: Zdroje -> Stargard -> Szczecin Gł. -> [Zdroje, Dąbie, Stargard] -> Kolin
  assert.equal(
    hasIntermediateStopLoop([
      ["szczecin zdroje", "szczecin dabie", "reptowo", "stargard"],
      ["stargard", "szczecin dabie", "szczecin glowny"],
      ["szczecin glowny", "szczecin zdroje", "szczecin dabie", "stargard", "kolin"],
    ]),
    true,
  );

  // Absurd: Stargard -> [Dąbie] -> Główny -> Dąbie -> Goleniów
  assert.equal(
    hasIntermediateStopLoop([
      ["stargard", "reptowo", "szczecin dabie", "szczecin glowny"],
      ["szczecin glowny", "szczecin dabie"],
      ["szczecin dabie", "szczecin zalom", "goleniow"],
    ]),
    true,
  );

  // Legalna przesiadka do przodu: Gryfino -> Główny -> Dąbie -> Goleniów
  assert.equal(
    hasIntermediateStopLoop([
      ["gryfino", "szczecin podjuchy", "szczecin glowny"],
      ["szczecin glowny", "szczecin dabie"],
      ["szczecin dabie", "szczecin zalom", "goleniow"],
    ]),
    false,
  );

  // Pojedynczy odcinek nigdy nie jest pętlą przesiadkową
  assert.equal(hasIntermediateStopLoop([["szczecin zdroje", "szczecin dabie", "stargard", "kolin"]]), false);
});

test("isRailBacktrackTransfer odrzuca zawrotki ~180°, a przepuszcza normalne przesiadki węzłowe", () => {
  const ZDROJE = { lat: 53.3886, lon: 14.6143 };
  const DABIE = { lat: 53.3941, lon: 14.6756 };
  const GLOWNY = { lat: 53.4186, lon: 14.5503 };
  const STARGARD = { lat: 53.3379, lon: 15.0394 };
  const KOLIN = { lat: 53.2614, lon: 15.1345 };
  const CHOSZCZNO = { lat: 53.1714, lon: 15.4176 };
  const GOLENIOW = { lat: 53.5625, lon: 14.8282 };
  const GRYFINO = { lat: 53.2528, lon: 14.4926 };
  const NOWOGARD = { lat: 53.6669, lon: 15.1112 };

  // Overshoot + zawrót: Dąbie -> Choszczno, potem powrót Choszczno -> Kolin (~180°)
  assert.equal(
    isRailBacktrackTransfer(
      { fromLat: DABIE.lat, fromLon: DABIE.lon, toLat: CHOSZCZNO.lat, toLon: CHOSZCZNO.lon },
      { fromLat: CHOSZCZNO.lat, fromLon: CHOSZCZNO.lon, toLat: KOLIN.lat, toLon: KOLIN.lon },
    ),
    true,
  );

  // Zawrót: Zdroje -> Dąbie, potem powrót Dąbie -> Szczecin Główny
  assert.equal(
    isRailBacktrackTransfer(
      { fromLat: ZDROJE.lat, fromLon: ZDROJE.lon, toLat: DABIE.lat, toLon: DABIE.lon },
      { fromLat: DABIE.lat, fromLon: DABIE.lon, toLat: GLOWNY.lat, toLon: GLOWNY.lon },
    ),
    true,
  );

  // Legalne przesiadki na węzłach regionu:
  assert.equal(
    isRailBacktrackTransfer(
      { fromLat: GRYFINO.lat, fromLon: GRYFINO.lon, toLat: GLOWNY.lat, toLon: GLOWNY.lon },
      { fromLat: GLOWNY.lat, fromLon: GLOWNY.lon, toLat: STARGARD.lat, toLon: STARGARD.lon },
    ),
    false,
  );
  assert.equal(
    isRailBacktrackTransfer(
      { fromLat: STARGARD.lat, fromLon: STARGARD.lon, toLat: DABIE.lat, toLon: DABIE.lon },
      { fromLat: DABIE.lat, fromLon: DABIE.lon, toLat: GOLENIOW.lat, toLon: GOLENIOW.lon },
    ),
    false,
  );
  assert.equal(
    isRailBacktrackTransfer(
      { fromLat: NOWOGARD.lat, fromLon: NOWOGARD.lon, toLat: DABIE.lat, toLon: DABIE.lon },
      { fromLat: DABIE.lat, fromLon: DABIE.lon, toLat: STARGARD.lat, toLon: STARGARD.lon },
    ),
    false,
  );
});
