import "dotenv/config";
import AdmZip from "adm-zip";

import { db } from "../src/lib/db";
import { zditm } from "../src/lib/zditm/config";

type CsvRow = Record<string, string>;

function parseCsv(input: string): CsvRow[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (character === '"') {
      if (quoted && input[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      row.push(value);
      value = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      row.push(value);
      if (row.some(Boolean)) rows.push(row);
      row = [];
      value = "";
    } else {
      value += character;
    }
  }

  if (value || row.length) rows.push([...row, value]);
  const [headers = [], ...values] = rows;
  return values.map((line) => Object.fromEntries(headers.map((header, index) => [header, line[index] ?? ""])));
}

function feedText(zip: AdmZip, filename: string) {
  const entry = zip.getEntry(filename);
  if (!entry) throw new Error(`Brak pliku ${filename} w GTFS ZDiTM.`);
  return entry.getData().toString("utf8");
}

function chunks<T>(items: T[], size: number) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}

function timeToSeconds(value: string) {
  const [hours, minutes, seconds] = value.split(":").map(Number);
  if (![hours, minutes, seconds].every(Number.isFinite)) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

function gtfsDate(value: string) {
  if (!/^\d{8}$/.test(value)) return null;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  const date = new Date(Date.UTC(year, month - 1, day));
  return Number.isNaN(date.getTime()) ? null : date;
}

async function main() {
  const response = await fetch(zditm.feeds.staticSchedule, {
    headers: { "User-Agent": "Pasazer/0.1 (development)" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Nie udało się pobrać GTFS: HTTP ${response.status}`);

  const zip = new AdmZip(Buffer.from(await response.arrayBuffer()));
  const stopRows = parseCsv(feedText(zip, "stops.txt"));
  const routeRows = parseCsv(feedText(zip, "routes.txt"));
  const tripRows = parseCsv(feedText(zip, "trips.txt"));
  const stopTimeRows = parseCsv(feedText(zip, "stop_times.txt"));
  const calendarRows = parseCsv(feedText(zip, "calendar.txt"));
  const exceptionRows = parseCsv(feedText(zip, "calendar_dates.txt"));

  const feed = await db.transitFeed.upsert({
    where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
    create: {
      provider: zditm.agency,
      city: "Szczecin",
      staticUrl: zditm.feeds.staticSchedule,
      license: zditm.license,
    },
    update: {
      staticUrl: zditm.feeds.staticSchedule,
      license: zditm.license,
      importedAt: new Date(),
    },
  });

  const stops = stopRows.flatMap((stop) => {
    const latitude = Number(stop.stop_lat);
    const longitude = Number(stop.stop_lon);
    if (!stop.stop_id || !stop.stop_name || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];
    return [{
      feedId: feed.id,
      externalId: stop.stop_id,
      name: stop.stop_name,
      latitude: latitude.toFixed(6),
      longitude: longitude.toFixed(6),
      parentExternalId: stop.parent_station || null,
    }];
  });

  const routes = routeRows.flatMap((route) => {
    const typeByGtfsCode: Record<string, "BUS" | "TRAM" | "TRAIN" | "COACH" | "FERRY"> = {
      "0": "TRAM",
      "2": "TRAIN",
      "3": "BUS",
      "4": "FERRY",
    };
    const mode = typeByGtfsCode[route.route_type];
    if (!route.route_id || !route.route_short_name || !mode) return [];
    return [{
      feedId: feed.id,
      externalId: route.route_id,
      shortName: route.route_short_name,
      longName: route.route_long_name || null,
      mode,
      color: route.route_color || null,
    }];
  });

  const calendars = calendarRows.flatMap((calendar) => {
    const startDate = gtfsDate(calendar.start_date);
    const endDate = gtfsDate(calendar.end_date);
    if (!calendar.service_id || !startDate || !endDate) return [];
    return [{
      feedId: feed.id,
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
  const exceptions = exceptionRows.flatMap((exception) => {
    const date = gtfsDate(exception.date);
    const exceptionType = Number(exception.exception_type);
    if (!exception.service_id || !date || !Number.isFinite(exceptionType)) return [];
    return [{ feedId: feed.id, serviceId: exception.service_id, date, exceptionType }];
  });

  for (const batch of chunks(stops, 100)) {
    await db.$transaction(batch.map((stop) => db.stop.upsert({
      where: { feedId_externalId: { feedId: stop.feedId, externalId: stop.externalId } },
      create: stop,
      update: { name: stop.name, latitude: stop.latitude, longitude: stop.longitude, parentExternalId: stop.parentExternalId },
    })));
  }

  for (const batch of chunks(routes, 100)) {
    await db.$transaction(batch.map((route) => db.route.upsert({
      where: { feedId_externalId: { feedId: route.feedId, externalId: route.externalId } },
      create: route,
      update: { shortName: route.shortName, longName: route.longName, mode: route.mode, color: route.color },
    })));
  }

  await db.serviceCalendar.deleteMany({ where: { feedId: feed.id } });
  await db.serviceException.deleteMany({ where: { feedId: feed.id } });
  if (calendars.length) await db.serviceCalendar.createMany({ data: calendars });
  if (exceptions.length) await db.serviceException.createMany({ data: exceptions });

  // Kursy i ich czasy są wymieniane jako całość — nie dotykamy przystanków,
  // linii ani późniejszych danych prywatnych użytkownika.
  await db.trip.deleteMany({ where: { feedId: feed.id } });

  const storedRoutes = await db.route.findMany({
    where: { feedId: feed.id },
    select: { id: true, externalId: true },
  });
  const routeIdByExternalId = new Map(storedRoutes.map((route) => [route.externalId, route.id]));

  const trips = tripRows.flatMap((trip) => {
    const routeId = routeIdByExternalId.get(trip.route_id);
    if (!routeId || !trip.trip_id || !trip.service_id) return [];
    return [{
      feedId: feed.id,
      routeId,
      externalId: trip.trip_id,
      serviceId: trip.service_id,
      headsign: trip.trip_headsign || null,
      directionId: trip.direction_id === "" ? null : Number(trip.direction_id),
      shapeExternalId: trip.shape_id || null,
    }];
  });
  for (const batch of chunks(trips, 1_000)) {
    await db.trip.createMany({ data: batch });
  }

  const [storedTrips, storedStops] = await Promise.all([
    db.trip.findMany({ where: { feedId: feed.id }, select: { id: true, externalId: true } }),
    db.stop.findMany({ where: { feedId: feed.id }, select: { id: true, externalId: true } }),
  ]);
  const tripIdByExternalId = new Map(storedTrips.map((trip) => [trip.externalId, trip.id]));
  const stopIdByExternalId = new Map(storedStops.map((stop) => [stop.externalId, stop.id]));
  const stopTimes = stopTimeRows.flatMap((stopTime) => {
    const tripId = tripIdByExternalId.get(stopTime.trip_id);
    const stopId = stopIdByExternalId.get(stopTime.stop_id);
    const sequence = Number(stopTime.stop_sequence);
    if (!tripId || !stopId || !Number.isFinite(sequence)) return [];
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
  for (const batch of chunks(stopTimes, 2_000)) {
    await db.stopTime.createMany({ data: batch });
  }

  console.log(`Zaimportowano: ${stops.length} przystanków, ${routes.length} linii, ${trips.length} kursów i ${stopTimes.length} odjazdów ZDiTM.`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
