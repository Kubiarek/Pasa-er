import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  computeKinematicSegmentState,
  resolveTrainKinematicsProfile,
} from "../src/lib/rail/kinematics";
import { computeTrainPosition, type TimedTrainStop } from "../src/lib/rail/live-position";

describe("rolling-stock kinematics profiles & speed curves", () => {
  it("distinguishes SKM Impuls, short/long Polregio, IC EMU, IC/EIC wagons, heavy TLK/EN, DMU, and ZKA", () => {
    const skm = resolveTrainKinematicsProfile({ line: "S1", category: "skm" });
    const regShort = resolveTrainKinematicsProfile({ line: "REG", category: "regio", stopsTotal: 8 });
    const regLong = resolveTrainKinematicsProfile({ line: "REG P", category: "regio", stopsTotal: 16 });
    const icEmu = resolveTrainKinematicsProfile({ line: "IC", category: "ic", trainName: "Mieszko" });
    const eicWagon = resolveTrainKinematicsProfile({ line: "EIC", category: "ic", trainName: "Chrobry" });
    const tlkHeavy = resolveTrainKinematicsProfile({ line: "TLK", category: "ic", trainName: "Uznam" });
    const deDmu = resolveTrainKinematicsProfile({
      line: "REG",
      category: "crossborder-de",
      isCrossBorderDe: true,
    });
    const zka = resolveTrainKinematicsProfile({
      line: "ZKA",
      category: "zka",
      trainCode: "BUS 80689",
      isReplacementBus: true,
    });

    assert.equal(skm.id, "skm_emu");
    assert.equal(regShort.id, "regio_emu_short");
    assert.equal(regLong.id, "regio_emu_long");
    assert.equal(icEmu.id, "ic_emu");
    assert.equal(eicWagon.id, "ic_loco_light");
    assert.equal(tlkHeavy.id, "ic_loco_heavy");
    assert.equal(deDmu.id, "crossborder_dmu");
    assert.equal(zka.id, "zka_bus");

    // Physical acceleration ordering: SKM Impuls > Regio short > IC EMU > EIC wagon > Heavy TLK
    assert.ok(skm.accelMps2 > regShort.accelMps2);
    assert.ok(regShort.accelMps2 > icEmu.accelMps2);
    assert.ok(icEmu.accelMps2 > eicWagon.accelMps2);
    assert.ok(eicWagon.accelMps2 > tlkHeavy.accelMps2);
  });

  it("accelerates SKM Impuls faster out of the platform than a heavy TLK wagon train on the same segment", () => {
    const skm = resolveTrainKinematicsProfile({ line: "S1", category: "skm" });
    const tlk = resolveTrainKinematicsProfile({ line: "TLK", category: "ic", trainName: "Uznam" });

    // 10 km segment in 420 s (~85 km/h average)
    const skmStart = computeKinematicSegmentState({
      elapsedSec: 25,
      durationSec: 420,
      distanceMeters: 10_000,
      profile: skm,
    });
    const tlkStart = computeKinematicSegmentState({
      elapsedSec: 25,
      durationSec: 420,
      distanceMeters: 10_000,
      profile: tlk,
    });

    assert.equal(skmStart.motionPhase, "accelerating");
    assert.equal(tlkStart.motionPhase, "accelerating");
    assert.ok(skmStart.progress > tlkStart.progress, "SKM Impuls should cover more distance in first 25s than heavy TLK");
    assert.ok(skmStart.speedKmh > tlkStart.speedKmh, "SKM Impuls should reach higher speed after 25s than heavy TLK");

    // Near arrival (25s before platform): both braking, heavy TLK decelerates more gently
    const tlkMid = computeKinematicSegmentState({
      elapsedSec: 210,
      durationSec: 420,
      distanceMeters: 10_000,
      profile: tlk,
    });
    const tlkBrake = computeKinematicSegmentState({
      elapsedSec: 405,
      durationSec: 420,
      distanceMeters: 10_000,
      profile: tlk,
    });
    assert.equal(tlkMid.motionPhase, "cruising");
    assert.equal(tlkBrake.motionPhase, "braking");
    assert.ok(tlkBrake.speedKmh < tlkMid.speedKmh);
  });

  it("is strictly monotonic from 0 to 1 for both trapezoidal and triangular (short hop) regimes", () => {
    const profile = resolveTrainKinematicsProfile({ line: "IC", category: "ic" });

    for (const [distanceMeters, durationSec] of [
      [12_000, 480], // trapezoidal cruise
      [1_800, 75], // tight triangular fallback
    ]) {
      let prev = -1;
      for (let step = 0; step <= 50; step += 1) {
        const elapsedSec = (durationSec * step) / 50;
        const res = computeKinematicSegmentState({ elapsedSec, durationSec, distanceMeters, profile });
        assert.ok(res.progress >= prev, `non-monotonic at step ${step}`);
        assert.ok(res.progress >= 0 && res.progress <= 1);
        prev = res.progress;
      }
      assert.equal(
        computeKinematicSegmentState({ elapsedSec: 0, durationSec, distanceMeters, profile }).progress,
        0,
      );
      assert.equal(
        computeKinematicSegmentState({ elapsedSec: durationSec, durationSec, distanceMeters, profile }).progress,
        1,
      );
    }
  });

  it("integrates into computeTrainPosition returning speedKmh, motionPhase, and tractionLabel", () => {
    const stops: TimedTrainStop[] = [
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
        effArr: 10 * 3600 + 480,
        effDep: 10 * 3600 + 540,
        delaySec: 0,
        cancelled: false,
      },
    ];
    const profile = resolveTrainKinematicsProfile({ line: "S2", category: "skm" });

    const boarding = computeTrainPosition(stops, 10 * 3600 - 60, undefined, { kinematicsProfile: profile });
    assert.ok(boarding);
    assert.equal(boarding.motionPhase, "boarding");
    assert.equal(boarding.speedKmh, 0);
    assert.equal(boarding.tractionLabel, "EZT SKM (Impuls)");

    const takeoff = computeTrainPosition(stops, 10 * 3600 + 15, undefined, { kinematicsProfile: profile });
    assert.ok(takeoff);
    assert.equal(takeoff.motionPhase, "accelerating");
    assert.ok((takeoff.speedKmh ?? 0) > 20);

    const approach = computeTrainPosition(stops, 10 * 3600 + 465, undefined, { kinematicsProfile: profile });
    assert.ok(approach);
    assert.equal(approach.motionPhase, "braking");
    assert.ok((approach.speedKmh ?? 0) > 10);
  });
});
