import assert from "node:assert/strict";
import test from "node:test";

import {
  computeTimetableSlice,
  isNightHourSeconds,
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
