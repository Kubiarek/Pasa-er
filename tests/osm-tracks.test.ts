import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getOsmRailCorridors, routeAlongOsmRailNetwork } from "../src/lib/rail/osm-tracks";
import type { RailShapeLatLng } from "../src/lib/rail/shapes";

function pathLengthMeters(pts: RailShapeLatLng[]): number {
  let sum = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const dLat = (pts[i][0] - pts[i - 1][0]) * 111_320;
    const dLon =
      (pts[i][1] - pts[i - 1][1]) * 111_320 * Math.cos(((pts[i][0] + pts[i - 1][0]) / 2) * (Math.PI / 180));
    sum += Math.hypot(dLat, dLon);
  }
  return sum;
}

describe("OSM railway track network & router", () => {
  it("provides a clean, deduplicated background rail network with exactly 1 track corridor through Zdroje", () => {
    const corridors = getOsmRailCorridors();
    assert.ok(corridors.length >= 20 && corridors.length <= 120, `Expected compact corridor count, got ${corridors.length}`);

    const plCount = corridors.filter((c) => !c.isCrossBorderDe).length;
    const deCount = corridors.filter((c) => c.isCrossBorderDe).length;
    assert.ok(plCount > 10, "Should include Polish regional rail corridors");
    assert.ok(deCount >= 2, "Should include PL<->DE cross-border rail corridors (Pasewalk & Angermünde)");

    // Krytyczny test regresji: przez Zdroje (Most Gryfitów -> Dąbie) idzie dokładnie 1 czysta linia, nie 20 nakładających się kształtów!
    const throughZdroje = corridors.filter((c) =>
      c.points.some(([lat, lon]) => lat >= 53.373 && lat <= 53.384 && lon >= 14.605 && lon <= 14.645),
    );
    assert.equal(throughZdroje.length, 1, `Expected exactly 1 rail corridor through Zdroje, got ${throughZdroje.length}`);

    // Żaden punkt nie powinien przecinać środka Elektrociepłowni Pomorzany
    for (const cor of corridors) {
      for (const [lat, lon] of cor.points) {
        const insidePowerPlant = lat >= 53.394 && lat <= 53.3985 && lon >= 14.539 && lon <= 14.5445;
        assert.equal(insidePowerPlant, false, `Point [${lat}, ${lon}] should not cut through Elektrociepłownia Pomorzany`);
      }
    }
  });

  it("routes Szczecin Główny -> Port Centralny -> Zdroje -> Dąbie -> Stargard smoothly along real OSM tracks", () => {
    const stops: RailShapeLatLng[] = [
      [53.41848, 14.54975], // Szczecin Główny
      [53.41308, 14.56611], // Szczecin Port Centralny
      [53.37883, 14.63695], // Szczecin Zdroje
      [53.39175, 14.6745],  // Szczecin Dąbie
      [53.3375, 15.0372],   // Stargard
    ];
    const track = routeAlongOsmRailNetwork(stops);
    assert.ok(track, "Expected routed OSM rail track");
    assert.ok(track.length >= 25, `Expected smooth detailed polyline (>=25 pts), got ${track.length}`);

    const km = pathLengthMeters(track) / 1000;
    assert.ok(km >= 33 && km <= 42, `Expected realistic Szczecin–Stargard rail distance (~36 km), got ${km.toFixed(1)} km`);
  });

  it("supports Line 273 via Pomorzany when GTFS hint indicates Pomorzany corridor", () => {
    const stops: RailShapeLatLng[] = [
      [53.41848, 14.54975], // Szczecin Główny
      [53.37883, 14.63695], // Szczecin Zdroje
    ];

    const viaPort = routeAlongOsmRailNetwork(stops);
    assert.ok(viaPort, "Expected default route via Port Centralny");
    assert.ok(
      viaPort.some(([lat, lon]) => lat >= 53.405 && lon >= 14.565),
      "Default Szczecin Gł. -> Zdroje should pass through Port Centralny",
    );

    const pomorzanyHint: RailShapeLatLng[] = [
      [53.41848, 14.54975],
      [53.38467, 14.53116], // Pomorzany / Wstowo (Linia 273)
      [53.37543, 14.56148], // Dziewoklicz
      [53.37883, 14.63695],
    ];
    const viaPomorzany = routeAlongOsmRailNetwork(stops, pomorzanyHint);
    assert.ok(viaPomorzany, "Expected Line 273 route via Pomorzany");
    assert.ok(
      viaPomorzany.some(([lat, lon]) => lat >= 53.378 && lat <= 53.405 && lon >= 14.525 && lon <= 14.545),
      "With Pomorzany GTFS hint, route should follow Line 273 past Pomorzany",
    );
  });

  it("routes Białogard -> Dunowo -> Koszalin and cross-border Szczecin -> Gumieńce -> Pasewalk Ost cleanly", () => {
    const koszalinTrack = routeAlongOsmRailNetwork([
      [54.00995, 15.97771], // Białogard
      [54.12222, 16.09226], // Dunowo
      [54.1904, 16.16961],  // Koszalin
    ]);
    assert.ok(koszalinTrack && koszalinTrack.length >= 10, "Expected smooth track into Koszalin");
    const koszalinKm = pathLengthMeters(koszalinTrack) / 1000;
    assert.ok(koszalinKm >= 22 && koszalinKm <= 30, `Expected ~24 km Białogard–Koszalin, got ${koszalinKm.toFixed(1)} km`);

    const pasewalkTrack = routeAlongOsmRailNetwork([
      [53.41848, 14.54975], // Szczecin Główny
      [53.39797, 14.49717], // Szczecin Gumieńce
      [53.50957, 14.00925], // Pasewalk Ost
    ]);
    assert.ok(pasewalkTrack && pasewalkTrack.length >= 15, "Expected smooth cross-border track to Pasewalk Ost");
  });

  it("returns null safely for coordinates outside the regional OSM rail network", () => {
    const outside = routeAlongOsmRailNetwork([
      [52.2297, 21.0122], // Warszawa Centralna
      [50.0647, 19.945],  // Kraków Główny
    ]);
    assert.equal(outside, null);
  });
});
