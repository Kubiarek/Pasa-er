import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import {
  clearRoadGeometryCache,
  dedupeWaypoints,
  filterRedundantStraightCorridors,
  isStraightFallbackShape,
  routeRoadGeometry,
  simplifyRoadPolyline,
  undirectedWaypointsKey,
} from "../src/lib/rail/road-geometry";
import type { RailShapeLatLng } from "../src/lib/rail/shapes";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  clearRoadGeometryCache();
});

describe("road-geometry helpers", () => {
  it("detects straight point-to-point fallback shapes while preserving real curved shapes", () => {
    const expressTwoPoints: RailShapeLatLng[] = [
      [53.4189, 14.5503], // Szczecin Główny
      [53.0155, 13.9964], // Angermünde
    ];
    assert.equal(isStraightFallbackShape(expressTwoPoints), true);

    const stopOnlyFivePoints: RailShapeLatLng[] = [
      [53.4189, 14.5503], // Szczecin Główny
      [53.2932, 14.3414], // Tantow
      [53.2102, 14.2091], // Casekow
      [53.1449, 14.1112], // Passow
      [53.0155, 13.9964], // Angermünde
    ];
    assert.equal(isStraightFallbackShape(stopOnlyFivePoints), true);

    // Dense curved shape (25 points spanning 65 km -> ~2.7 km avg, all segments < 4 km)
    const denseCurve: RailShapeLatLng[] = Array.from({ length: 25 }, (_, i) => {
      const t = i / 24;
      const bend = Math.sin(t * Math.PI) * 0.04;
      return [53.4189 + (53.0155 - 53.4189) * t + bend, 14.5503 + (13.9964 - 14.5503) * t - bend];
    });
    assert.equal(isStraightFallbackShape(denseCurve), false);

    // Very short hop (< 4 km) should not trigger OSRM
    assert.equal(
      isStraightFallbackShape([
        [53.4189, 14.5503],
        [53.425, 14.565],
      ]),
      false,
    );
  });

  it("dedupes near-identical stop coordinates and builds direction-independent keys", () => {
    const pts: RailShapeLatLng[] = [
      [53.4189, 14.5503],
      [53.41895, 14.55032], // ~6m away -> duplicate platform
      [53.2932, 14.3414],
      [53.0155, 13.9964],
    ];
    const clean = dedupeWaypoints(pts);
    assert.equal(clean.length, 3);
    assert.equal(undirectedWaypointsKey(clean), undirectedWaypointsKey([...clean].reverse()));
  });

  it("filters redundant 2-point straight shortcuts only when unrouted, keeping routed motorway curves", () => {
    const unrouted = filterRedundantStraightCorridors([
      {
        pts: [
          [53.4189, 14.5503],
          [53.0155, 13.9964],
        ] as RailShapeLatLng[],
        routed: false,
      },
      {
        pts: [
          [53.4189, 14.5503],
          [53.2932, 14.3414],
          [53.0155, 13.9964],
        ] as RailShapeLatLng[],
        routed: false,
      },
    ]);
    assert.equal(unrouted.length, 1);
    assert.equal(unrouted[0].pts.length, 3);

    const routedBoth = filterRedundantStraightCorridors([
      {
        pts: [
          [53.4189, 14.5503],
          [53.31, 14.22],
          [53.0155, 13.9964],
        ] as RailShapeLatLng[],
        routed: true,
      },
      {
        pts: [
          [53.4189, 14.5503],
          [53.2932, 14.3414],
          [53.0155, 13.9964],
        ] as RailShapeLatLng[],
        routed: true,
      },
    ]);
    assert.equal(routedBoth.length, 2);
  });

  it("simplifies road polylines while keeping endpoints and sharp turns", () => {
    const raw: RailShapeLatLng[] = [
      [53.4189, 14.5503],
      [53.4, 14.5],
      [53.3811, 14.4497], // nearly collinear
      [53.32, 14.42], // bend
      [53.2932, 14.3414],
    ];
    const simp = simplifyRoadPolyline(raw, 0.001);
    assert.deepEqual(simp[0], [53.4189, 14.5503]);
    assert.deepEqual(simp[simp.length - 1], [53.2932, 14.3414]);
    assert.ok(simp.length < raw.length);
  });
});

describe("routeRoadGeometry OSRM client", () => {
  it("fetches OSRM driving geometry, converts lon/lat to lat/lon, and serves subsequent calls from 24h cache", async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({
          code: "Ok",
          routes: [
            {
              geometry: {
                coordinates: [
                  [14.5503, 53.4189],
                  [14.441, 53.365],
                  [14.3414, 53.2932],
                  [14.1112, 53.1449],
                  [13.9964, 53.0155],
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const waypoints: RailShapeLatLng[] = [
      [53.4189, 14.5503],
      [53.0155, 13.9964],
    ];

    const first = await routeRoadGeometry(waypoints);
    assert.ok(first);
    assert.ok(first.length >= 3);
    assert.deepEqual(first[0], [53.4189, 14.5503]);
    assert.deepEqual(first[first.length - 1], [53.0155, 13.9964]);
    assert.equal(fetchCalls, 1);

    const second = await routeRoadGeometry(waypoints);
    assert.deepEqual(second, first);
    assert.equal(fetchCalls, 1, "expected second call to hit 24h cache");
  });

  it("falls back to secondary OSRM mirror when primary fails", async () => {
    const calledUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes("routing.openstreetmap.de")) {
        return new Response("Service Unavailable", { status: 503 });
      }
      return new Response(
        JSON.stringify({
          code: "Ok",
          routes: [
            {
              geometry: {
                coordinates: [
                  [14.5503, 53.4189],
                  [14.28, 53.24],
                  [13.9964, 53.0155],
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const result = await routeRoadGeometry([
      [53.4189, 14.5503],
      [53.0155, 13.9964],
    ]);
    assert.ok(result);
    assert.equal(calledUrls.length, 2);
    assert.ok(calledUrls[0].includes("routing.openstreetmap.de"));
    assert.ok(calledUrls[1].includes("router.project-osrm.org"));
  });
});
