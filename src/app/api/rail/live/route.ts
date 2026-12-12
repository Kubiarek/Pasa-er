import { NextResponse } from "next/server";

import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { getRailRealtimeTripUpdates } from "@/lib/rail/realtime";
import { getRailFeedIdCached } from "@/lib/rail/shapes";
import { resolveStopRealtime } from "@/lib/zditm/realtime";
import { getActiveServiceIds } from "@/lib/zditm/schedule";
import { formatGtfsTime, shiftDateKey, warsawClock, warsawMidnightUnix, type Weekday } from "@/lib/zditm/service-date";

export const dynamic = "force-dynamic";

type CorridorCache = { savedAt: number; corridors: [number, number][][] };
const globalForRailLive = globalThis as unknown as { __pasazerRailCorridors?: CorridorCache };

type ActiveTrainRow = {
  tripId: string;
  tripExternalId: string;
  line: string;
  headsign: string | null;
  sequence: number;
  stopName: string;
  lat: number;
  lon: number;
  arrivalSeconds: number | null;
  departureSeconds: number | null;
};

type EstimatedTrain = {
  tripId: string;
  line: string;
  headsign: string | null;
  lat: number;
  lon: number;
  bearing: number | null;
  previousStop: string;
  nextStop: string;
  nextArrivalTime: string;
  delayMinutes: number | null;
  status: "running" | "boarding";
};

type NextTrainInfo = {
  line: string;
  headsign: string | null;
  station: string;
  departureTime: string;
};

async function getRepresentativeCorridors(feedId: string): Promise<[number, number][][]> {
  const cached = globalForRailLive.__pasazerRailCorridors;
  if (cached && Date.now() - cached.savedAt < 30 * 60_000) {
    return cached.corridors;
  }
  const shapes = await db.routeShape.findMany({
    where: { feedId },
    select: { pointsJson: true },
    take: 60,
  });
  const corridors: [number, number][][] = [];
  const seenKey = new Set<string>();
  for (const row of shapes) {
    try {
      const pts = JSON.parse(row.pointsJson) as [number, number][];
      if (!Array.isArray(pts) || pts.length < 4) continue;
      const p0 = pts[0];
      const pm = pts[Math.floor(pts.length / 2)];
      const p1 = pts[pts.length - 1];
      const key = `${p0[0].toFixed(1)},${p0[1].toFixed(1)}-${pm[0].toFixed(1)},${pm[1].toFixed(1)}-${p1[0].toFixed(1)},${p1[1].toFixed(1)}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      const light = pts.filter((_, i) => i === 0 || i === pts.length - 1 || i % 2 === 0);
      corridors.push(light);
      if (corridors.length >= 24) break;
    } catch {
      // Pomijamy uszkodzony kształt
    }
  }
  globalForRailLive.__pasazerRailCorridors = { savedAt: Date.now(), corridors };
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
  const winMin = Math.max(0, evalSec - 50 * 60);
  const winMax = evalSec + 50 * 60;

  const candidateTrips = await db.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT t."id"
    FROM "Trip" t
    JOIN "StopTime" st ON st."tripId" = t."id"
    WHERE t."feedId" = ${feedId}
      AND t."serviceId" IN (${Prisma.join([...activeServices])})
      AND COALESCE(st."departureSeconds", st."arrivalSeconds") BETWEEN ${winMin} AND ${winMax}
    LIMIT 120
  `;
  if (candidateTrips.length === 0) return [];

  const rows = await db.$queryRaw<ActiveTrainRow[]>`
    SELECT
      t."id" AS "tripId",
      t."externalId" AS "tripExternalId",
      r."shortName" AS "line",
      t."headsign",
      st."sequence",
      s."name" AS "stopName",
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
  for (const row of rows) {
    let arr = byTrip.get(row.tripId);
    if (!arr) {
      arr = [];
      byTrip.set(row.tripId, arr);
    }
    arr.push(row);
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

    // Pokazuj pociąg od 15 min przed odjazdem z pierwszej stacji aż do 2 min po przyjeździe na końcową
    if (evalSec < first.effDep - 15 * 60 || evalSec > last.effArr + 2 * 60) continue;

    let prev = first;
    let next = timed[1];
    let status: "running" | "boarding" = "running";
    let lat = first.lat;
    let lon = first.lon;

    if (evalSec <= first.effDep) {
      status = "boarding";
      prev = first;
      next = timed[1];
      lat = first.lat;
      lon = first.lon;
    } else {
      for (let i = 0; i < timed.length - 1; i += 1) {
        const a = timed[i];
        const b = timed[i + 1];
        if (evalSec >= a.effDep && evalSec <= b.effArr) {
          prev = a;
          next = b;
          const span = Math.max(1, b.effArr - a.effDep);
          const t = Math.max(0, Math.min(1, (evalSec - a.effDep) / span));
          lat = a.lat + (b.lat - a.lat) * t;
          lon = a.lon + (b.lon - a.lon) * t;
          break;
        }
        if (evalSec > b.effArr && evalSec <= b.effDep) {
          prev = b;
          next = timed[Math.min(i + 2, timed.length - 1)];
          lat = b.lat;
          lon = b.lon;
          status = "boarding";
          break;
        }
      }
    }

    const dLat = next.lat - prev.lat;
    const dLon = (next.lon - prev.lon) * Math.cos(((prev.lat + next.lat) / 2) * (Math.PI / 180));
    const bearing = Math.hypot(dLat, dLon) > 0.0002 ? ((Math.atan2(dLon, dLat) * 180) / Math.PI + 360) % 360 : null;
    const activeDelay = next.delaySec ?? prev.delaySec;

    seenTripIds.add(sample.tripExternalId);
    out.push({
      tripId: sample.tripExternalId,
      line: sample.line,
      headsign: sample.headsign,
      lat: Number(lat.toFixed(5)),
      lon: Number(lon.toFixed(5)),
      bearing: bearing === null ? null : Math.round(bearing),
      previousStop: prev.stopName,
      nextStop: next.stopName,
      nextArrivalTime: formatGtfsTime(next.effArr),
      delayMinutes: activeDelay === null ? null : Math.round(activeDelay / 60),
      status,
    });
  }

  return out;
}

/**
 * Zwraca aktywne pociągi w woj. zachodniopomorskim (Polregio · SKM · PKP Intercity)
 * wraz z pociągami nocnymi przechodzącymi przez północ (doba wczorajsza >= 24:00)
 * oraz informacją o najbliższym odjeździe, gdy w środku nocy panuje przerwa w ruchu.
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
      getRepresentativeCorridors(feedId),
    ]);

    const seenTripIds = new Set<string>();
    const trains: EstimatedTrain[] = [];

    // 1. W nocy (00:00–04:30) uwzględnij nocne kursy rozpoczęte wczoraj (GTFS 24:00–28:30!)
    if (nowSec < 4.5 * 3600) {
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

    // 2. Kursy z bieżącej doby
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

    // 3. Jeśli aktualnie w regionie trwa przerwa nocna (0 aktywnych pociągów), podaj uczciwie najbliższy nadchodzący pociąg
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
