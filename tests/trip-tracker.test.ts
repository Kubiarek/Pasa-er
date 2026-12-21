import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { DetailJourney } from "../src/components/journey-details-modal";
import {
  canStartActiveTripNow,
  computeJourneyEpochMs,
  computeTripExpiryEpochMs,
  computeTripLiveProgress,
  DEFAULT_POST_ARRIVAL_GRACE_MINUTES,
  isTripExpired,
  sanitizeSavedJourney,
} from "../src/lib/trip-tracker";

const MIN = 60_000;

function makeSampleJourney(): DetailJourney {
  return {
    serviceDate: "2026-12-15",
    totalDurationMinutes: 29,
    totalDepartureSeconds: 14 * 3600 + 23 * 60,
    totalArrivalSeconds: 14 * 3600 + 52 * 60,
    isFastest: false,
    isDirect: true,
    hasTightTransfer: false,
    arriveLateByMinutes: 3,
    arriveBeforeMinutes: 0,
    lowArriveMargin: true,
    earlierByMinutes: 4,
    alerts: [],
    legs: [
      {
        line: "B",
        routeExternalId: "route-b",
        tripExternalId: "trip-b-1423",
        mode: "BUS",
        direction: "Osiedle Słoneczne",
        board: {
          id: "stop-123",
          externalId: "123",
          name: "Rondo Ułanów",
          walkMinutes: 0,
          walkMeters: 0,
        },
        alight: {
          id: "stop-456",
          externalId: "456",
          name: "Staw Brodowski",
          walkMinutes: 0,
          walkMeters: 0,
        },
        scheduledDepartureSeconds: 14 * 3600 + 23 * 60,
        scheduledArrivalSeconds: 14 * 3600 + 52 * 60,
        departureSeconds: 14 * 3600 + 23 * 60,
        arrivalSeconds: 14 * 3600 + 52 * 60,
        delayMinutes: null,
        realtimeApplied: false,
        stopsCount: 10,
      },
    ],
  };
}

describe("sanitizeSavedJourney", () => {
  it("strips search-relative arriveLateByMinutes, arriveBeforeMinutes, lowArriveMargin, and earlierByMinutes", () => {
    const cleaned = sanitizeSavedJourney(makeSampleJourney());
    assert.equal(cleaned.arriveLateByMinutes, undefined);
    assert.equal(cleaned.arriveBeforeMinutes, undefined);
    assert.equal(cleaned.lowArriveMargin, undefined);
    assert.equal(cleaned.earlierByMinutes, undefined);
    assert.equal(cleaned.totalDurationMinutes, 29);
    assert.equal(cleaned.legs.length, 1);
    assert.equal(cleaned.legs[0].line, "B");
  });
});

describe("automatic trip expiry & final-leg live delay extension", () => {
  const arrivalMs = Date.UTC(2026, 11, 15, 13, 52, 0);

  it("defaults to 30 min post-arrival grace when there is no delay or a small delay", () => {
    assert.equal(DEFAULT_POST_ARRIVAL_GRACE_MINUTES, 30);
    assert.equal(computeTripExpiryEpochMs(arrivalMs), arrivalMs + 30 * MIN);
    assert.equal(computeTripExpiryEpochMs(arrivalMs, null), arrivalMs + 30 * MIN);
    assert.equal(computeTripExpiryEpochMs(arrivalMs, -120), arrivalMs + 30 * MIN);
    assert.equal(computeTripExpiryEpochMs(arrivalMs, 15 * 60), arrivalMs + 30 * MIN);
    assert.equal(computeTripExpiryEpochMs(arrivalMs, 25 * 60), arrivalMs + 30 * MIN);
  });

  it("extends expiry beyond 30 min when final leg has a larger live delay (+5 min tail, capped at 6h)", () => {
    assert.equal(computeTripExpiryEpochMs(arrivalMs, 45 * 60), arrivalMs + 50 * MIN);
    assert.equal(computeTripExpiryEpochMs(arrivalMs, 20 * 3600), arrivalMs + (6 * 60 + 5) * MIN);
  });

  it("evaluates isTripExpired accurately with and without recorded final delay", () => {
    assert.equal(isTripExpired({ arrivalEpochMs: arrivalMs }, arrivalMs + 29 * MIN), false);
    assert.equal(isTripExpired({ arrivalEpochMs: arrivalMs }, arrivalMs + 31 * MIN), true);

    const delayedTrip = { arrivalEpochMs: arrivalMs, lastKnownFinalDelaySeconds: 45 * 60 };
    assert.equal(isTripExpired(delayedTrip, arrivalMs + 40 * MIN), false);
    assert.equal(isTripExpired(delayedTrip, arrivalMs + 49 * MIN), false);
    assert.equal(isTripExpired(delayedTrip, arrivalMs + 51 * MIN), true);
  });

  it("keeps canStartActiveTripNow and computeTripLiveProgress active during large final-leg delays", () => {
    const journey = sanitizeSavedJourney(makeSampleJourney());
    const depMs = computeJourneyEpochMs(journey.serviceDate, journey.totalDepartureSeconds);
    const arrMs = computeJourneyEpochMs(journey.serviceDate, journey.totalArrivalSeconds);
    const twentyMinPastArr = arrMs + 20 * MIN;

    const withoutDelay = canStartActiveTripNow(journey, twentyMinPastArr);
    assert.equal(withoutDelay.allowed, false);
    if (!withoutDelay.allowed) assert.equal(withoutDelay.reason, "expired");

    const withDelay = canStartActiveTripNow(journey, twentyMinPastArr, 40 * 60);
    assert.equal(withDelay.allowed, true);
    if (withDelay.allowed) assert.equal(withDelay.inProgress, true);

    const progLive = computeTripLiveProgress(
      { journey, departureEpochMs: depMs, arrivalEpochMs: arrMs },
      twentyMinPastArr,
      { "trip-b-1423": 40 * 60 },
    );
    assert.equal(progLive.isFinished, false);
    assert.equal(progLive.minsLeft, 20);

    const progPersisted = computeTripLiveProgress(
      { journey, departureEpochMs: depMs, arrivalEpochMs: arrMs, lastKnownFinalDelaySeconds: 40 * 60 },
      twentyMinPastArr,
    );
    assert.equal(progPersisted.isFinished, false);
    assert.equal(progPersisted.minsLeft, 20);

    const progAfterDelayedArrival = computeTripLiveProgress(
      { journey, departureEpochMs: depMs, arrivalEpochMs: arrMs, lastKnownFinalDelaySeconds: 40 * 60 },
      arrMs + 42 * MIN,
    );
    assert.equal(progAfterDelayedArrival.isFinished, true);
  });
});

