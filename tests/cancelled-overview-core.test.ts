import assert from "node:assert/strict";
import test from "node:test";

import {
  capCancelledIds,
  createOverviewResolver,
  isTripStillRelevant,
  railDayShift,
  sortAndLimitOverview,
} from "../src/lib/zditm/cancelled-overview-core";

test("wczorajszy kurs kolejowy przed 3:00 jest aktualny po przesunięciu doby", () => {
  // Teraz 01:00; pociąg wczorajszy kończy się o 24:30 (88 200 s)
  const now = 1 * 3600;
  assert.equal(isTripStillRelevant({ lastArrivalSeconds: 24 * 3600 + 30 * 60, nowSecondsSinceMidnight: now, dayShift: 1 }), true);
  // Kurs wczorajszy zakończony o 20:00 jest już nieaktualny (po przesunięciu doby)
  assert.equal(isTripStillRelevant({ lastArrivalSeconds: 20 * 3600, nowSecondsSinceMidnight: now, dayShift: 1 }), false);
  // Bez przesunięcia taki kurs byłby błędnie uznany za aktualny (regresja, którą naprawiamy)
  assert.equal(isTripStillRelevant({ lastArrivalSeconds: 20 * 3600, nowSecondsSinceMidnight: now, dayShift: 0 }), true);
  assert.equal(isTripStillRelevant({ lastArrivalSeconds: 3600 + 10 * 60, nowSecondsSinceMidnight: now }), true);
});

test("railDayShift rozpoznaje wczorajszą datę startu", () => {
  assert.equal(railDayShift("20261216", "20261217"), 1);
  assert.equal(railDayShift("20261217", "20261217"), 0);
  assert.equal(railDayShift(null, "20261217"), 0);
});

test("sortowanie jest deterministyczne i limit ucina po posortowaniu", () => {
  const mk = (id: string, line: string, dep: number) => ({ tripExternalId: id, line, departureSeconds: dep });
  const items = [mk("c", "10", 100), mk("a", "2", 100), mk("b", "2", 50), mk("d", "1", 200)];
  const forward = sortAndLimitOverview(items, 3).map((i) => i.tripExternalId);
  const reversed = sortAndLimitOverview([...items].reverse(), 3).map((i) => i.tripExternalId);
  assert.deepEqual(forward, ["b", "a", "c"]);
  assert.deepEqual(reversed, forward);
});

test("capCancelledIds: pełne odwołania mają pierwszeństwo, kolejność deterministyczna", () => {
  const entries: Array<[string, { partial: boolean }]> = [
    ["z", { partial: true }],
    ["b", { partial: false }],
    ["a", { partial: false }],
    ["c", { partial: true }],
  ];
  assert.deepEqual([...capCancelledIds(entries, 3).keys()], ["a", "b", "c"]);
});

test("resolver: błąd źródła zwraca fallback i cache'uje wynik na krótko", async () => {
  let t = 0;
  let calls = 0;
  const resolver = createOverviewResolver<number>(
    async () => {
      calls += 1;
      throw new Error("feed down");
    },
    { ttlMs: 30_000, errorTtlMs: 15_000, now: () => t },
  );
  assert.deepEqual(await resolver.get(), []);
  assert.deepEqual(await resolver.get(), []);
  assert.equal(calls, 1);
  t = 16_000;
  await resolver.get();
  assert.equal(calls, 2);
});

test("resolver: po błędzie zwraca ostatnie poprawne dane", async () => {
  let t = 0;
  let fail = false;
  const resolver = createOverviewResolver<number>(
    async () => {
      if (fail) throw new Error("x");
      return [1, 2];
    },
    { ttlMs: 10, errorTtlMs: 5, now: () => t },
  );
  assert.deepEqual(await resolver.get(), [1, 2]);
  fail = true;
  t = 20;
  assert.deepEqual(await resolver.get(), [1, 2]);
  assert.deepEqual(resolver.peek(), [1, 2]);
});
