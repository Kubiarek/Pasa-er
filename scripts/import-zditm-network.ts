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

async function main() {
  const response = await fetch(zditm.feeds.staticSchedule, {
    headers: { "User-Agent": "Pasazer/0.1 (development)" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Nie udało się pobrać GTFS: HTTP ${response.status}`);

  const zip = new AdmZip(Buffer.from(await response.arrayBuffer()));
  const stopRows = parseCsv(feedText(zip, "stops.txt"));
  const routeRows = parseCsv(feedText(zip, "routes.txt"));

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

  console.log(`Zaimportowano: ${stops.length} przystanków i ${routes.length} linii ZDiTM.`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
