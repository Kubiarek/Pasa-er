import AdmZip from "adm-zip";

import { zditm } from "./config";

type CsvRow = Record<string, string>;

export type Stop = { id: string; name: string; latitude: number; longitude: number };
export type RouteShape = { line: string; points: [number, number][] };

export type TransitNetwork = {
  stops: Stop[];
  routes: { line: string; type: string }[];
  shapesByLine: Map<string, RouteShape>;
};

let cachedNetwork: Promise<TransitNetwork> | undefined;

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
      } else quoted = !quoted;
    } else if (character === "," && !quoted) {
      row.push(value);
      value = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      row.push(value);
      if (row.some(Boolean)) rows.push(row);
      row = [];
      value = "";
    } else value += character;
  }
  if (value || row.length) rows.push([...row, value]);

  const [headers = [], ...values] = rows;
  return values.map((line) => Object.fromEntries(headers.map((header, index) => [header, line[index] ?? ""])));
}

function fileText(zip: AdmZip, filename: string) {
  const entry = zip.getEntry(filename);
  if (!entry) throw new Error(`Missing GTFS file: ${filename}`);
  return entry.getData().toString("utf8");
}

async function loadNetwork(): Promise<TransitNetwork> {
  const response = await fetch(zditm.feeds.staticSchedule, {
    headers: { "User-Agent": "Pasazer/0.1 (development)" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error("Could not download the ZDiTM GTFS feed");

  const zip = new AdmZip(Buffer.from(await response.arrayBuffer()));
  const stops = parseCsv(fileText(zip, "stops.txt")).flatMap((stop) => {
    const latitude = Number(stop.stop_lat);
    const longitude = Number(stop.stop_lon);
    if (!stop.stop_id || !stop.stop_name || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];
    return [{ id: stop.stop_id, name: stop.stop_name, latitude, longitude }];
  });

  const routes = parseCsv(fileText(zip, "routes.txt"))
    .filter((route) => route.route_short_name)
    .map((route) => ({ id: route.route_id, line: route.route_short_name, type: route.route_type }));
  const routeById = new Map(routes.map((route) => [route.id, route]));
  const trips = parseCsv(fileText(zip, "trips.txt"));
  const firstShapeByLine = new Map<string, string>();
  for (const trip of trips) {
    const route = routeById.get(trip.route_id);
    if (route && trip.shape_id && !firstShapeByLine.has(route.line)) firstShapeByLine.set(route.line, trip.shape_id);
  }

  const wantedShapeIds = new Set(firstShapeByLine.values());
  const pointsByShapeId = new Map<string, { sequence: number; point: [number, number] }[]>();
  for (const shape of parseCsv(fileText(zip, "shapes.txt"))) {
    if (!wantedShapeIds.has(shape.shape_id)) continue;
    const latitude = Number(shape.shape_pt_lat);
    const longitude = Number(shape.shape_pt_lon);
    const sequence = Number(shape.shape_pt_sequence);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(sequence)) continue;
    pointsByShapeId.set(shape.shape_id, [...(pointsByShapeId.get(shape.shape_id) ?? []), { sequence, point: [longitude, latitude] }]);
  }

  const shapesByLine = new Map<string, RouteShape>();
  for (const [line, shapeId] of firstShapeByLine) {
    const points = (pointsByShapeId.get(shapeId) ?? []).sort((a, b) => a.sequence - b.sequence).map(({ point }) => point);
    if (points.length > 1) shapesByLine.set(line, { line, points });
  }

  return { stops, routes: routes.map(({ line, type }) => ({ line, type })), shapesByLine };
}

export function getTransitNetwork() {
  cachedNetwork ??= loadNetwork();
  return cachedNetwork;
}
