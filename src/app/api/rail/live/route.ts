import { NextResponse } from "next/server";

import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { classifyRailTrain, parseRailHeadsign, type RailCategory } from "@/lib/rail/config";
import { getRailRealtimeTripUpdates } from "@/lib/rail/realtime";
import { getRailFeedIdCached, type RailShapeLatLng } from "@/lib/rail/shapes";
import { resolveStopRealtime } from "@/lib/zditm/realtime";
import { getActiveServiceIds } from "@/lib/zditm/schedule";
import { formatGtfsTime, shiftDateKey, warsawClock, warsawMidnightUnix, type Weekday } from "@/lib/zditm/service-date";

export const dynamic = "force-dynamic";

type RailCorridor = {
  points: [number, number][];
  isCrossBorderDe: boolean;
};

type CorridorCache = { savedAt: number; corridors: RailCorridor[] };
const globalForRailLive = globalThis as unknown as { __pasazerRailCorridorsV2?: CorridorCache };

type ActiveTrainRow = {
  tripId: string;
  tripExternalId: string;
  shapeExternalId: string | null;
  line: string;
  routeLongName: string | null;
  headsign: string | null;
  sequence: number;
  stopName: string;
  stopExternalId: string;
  lat: number;
  lon: number;
  arrivalSeconds: number | null;
  departureSeconds: number | null;
};

type EstimatedTrain = {
  tripId: string;
  line: string;
  routeLongName: string | null;
  headsign: string | null;
  destination: string;
  trainName: string | null;
  trainCode: string | null;
  carrier: string;
  category: RailCategory;
  colorHex: string;
  isReplacementBus: boolean;
  isCrossBorderDe: boolean;
  lat: number;
  lon: number;
  bearing: number | null;
  originStop: string;
  finalStop: string;
  previousStop: string;
  nextStop: string;
  nextArrivalTime: string;
  stopsTotal: number;
  stopsRemaining: number;
  progressPct: number;
  delayMinutes: number | null;
  status: "running" | "boarding";
  snappedToTrack: boolean;
};

type NextTrainInfo = {
  line: string;
  headsign: string | null;
  station: string;
  departureTime: string;
};

function sqDist(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = lat2 - lat1;
  const dLon = (lon2 - lon1) * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  return dLat * dLat + dLon * dLon;
}

function calcBearing(lat1: number, lon1: number, lat2: number, lon2: number): number | null {
  const dLat = lat2 - lat1;
  const dLon = (lon2 - lon1) * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  if (Math.hypot(dLat, dLon) < 0.00005) return null;
  return Math.round(((Math.atan2(dLon, dLat) * 180) / Math.PI + 360) % 360);
}

/**
 * Interpoluje pozycję pociągu DOKŁADNIE wzdłuż rzeczywistej krzywej torów kolejowych (`RouteShape`),
 * dzięki czemu pociąg zawsze jedzie idealnie po torach.
 */
function interpolateAlongTrack(
  shape: RailShapeLatLng[] | undefined,
  aLat: number,
  aLon: number,
  bLat: number,
  bLon: number,
  t: number,
): { lat: number; lon: number; bearing: number | null; snapped: boolean } {
  const clamped = Math.max(0, Math.min(1, t));
  if (!shape || shape.length < 2) {
    return {
      lat: aLat + (bLat - aLat) * clamped,
      lon: aLon + (bLon - aLon) * clamped,
      bearing: calcBearing(aLat, aLon, bLat, bLon),
      snapped: false,
    };
  }

  let idxA = 0;
  let bestA = Number.POSITIVE_INFINITY;
  let idxB = 0;
  let bestB = Number.POSITIVE_INFINITY;

  for (let i = 0; i < shape.length; i += 1) {
    const [pLat, pLon] = shape[i];
    const dA = sqDist(pLat, pLon, aLat, aLon);
    if (dA < bestA) {
      bestA = dA;
      idxA = i;
    }
    const dB = sqDist(pLat, pLon, bLat, bLon);
    if (dB < bestB) {
      bestB = dB;
      idxB = i;
    }
  }

  if (bestA > 0.0008 || bestB > 0.0008 || idxA === idxB) {
    return {
      lat: aLat + (bLat - aLat) * clamped,
      lon: aLon + (bLon - aLon) * clamped,
      bearing: calcBearing(aLat, aLon, bLat, bLon),
      snapped: false,
    };
  }

  const segment: RailShapeLatLng[] =
    idxA < idxB ? shape.slice(idxA, idxB + 1) : shape.slice(idxB, idxA + 1).reverse();

  const cum: number[] = [0];
  for (let i = 1; i < segment.length; i += 1) {
    const step = Math.sqrt(sqDist(segment[i - 1][0], segment[i - 1][1], segment[i][0], segment[i][1]));
    cum.push(cum[i - 1] + step);
  }
  const totalLen = cum[cum.length - 1];
  if (totalLen <= 0) {
    return {
      lat: segment[0][0],
      lon: segment[0][1],
      bearing: calcBearing(aLat, aLon, bLat, bLon),
      snapped: true,
    };
  }

  const targetDist = clamped * totalLen;
  for (let i = 1; i < segment.length; i += 1) {
    if (cum[i] >= targetDist || i === segment.length - 1) {
      const segSpan = Math.max(1e-9, cum[i] - cum[i - 1]);
      const localT = Math.max(0, Math.min(1, (targetDist - cum[i - 1]) / segSpan));
      const [p1Lat, p1Lon] = segment[i - 1];
      const [p2Lat, p2Lon] = segment[i];
      return {
        lat: p1Lat + (p2Lat - p1Lat) * localT,
        lon: p1Lon + (p2Lon - p1Lon) * localT,
        bearing: calcBearing(p1Lat, p1Lon, p2Lat, p2Lon),
        snapped: true,
      };
    }
  }

  const last = segment[segment.length - 1];
  return { lat: last[0], lon: last[1], bearing: calcBearing(aLat, aLon, bLat, bLon), snapped: true };
}

/**
 * Buduje kompletną sieć wszystkich korytarzy torów z bazy regionu (wszystkie 413 kształtów -> deduplikowane,
 * dzięki czemu na mapie od razu widać CAŁĄ sieć Zachodniopomorskiego ORAZ korytarze transgraniczne do Niemiec:
 * Pasewalk / Löcknitz / Tantow / Angermünde, a także odnogę na lotnisko w Goleniowie!).
 */
async function getAllRegionalCorridors(feedId: string): Promise<RailCorridor[]> {
  const cached = globalForRailLive.__pasazerRailCorridorsV2;
  if (cached && Date.now() - cached.savedAt < 30 * 60_000) {
    return cached.corridors;
  }

  const shapes = await db.routeShape.findMany({
    where: { feedId },
    select: { pointsJson: true },
  });

  const parsedAll: { pts: [number, number][]; isCrossBorderDe: boolean }[] = [];
  for (const row of shapes) {
    try {
      const pts = JSON.parse(row.pointsJson) as [number, number][];
      if (Array.isArray(pts) && pts.length >= 2) {
        const isCrossBorderDe = pts.some((p) => p[1] < 14.36 && p[0] < 53.65);
        parsedAll.push({ pts, isCrossBorderDe });
      }
    } catch {
      // Pomijamy uszkodzony kształt
    }
  }

  // Fallback korytarzy dla relacji transgranicznych bez shape_id (np. ZKA Szczecin ↔ Tantow ↔ Casekow ↔ Passow / Angermünde)
  const deStops = await db.stop.findMany({
    where: { feedId, longitude: { lt: 14.36 }, latitude: { lt: 53.65 } },
    select: { id: true },
  });
  if (deStops.length > 0) {
    const shapelessDeTrips = await db.trip.findMany({
      where: {
        feedId,
        shapeExternalId: null,
        stopTimes: { some: { stopId: { in: deStops.map((s) => s.id) } } },
      },
      select: {
        id: true,
        stopTimes: {
          orderBy: { sequence: "asc" },
          select: { stop: { select: { latitude: true, longitude: true } } },
        },
      },
      take: 30,
    });
    for (const t of shapelessDeTrips) {
      const pts: [number, number][] = [];
      for (const st of t.stopTimes) {
        const lat = Number(st.stop.latitude);
        const lon = Number(st.stop.longitude);
        const prev = pts[pts.length - 1];
        if (!prev || prev[0] !== lat || prev[1] !== lon) {
          pts.push([lat, lon]);
        }
      }
      if (pts.length >= 2) {
        parsedAll.push({ pts, isCrossBorderDe: true });
      }
    }
  }

  // Priorytet: najpierw korytarze transgraniczne PL↔DE (żeby nigdy nie zostały ucięte przez limit),
  // następnie od najdłuższych kształtów polskich!
  parsedAll.sort((a, b) => {
    if (a.isCrossBorderDe !== b.isCrossBorderDe) return a.isCrossBorderDe ? -1 : 1;
    return b.pts.length - a.pts.length;
  });

  const corridors: RailCorridor[] = [];
  const seenKey = new Set<string>();
  const quant = (v: number) => Math.round(v * 14); // siatka ~7–8 km

  for (const entry of parsedAll) {
    const pts = entry.pts;
    const p0 = pts[0];
    const p1 = pts[Math.floor(pts.length / 3)];
    const p2 = pts[Math.floor((pts.length * 2) / 3)];
    const p3 = pts[pts.length - 1];
    // Klucz niezależny od kierunku jazdy (A->B == B->A), więc nie rysujemy tej samej linii 20 razy
    const fwd = `${quant(p0[0])},${quant(p0[1])}-${quant(p1[0])},${quant(p1[1])}-${quant(p2[0])},${quant(p2[1])}-${quant(p3[0])},${quant(p3[1])}`;
    const rev = `${quant(p3[0])},${quant(p3[1])}-${quant(p2[0])},${quant(p2[1])}-${quant(p1[0])},${quant(p1[1])}-${quant(p0[0])},${quant(p0[1])}`;
    const canon = fwd < rev ? fwd : rev;
    if (seenKey.has(canon)) continue;
    seenKey.add(canon);

    const step = pts.length > 80 ? 3 : pts.length > 30 ? 2 : 1;
    const light = pts.filter((_, i) => i === 0 || i === pts.length - 1 || i % step === 0);

    corridors.push({ points: light, isCrossBorderDe: entry.isCrossBorderDe });
    if (corridors.length >= 95) break;
  }

  globalForRailLive.__pasazerRailCorridorsV2 = { savedAt: Date.now(), corridors };
  return corridors;
}

async function collectActiveTrainsForDay(params: {
  feedId: string;
  serviceDate: Date;
  dateKey: string;
  weekday: Weekday;
  evalSec: number;
  rtSnapshot: Awaited<ReturnType<typeof getRailRealtimeTripUpdates>> | null;
  seenTripIds: Set<string>;
}): Promise<EstimatedTrain[]> {
  const { feedId, serviceDate, dateKey, weekday, evalSec, rtSnapshot, seenTripIds } = params;
  const activeServices = await getActiveServiceIds(feedId, serviceDate, weekday);
  if (activeServices.size === 0) return [];

  const midnightUnix = warsawMidnightUnix(dateKey);
  const dateCompact = dateKey.replace(/-/g, "");
  const winMin = Math.max(0, evalSec - 120 * 60);
  const winMax = evalSec + 120 * 60;

  const candidateTrips = await db.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT t."id"
    FROM "Trip" t
    JOIN "StopTime" st ON st."tripId" = t."id"
    WHERE t."feedId" = ${feedId}
      AND t."serviceId" IN (${Prisma.join([...activeServices])})
      AND COALESCE(st."departureSeconds", st."arrivalSeconds") BETWEEN ${winMin} AND ${winMax}
    LIMIT 150
  `;
  if (candidateTrips.length === 0) return [];

  const rows = await db.$queryRaw<ActiveTrainRow[]>`
    SELECT
      t."id" AS "tripId",
      t."externalId" AS "tripExternalId",
      t."shapeExternalId",
      r."shortName" AS "line",
      r."longName" AS "routeLongName",
      t."headsign",
      st."sequence",
      s."name" AS "stopName",
      s."externalId" AS "stopExternalId",
      CAST(s."latitude" AS DOUBLE PRECISION) AS "lat",
      CAST(s."longitude" AS DOUBLE PRECISION) AS "lon",
      st."arrivalSeconds",
      st."departureSeconds"
    FROM "StopTime" st
    JOIN "Trip" t ON t."id" = st."tripId"
    JOIN "Route" r ON r."id" = t."routeId"
    JOIN "Stop" s ON s."id" = st."stopId"
    WHERE st."tripId" IN (${Prisma.join(candidateTrips.map((t) => t.id))})
    ORDER BY t."id" ASC, st."sequence" ASC
  `;

  const byTrip = new Map<string, ActiveTrainRow[]>();
  const shapeIds = new Set<string>();
  for (const row of rows) {
    let arr = byTrip.get(row.tripId);
    if (!arr) {
      arr = [];
      byTrip.set(row.tripId, arr);
    }
    arr.push(row);
    if (row.shapeExternalId) shapeIds.add(row.shapeExternalId);
  }

  const shapeByExtId = new Map<string, RailShapeLatLng[]>();
  if (shapeIds.size > 0) {
    const shapes = await db.routeShape.findMany({
      where: { feedId, shapeExternalId: { in: [...shapeIds] } },
      select: { shapeExternalId: true, pointsJson: true },
    });
    for (const sh of shapes) {
      try {
        const pts = JSON.parse(sh.pointsJson) as RailShapeLatLng[];
        if (Array.isArray(pts) && pts.length >= 2) {
          shapeByExtId.set(sh.shapeExternalId, pts);
        }
      } catch {
        // Ignoruj
      }
    }
  }

  const out: EstimatedTrain[] = [];

  for (const stops of byTrip.values()) {
    if (stops.length < 2) continue;
    const sample = stops[0];
    if (seenTripIds.has(sample.tripExternalId)) continue;

    const rtUpdate =
      rtSnapshot?.updates.get(`${sample.tripExternalId}:${dateCompact}`) ??
      rtSnapshot?.updates.get(sample.tripExternalId);

    const timed = stops.map((s) => {
      const baseDep = s.departureSeconds ?? s.arrivalSeconds ?? 0;
      const baseArr = s.arrivalSeconds ?? s.departureSeconds ?? 0;
      const rt = resolveStopRealtime(rtUpdate, s.sequence, midnightUnix + baseDep, "departure");
      return {
        ...s,
        cancelled: rt.cancelled,
        delaySec: rt.delaySeconds,
        effArr: baseArr + (rt.delaySeconds ?? 0),
        effDep: baseDep + (rt.delaySeconds ?? 0),
      };
    });

    if (timed.every((t) => t.cancelled)) continue;
    const first = timed[0];
    const last = timed[timed.length - 1];

    if (evalSec < first.effDep - 12 * 60 || evalSec > last.effArr + 2 * 60) continue;

    const trackShape = sample.shapeExternalId ? shapeByExtId.get(sample.shapeExternalId) : undefined;
    let prev = first;
    let next = timed[1];
    let nextIdx = 1;
    let status: "running" | "boarding" = "running";
    let lat = first.lat;
    let lon = first.lon;
    let bearing: number | null = calcBearing(first.lat, first.lon, timed[1].lat, timed[1].lon);
    let snapped = Boolean(trackShape);

    if (evalSec <= first.effDep) {
      status = "boarding";
      prev = first;
      next = timed[1];
      nextIdx = 0;
      lat = first.lat;
      lon = first.lon;
    } else {
      for (let i = 0; i < timed.length - 1; i += 1) {
        const a = timed[i];
        const b = timed[i + 1];
        if (evalSec >= a.effDep && evalSec <= b.effArr) {
          prev = a;
          next = b;
          nextIdx = i + 1;
          const span = Math.max(1, b.effArr - a.effDep);
          const t = Math.max(0, Math.min(1, (evalSec - a.effDep) / span));
          const pos = interpolateAlongTrack(trackShape, a.lat, a.lon, b.lat, b.lon, t);
          lat = pos.lat;
          lon = pos.lon;
          bearing = pos.bearing;
          snapped = pos.snapped;
          break;
        }
        if (evalSec > b.effArr && evalSec <= b.effDep) {
          prev = b;
          nextIdx = Math.min(i + 2, timed.length - 1);
          next = timed[nextIdx];
          lat = b.lat;
          lon = b.lon;
          bearing = calcBearing(b.lat, b.lon, next.lat, next.lon);
          status = "boarding";
          snapped = true;
          break;
        }
      }
    }

    const activeDelay = next.delaySec ?? prev.delaySec;
    const parsedHead = parseRailHeadsign(sample.headsign);
    const stopNames = timed.map((s) => s.stopName);
    const cls = classifyRailTrain(sample.line, sample.headsign, stopNames);
    const totalSpan = Math.max(60, last.effArr - first.effDep);
    const progressPct = Math.round(Math.max(0, Math.min(100, ((evalSec - first.effDep) / totalSpan) * 100)));

    seenTripIds.add(sample.tripExternalId);
    out.push({
      tripId: sample.tripExternalId,
      line: sample.line,
      routeLongName: sample.routeLongName,
      headsign: sample.headsign,
      destination: parsedHead.destination,
      trainName: parsedHead.trainName,
      trainCode: parsedHead.trainCode,
      carrier: cls.carrier,
      category: cls.category,
      colorHex: cls.colorHex,
      isReplacementBus: cls.isReplacementBus,
      isCrossBorderDe: cls.isCrossBorderDe,
      lat: Number(lat.toFixed(5)),
      lon: Number(lon.toFixed(5)),
      bearing,
      originStop: first.stopName,
      finalStop: last.stopName,
      previousStop: prev.stopName,
      nextStop: next.stopName,
      nextArrivalTime: formatGtfsTime(next.effArr),
      stopsTotal: timed.length,
      stopsRemaining: Math.max(0, timed.length - nextIdx),
      progressPct,
      delayMinutes: activeDelay === null ? null : Math.round(activeDelay / 60),
      status,
      snappedToTrack: snapped,
    });
  }

  return out;
}

/**
 * Zwraca aktywne pociągi w woj. zachodniopomorskim i korytarzach przygranicznych PL↔DE
 * wraz ze WSZYSTKIMI korytarzami torów regionu, oficjalnymi kodami pociągów PKP PLK
 * oraz rozróżnieniem przewoźników (Polregio, SKM, PKP Intercity, PL↔DE, ZKA).
 */
export async function GET() {
  try {
    const feedId = await getRailFeedIdCached();
    if (!feedId) {
      return NextResponse.json({ trains: [], corridors: [], fetchedAt: new Date().toISOString() });
    }

    const clock = warsawClock();
    const nowSec = clock.secondsSinceMidnight;
    const [rtSnapshot, corridors] = await Promise.all([
      getRailRealtimeTripUpdates().catch(() => null),
      getAllRegionalCorridors(feedId),
    ]);

    const seenTripIds = new Set<string>();
    const trains: EstimatedTrain[] = [];

    if (nowSec < 12 * 3600) {
      const yesterday = shiftDateKey(clock.dateKey, -1);
      const overnight = await collectActiveTrainsForDay({
        feedId,
        serviceDate: yesterday.date,
        dateKey: yesterday.dateKey,
        weekday: yesterday.weekday,
        evalSec: nowSec + 86_400,
        rtSnapshot,
        seenTripIds,
      });
      trains.push(...overnight);
    }

    const todayTrains = await collectActiveTrainsForDay({
      feedId,
      serviceDate: clock.date,
      dateKey: clock.dateKey,
      weekday: clock.weekday,
      evalSec: nowSec,
      rtSnapshot,
      seenTripIds,
    });
    trains.push(...todayTrains);

    let nextTrain: NextTrainInfo | null = null;
    if (trains.length === 0) {
      const activeServices = await getActiveServiceIds(feedId, clock.date, clock.weekday);
      if (activeServices.size > 0) {
        const upcoming = await db.$queryRaw<
          { line: string; headsign: string | null; station: string; dep: number }[]
        >`
          SELECT r."shortName" AS "line", t."headsign", s."name" AS "station",
                 COALESCE(st."departureSeconds", st."arrivalSeconds")::int AS "dep"
          FROM "StopTime" st
          JOIN "Trip" t ON t."id" = st."tripId"
          JOIN "Route" r ON r."id" = t."routeId"
          JOIN "Stop" s ON s."id" = st."stopId"
          WHERE t."feedId" = ${feedId}
            AND t."serviceId" IN (${Prisma.join([...activeServices])})
            AND COALESCE(st."departureSeconds", st."arrivalSeconds") > ${nowSec}
          ORDER BY COALESCE(st."departureSeconds", st."arrivalSeconds") ASC
          LIMIT 1
        `;
        if (upcoming[0]) {
          nextTrain = {
            line: upcoming[0].line,
            headsign: upcoming[0].headsign,
            station: upcoming[0].station,
            departureTime: formatGtfsTime(upcoming[0].dep),
          };
        }
      }
    }

    return NextResponse.json(
      {
        trains,
        corridors,
        nextTrain,
        clockTime: formatGtfsTime(nowSec),
        realtimeAvailable: rtSnapshot !== null,
        fetchedAt: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch {
    return NextResponse.json({ trains: [], corridors: [], error: "Nie udało się załadować mapy pociągów." }, { status: 502 });
  }
}
