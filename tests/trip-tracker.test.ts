import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { DetailJourney } from "../src/components/journey-details-modal";
import { sanitizeSavedJourney } from "../src/lib/trip-tracker";

describe("sanitizeSavedJourney", () => {
  it("strips search-relative arriveLateByMinutes, arriveBeforeMinutes, lowArriveMargin, and earlierByMinutes", () => {
    const raw: DetailJourney = {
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

    const cleaned = sanitizeSavedJourney(raw);
    assert.equal(cleaned.arriveLateByMinutes, undefined);
    assert.equal(cleaned.arriveBeforeMinutes, undefined);
    assert.equal(cleaned.lowArriveMargin, undefined);
    assert.equal(cleaned.earlierByMinutes, undefined);
    assert.equal(cleaned.totalDurationMinutes, 29);
    assert.equal(cleaned.legs.length, 1);
    assert.equal(cleaned.legs[0].line, "B");
  });
});
