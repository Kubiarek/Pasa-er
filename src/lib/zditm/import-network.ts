import { randomUUID } from "node:crypto";
import AdmZip from "adm-zip";

import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { zditm } from "./config";
import { parseCsv } from "./csv";
import { invalidateGtfsShapesCache } from "./gtfs";
import { invalidateRaptorCache } from "./raptor";
import { warsawClock } from "./service-date";
import { invalidateStopsSearchIndex } from "./stops-index";

export type SyncResult =
  | { status: "skipped"; reason: string }
  | { status: "imported"; stops: number; routes: number; trips: number; stopTimes: number; validFrom: string | null; validUntil: string | null };

const globalForSync = globalThis as unknown as {
  __pasazerInFlightSync?: Promise<SyncResult> | null;
  __pasazerLastKnownEtag?: string | null;
};

function feedText(zip: AdmZip, filename: string): string {
  const entry = zip.getEntry(filename);
  if (!entry) throw new Error(`Brak pliku ${filename} w GTFS ZDiTM.`);
  return entry.getData().toString("utf8");
}

function chunks<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}

function timeToSeconds(value: string): number | null {
  if (!value) return null;
  const parts = value.split(":").map(Number);
  if (parts.length !== 3 || !parts.every(Number.isFinite)) return null;
  const [hours, minutes, seconds] = parts;
  return hours * 3600 + minutes * 60 + seconds;
}

function gtfsDate(value: string): Date | null {
  if (!/^\d{8}$/.test(value)) return null;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  const date = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

async function runSync(options: { force?: boolean }): Promise<SyncResult> {
  const force = options.force ?? false;
  const existingFeed = await db.transitFeed.findUnique({
    where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
    select: {
      id: true,
      importedAt: true,
      validUntil: true,
      _count: { select: { trips: true, stops: true } },
    },
  });

  const today = warsawClock().date;
  const hasCompleteData = Boolean(
    existingFeed &&
      existingFeed._count.trips > 0 &&
      existingFeed._count.stops > 0 &&
      existingFeed.validUntil &&
      existingFeed.validUntil >= today,
  );

  // Gdy nie wymuszamy importu i baza ma ważne dane, najpierw sprawdzamy HEAD/ETag/Last-Modified.
  const headers: Record<string, string> = {
    "User-Agent": "Pasazer/0.1 (Szczecin transit assistant)",
  };
  if (!force && hasCompleteData && existingFeed) {
    if (globalForSync.__pasazerLastKnownEtag) headers["If-None-Match"] = globalForSync.__pasazerLastKnownEtag;
    headers["If-Modified-Since"] = existingFeed.importedAt.toUTCString();
  }

  const response = await fetch(zditm.feeds.staticSchedule, {
    headers,
    signal: AbortSignal.timeout(30_000),
  });

  if (response.status === 304 && hasCompleteData) {
    return { status: "skipped", reason: "Plik GTFS ZDiTM nie zmienił się od ostatniego importu (HTTP 304)." };
  }
  if (!response.ok) {
    throw new Error(`Nie udało się pobrać GTFS ZDiTM: HTTP ${response.status}`);
  }

  const remoteLastModified = response.headers.get("last-modified");
  if (!force && hasCompleteData && existingFeed && remoteLastModified) {
    const remoteDate = new Date(remoteLastModified);
    if (!Number.isNaN(remoteDate.getTime()) && remoteDate <= existingFeed.importedAt) {
      return { status: "skipped", reason: "Rozkład w bazie jest aktualny względem nagłówka Last-Modified ZDiTM." };
    }
  }

  const zip = new AdmZip(Buffer.from(await response.arrayBuffer()));
  const stopRows = parseCsv(feedText(zip, "stops.txt"));
  const routeRows = parseCsv(feedText(zip, "routes.txt"));
  const tripRows = parseCsv(feedText(zip, "trips.txt"));
  const stopTimeRows = parseCsv(feedText(zip, "stop_times.txt"));
  const calendarRows = parseCsv(feedText(zip, "calendar.txt"));
  const exceptionRows = parseCsv(feedText(zip, "calendar_dates.txt"));

  const validDates: Date[] = [];
  const parsedCalendars = calendarRows.flatMap((calendar) => {
    const startDate = gtfsDate(calendar.start_date);
    const endDate = gtfsDate(calendar.end_date);
    if (!calendar.service_id || !startDate || !endDate) return [];
    validDates.push(startDate, endDate);
    return [{
      serviceId: calendar.service_id,
      monday: calendar.monday === "1",
      tuesday: calendar.tuesday === "1",
      wednesday: calendar.wednesday === "1",
      thursday: calendar.thursday === "1",
      friday: calendar.friday === "1",
      saturday: calendar.saturday === "1",
      sunday: calendar.sunday === "1",
      startDate,
      endDate,
    }];
  });

  const parsedExceptions = exceptionRows.flatMap((exception) => {
    const date = gtfsDate(exception.date);
    const exceptionType = Number(exception.exception_type);
    if (!exception.service_id || !date || !Number.isInteger(exceptionType)) return [];
    validDates.push(date);
    return [{ serviceId: exception.service_id, date, exceptionType }];
  });

  let minValidTs = Number.POSITIVE_INFINITY;
  let maxValidTs = Number.NEGATIVE_INFINITY;
  for (const d of validDates) {
    const ts = d.getTime();
    if (ts < minValidTs) minValidTs = ts;
    if (ts > maxValidTs) maxValidTs = ts;
  }
  const validFrom = Number.isFinite(minValidTs) ? new Date(minValidTs) : null;
  const validUntil = Number.isFinite(maxValidTs) ? new Date(maxValidTs) : null;

  const feed = await db.transitFeed.upsert({
    where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
    create: {
      provider: zditm.agency,
      city: "Szczecin",
      staticUrl: zditm.feeds.staticSchedule,
      license: zditm.license,
      validFrom,
      validUntil,
    },
    update: {
      staticUrl: zditm.feeds.staticSchedule,
      license: zditm.license,
    },
  });

  // Deduplikacja po externalId (PostgreSQL ON CONFLICT wymaga unikalnych kluczy w jednym batchu)
  const stops = Array.from(
    new Map(
      stopRows.flatMap((stop) => {
        const latitude = Number(stop.stop_lat);
        const longitude = Number(stop.stop_lon);
        if (!stop.stop_id || !stop.stop_name || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];
        return [[
          stop.stop_id,
          {
            feedId: feed.id,
            externalId: stop.stop_id,
            name: stop.stop_name,
            latitude: latitude.toFixed(6),
            longitude: longitude.toFixed(6),
            parentExternalId: stop.parent_station || null,
          },
        ] as const];
      }),
    ).values(),
  );

  const typeByGtfsCode: Record<string, "BUS" | "TRAM" | "TRAIN" | "COACH" | "FERRY"> = {
    "0": "TRAM",
    "2": "TRAIN",
    "3": "BUS",
    "4": "FERRY",
  };

  const routes = Array.from(
    new Map(
      routeRows.flatMap((route) => {
        const mode = typeByGtfsCode[route.route_type];
        if (!route.route_id || !route.route_short_name || !mode) return [];
        return [[
          route.route_id,
          {
            feedId: feed.id,
            externalId: route.route_id,
            shortName: route.route_short_name,
            longName: route.route_long_name || null,
            mode,
            color: route.route_color || null,
          },
        ] as const];
      }),
    ).values(),
  );

  // Masowy UPSERT przystanków i linii (4 zapytania zamiast 1700 — działa błyskawicznie nawet przez WAN Neon/CI!)
  for (const batch of chunks(stops, 500)) {
    const values = batch.map(
      (stop) =>
        Prisma.sql`(${randomUUID()}, ${stop.feedId}, ${stop.externalId}, ${stop.name}, CAST(${stop.latitude} AS DECIMAL(9,6)), CAST(${stop.longitude} AS DECIMAL(9,6)), ${stop.parentExternalId})`,
    );
    await db.$executeRaw`
      INSERT INTO "Stop" ("id", "feedId", "externalId", "name", "latitude", "longitude", "parentExternalId")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("feedId", "externalId") DO UPDATE SET
        "name" = EXCLUDED."name",
        "latitude" = EXCLUDED."latitude",
        "longitude" = EXCLUDED."longitude",
        "parentExternalId" = EXCLUDED."parentExternalId"
    `;
  }

  for (const batch of chunks(routes, 500)) {
    const values = batch.map(
      (route) =>
        Prisma.sql`(${randomUUID()}, ${route.feedId}, ${route.externalId}, ${route.shortName}, ${route.longName}, CAST(${route.mode} AS "TransitMode"), ${route.color})`,
    );
    await db.$executeRaw`
      INSERT INTO "Route" ("id", "feedId", "externalId", "shortName", "longName", "mode", "color")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("feedId", "externalId") DO UPDATE SET
        "shortName" = EXCLUDED."shortName",
        "longName" = EXCLUDED."longName",
        "mode" = EXCLUDED."mode",
        "color" = EXCLUDED."color"
    `;
  }

  const [storedRoutes, storedStops] = await Promise.all([
    db.route.findMany({ where: { feedId: feed.id }, select: { id: true, externalId: true } }),
    db.stop.findMany({ where: { feedId: feed.id }, select: { id: true, externalId: true } }),
  ]);
  const routeIdByExternalId = new Map(storedRoutes.map((route) => [route.externalId, route.id]));
  const stopIdByExternalId = new Map(storedStops.map((stop) => [stop.externalId, stop.id]));

  const trips = tripRows.flatMap((trip) => {
    const routeId = routeIdByExternalId.get(trip.route_id);
    if (!routeId || !trip.trip_id || !trip.service_id) return [];
    const parsedDirection = trip.direction_id !== undefined && trip.direction_id !== "" ? Number(trip.direction_id) : null;
    const directionId = parsedDirection !== null && Number.isInteger(parsedDirection) ? parsedDirection : null;
    return [{
      feedId: feed.id,
      routeId,
      externalId: trip.trip_id,
      serviceId: trip.service_id,
      headsign: trip.trip_headsign || null,
      directionId,
      shapeExternalId: trip.shape_id || null,
    }];
  });

  const calendars = parsedCalendars.map((calendar) => ({ ...calendar, feedId: feed.id }));
  const exceptions = parsedExceptions.map((exception) => ({ ...exception, feedId: feed.id }));

  // Atomowa wymiana kalendarzy, kursów i godzin odjazdów: dzięki MVCC w PostgreSQL
  // aktywni użytkownicy widzą poprzedni kompletny rozkład aż do zatwierdzenia transakcji.
  let insertedStopTimesCount = 0;

  await db.$transaction(
    async (tx) => {
      await tx.serviceCalendar.deleteMany({ where: { feedId: feed.id } });
      await tx.serviceException.deleteMany({ where: { feedId: feed.id } });
      if (calendars.length) {
        for (const batch of chunks(calendars, 1_000)) {
          await tx.serviceCalendar.createMany({ data: batch });
        }
      }
      if (exceptions.length) {
        for (const batch of chunks(exceptions, 1_000)) {
          await tx.serviceException.createMany({ data: batch });
        }
      }

      await tx.trip.deleteMany({ where: { feedId: feed.id } });
      for (const batch of chunks(trips, 3_000)) {
        await tx.trip.createMany({ data: batch });
      }

      const storedTrips = await tx.trip.findMany({
        where: { feedId: feed.id },
        select: { id: true, externalId: true },
      });
      const tripIdByExternalId = new Map(storedTrips.map((trip) => [trip.externalId, trip.id]));

      const stopTimes = stopTimeRows.flatMap((stopTime) => {
        const tripId = tripIdByExternalId.get(stopTime.trip_id);
        const stopId = stopIdByExternalId.get(stopTime.stop_id);
        const sequence = Number(stopTime.stop_sequence);
        if (!tripId || !stopId || !Number.isInteger(sequence)) return [];
        return [{
          tripId,
          stopId,
          sequence,
          arrivalSeconds: timeToSeconds(stopTime.arrival_time),
          departureSeconds: timeToSeconds(stopTime.departure_time),
          pickupAllowed: stopTime.pickup_type !== "1",
          dropOffAllowed: stopTime.drop_off_type !== "1",
        }];
      });

      insertedStopTimesCount = stopTimes.length;
      for (const batch of chunks(stopTimes, 5_000)) {
        await tx.stopTime.createMany({ data: batch });
      }

      await tx.transitFeed.update({
        where: { id: feed.id },
        data: {
          importedAt: new Date(),
          validFrom,
          validUntil,
        },
      });
    },
    { maxWait: 20_000, timeout: 300_000 },
  );

  globalForSync.__pasazerLastKnownEtag = response.headers.get("etag");
  invalidateGtfsShapesCache();
  invalidateRaptorCache();
  invalidateStopsSearchIndex();

  return {
    status: "imported",
    stops: stops.length,
    routes: routes.length,
    trips: trips.length,
    stopTimes: insertedStopTimesCount,
    validFrom: validFrom ? validFrom.toISOString().slice(0, 10) : null,
    validUntil: validUntil ? validUntil.toISOString().slice(0, 10) : null,
  };
}

/**
 * Synchronizuje statyczny rozkład GTFS ZDiTM z bazą PostgreSQL.
 * Równoległe wywołania współdzielą jedną operację (brak wyścigu zapisów).
 */
export function syncZditmNetwork(options: { force?: boolean } = {}): Promise<SyncResult> {
  if (!globalForSync.__pasazerInFlightSync) {
    globalForSync.__pasazerInFlightSync = runSync(options).finally(() => {
      globalForSync.__pasazerInFlightSync = null;
    });
  }
  return globalForSync.__pasazerInFlightSync;
}
