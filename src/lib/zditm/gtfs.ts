import AdmZip from "adm-zip";

import { zditm } from "./config";
import { parseCsv } from "./csv";

export type RouteShape = {
  line: string;
  shapeId: string;
  points: [number, number][];
};

type CachedShapes = {
  fetchedAt: number;
  etag: string | null;
  lastModified: string | null;
  pointsByShapeId: Map<string, [number, number][]>;
  shapeIdByTripId: Map<string, string>;
  defaultShapeIdByLine: Map<string, string>;
};

const SHAPES_TTL_MS = 6 * 3_600_000; // 6 godzin

let cached: CachedShapes | null = null;
let inFlight: Promise<CachedShapes> | null = null;

function fileText(zip: AdmZip, filename: string): string {
  const entry = zip.getEntry(filename);
  if (!entry) throw new Error(`Brak pliku ${filename} w archiwum GTFS ZDiTM.`);
  return entry.getData().toString("utf8");
}

async function downloadShapes(previous: CachedShapes | null): Promise<CachedShapes> {
  const headers: Record<string, string> = {
    "User-Agent": "Pasazer/0.1 (Szczecin transit assistant)",
  };
  if (previous?.etag) headers["If-None-Match"] = previous.etag;
  if (previous?.lastModified) headers["If-Modified-Since"] = previous.lastModified;

  const response = await fetch(zditm.feeds.staticSchedule, {
    headers,
    signal: AbortSignal.timeout(25_000),
  });

  if (response.status === 304 && previous) {
    return { ...previous, fetchedAt: Date.now() };
  }
  if (!response.ok) {
    throw new Error(`Nie udało się pobrać pliku GTFS ZDiTM (HTTP ${response.status}).`);
  }

  const zip = new AdmZip(Buffer.from(await response.arrayBuffer()));
  const routeLineById = new Map<string, string>();
  for (const route of parseCsv(fileText(zip, "routes.txt"))) {
    if (route.route_id && route.route_short_name) {
      routeLineById.set(route.route_id, route.route_short_name);
    }
  }

  const shapeIdByTripId = new Map<string, string>();
  const defaultShapeIdByLine = new Map<string, string>();
  const wantedShapeIds = new Set<string>();

  for (const trip of parseCsv(fileText(zip, "trips.txt"))) {
    if (!trip.trip_id || !trip.shape_id) continue;
    shapeIdByTripId.set(trip.trip_id, trip.shape_id);
    wantedShapeIds.add(trip.shape_id);

    const line = routeLineById.get(trip.route_id);
    if (line && !defaultShapeIdByLine.has(line.toUpperCase())) {
      defaultShapeIdByLine.set(line.toUpperCase(), trip.shape_id);
    }
  }

  const rawPointsByShapeId = new Map<string, { sequence: number; point: [number, number] }[]>();
  for (const row of parseCsv(fileText(zip, "shapes.txt"))) {
    if (!wantedShapeIds.has(row.shape_id)) continue;
    const latitude = Number(row.shape_pt_lat);
    const longitude = Number(row.shape_pt_lon);
    const sequence = Number(row.shape_pt_sequence);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(sequence)) continue;

    let list = rawPointsByShapeId.get(row.shape_id);
    if (!list) {
      list = [];
      rawPointsByShapeId.set(row.shape_id, list);
    }
    list.push({ sequence, point: [longitude, latitude] });
  }

  const pointsByShapeId = new Map<string, [number, number][]>();
  for (const [shapeId, entries] of rawPointsByShapeId) {
    entries.sort((a, b) => a.sequence - b.sequence);
    if (entries.length > 1) {
      pointsByShapeId.set(shapeId, entries.map((entry) => entry.point));
    }
  }

  return {
    fetchedAt: Date.now(),
    etag: response.headers.get("etag"),
    lastModified: response.headers.get("last-modified"),
    pointsByShapeId,
    shapeIdByTripId,
    defaultShapeIdByLine,
  };
}

async function getShapesIndex(): Promise<CachedShapes> {
  if (cached && Date.now() - cached.fetchedAt < SHAPES_TTL_MS) {
    return cached;
  }

  if (!inFlight) {
    inFlight = downloadShapes(cached)
      .then((fresh) => {
        cached = fresh;
        return fresh;
      })
      .catch((error: unknown) => {
        // Jeśli mamy starszą wersję w cache, zwróć ją zamiast całkowicie psuć mapę.
        if (cached) return cached;
        throw error;
      })
      .finally(() => {
        inFlight = null;
      });
  }

  return inFlight;
}

/**
 * Zwraca geometrię trasy dla konkretnego kursu (wariantu kierunku), konkretnego
 * `shapeId` lub domyślnego wariantu linii.
 */
export async function getRouteShape(options: {
  line: string;
  tripId?: string | null;
  shapeId?: string | null;
}): Promise<RouteShape | null> {
  const index = await getShapesIndex();
  const resolvedShapeId =
    (options.shapeId && index.pointsByShapeId.has(options.shapeId) ? options.shapeId : null) ??
    (options.tripId ? index.shapeIdByTripId.get(options.tripId) ?? null : null) ??
    index.defaultShapeIdByLine.get(options.line.toUpperCase()) ??
    null;

  if (!resolvedShapeId) return null;
  const points = index.pointsByShapeId.get(resolvedShapeId);
  if (!points || points.length < 2) return null;
  return { line: options.line, shapeId: resolvedShapeId, points };
}

export function invalidateGtfsShapesCache() {
  cached = null;
}
