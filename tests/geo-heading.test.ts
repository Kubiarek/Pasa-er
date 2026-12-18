import assert from "node:assert/strict";
import test from "node:test";

import {
  buildUserLocationMarkerHtml,
  extractCompassHeading,
  extractGpsMovementHeading,
  normalizeHeading,
  shortestAngleDelta,
  smoothHeading,
  unwrapAngle,
} from "../src/lib/geo-heading";

test("normalizeHeading zawija kąty ujemne i > 360° do [0, 360)", () => {
  assert.equal(normalizeHeading(0), 0);
  assert.equal(normalizeHeading(360), 0);
  assert.equal(normalizeHeading(-90), 270);
  assert.equal(normalizeHeading(450), 90);
  assert.equal(normalizeHeading(Number.NaN), 0);
});

test("shortestAngleDelta znajduje najkrótszy obrót przez północ", () => {
  assert.equal(shortestAngleDelta(350, 10), 20);
  assert.equal(shortestAngleDelta(10, 350), -20);
  assert.equal(shortestAngleDelta(90, 180), 90);
  assert.equal(shortestAngleDelta(180, 90), -90);
});

test("smoothHeading wygładza kąt przez granicę 359° ↔ 0° bez przeskoku w tył", () => {
  const s1 = smoothHeading(355, 5, 0.5);
  assert.equal(s1, 0);

  const s2 = smoothHeading(5, 355, 0.5);
  assert.equal(s2, 0);

  assert.equal(smoothHeading(null, 123), 123);
});

test("unwrapAngle rozwija kąt ciągle dla CSS rotate przy przejściu przez północ", () => {
  const a1 = unwrapAngle(null, 355);
  assert.equal(a1, 355);
  const a2 = unwrapAngle(a1, 5);
  assert.equal(a2, 365);
  const a3 = unwrapAngle(a2, 355);
  assert.equal(a3, 355);
});

test("extractCompassHeading obsługuje iOS webkitCompassHeading i odrzuca nieskalibrowany kompas", () => {
  assert.equal(extractCompassHeading({ webkitCompassHeading: 90, webkitCompassAccuracy: 15 }, 0), 90);
  // Obrót ekranu w poziomie (90°)
  assert.equal(extractCompassHeading({ webkitCompassHeading: 300, webkitCompassAccuracy: 10 }, 90), 30);
  // Ujemna dokładność iOS -> nieprawidłowy odczyt
  assert.equal(extractCompassHeading({ webkitCompassHeading: 90, webkitCompassAccuracy: -1 }, 0), null);
});

test("extractCompassHeading obsługuje Android deviceorientationabsolute i ignoruje nieabsolutne alpha", () => {
  // W3C absolute: alpha = 90° (CCW od północy) -> 270° (zachód)
  assert.equal(extractCompassHeading({ alpha: 90, absolute: true }, 0), 270);
  assert.equal(extractCompassHeading({ alpha: 0, absolute: true }, 90), 90);
  // Bez flagi absolute -> zwraca null (nie wprowadza użytkownika w błąd losowym kierunkiem)
  assert.equal(extractCompassHeading({ alpha: 90, absolute: false }, 0), null);
});

test("extractGpsMovementHeading działa tylko podczas ruchu (speed >= 0.7 m/s)", () => {
  assert.equal(extractGpsMovementHeading({ heading: 145, speed: 1.4 }), 145);
  assert.equal(extractGpsMovementHeading({ heading: 145, speed: 0.2 }), null);
  assert.equal(extractGpsMovementHeading({ heading: Number.NaN, speed: 5 }), null);
});

test("buildUserLocationMarkerHtml ukrywa stożek bez heading i generuje unikalne ID gradientu", () => {
  const noHeading = buildUserLocationMarkerHtml(null);
  assert.match(noHeading, /opacity:0/);
  assert.match(noHeading, /data-user-heading-cone="1"/);

  const withHeading1 = buildUserLocationMarkerHtml(128.4);
  const withHeading2 = buildUserLocationMarkerHtml(42);
  assert.match(withHeading1, /opacity:1/);
  assert.match(withHeading1, /rotate\(128\.4deg\)/);

  const id1 = withHeading1.match(/id="(pasazerUserConeGrad-\d+)"/)?.[1];
  const id2 = withHeading2.match(/id="(pasazerUserConeGrad-\d+)"/)?.[1];
  assert.ok(id1 && id2 && id1 !== id2, "każdy marker musi mieć własne ID gradientu SVG");
});
