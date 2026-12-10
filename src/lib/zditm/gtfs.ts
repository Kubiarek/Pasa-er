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

// Współdzielony cache na `globalThis`, żeby `instrumentation.ts`, `/api/plan/geometry`,
// `/api/zditm/network` i `/api/zditm/vehicles/[id]` współdzieliły JEDNO pobranie GTFS zamiast pobierać ZIP od zera!
const globalForGtfs = globalThis as unknown as {
  __pasazerGtfsShapesCache?: CachedShapes | null;
  __pasazerGtfsShapesInFlight?: Promise<CachedShapes> | null;
};

function getCachedShapes(): CachedShapes | null {
  return globalForGtfs.__pasazerGtfsShapesCache ?? null;
}

function setCachedShapes(val: CachedShapes | null) {
  globalForGtfs.__pasazerGtfsShapesCache = val;
}

function getInFlightShapes(): Promise<CachedShapes> | null {
  return globalForGtfs.__pasazerGtfsShapesInFlight ?? null;
}

function setInFlightShapes(val: Promise<CachedShapes> | null) {
  globalForGtfs.__pasazerGtfsShapesInFlight = val;
}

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

  // Szybki parser `shapes.txt` bez tworzenia 250 tys. obiektów CSV (ok. 10x szybszy niż generyczny parseCsv!)
  const rawPointsByShapeId = new Map<string, { sequence: number; point: [number, number] }[]>();
  const shapesText = fileText(zip, "shapes.txt");
  const firstNewline = shapesText.indexOf("\n");
  if (firstNewline !== -1) {
    const headerCols = shapesText
      .slice(0, firstNewline)
      .replace(/^\uFEFF/, "")
      .trim()
      .split(",")
      .map((c) => c.trim().replace(/^"|"$/g, ""));
    const idCol = headerCols.indexOf("shape_id");
    const latCol = headerCols.indexOf("shape_pt_lat");
    const lonCol = headerCols.indexOf("shape_pt_lon");
    const seqCol = headerCols.indexOf("shape_pt_sequence");

    if (idCol !== -1 && latCol !== -1 && lonCol !== -1 && seqCol !== -1) {
      let lineStart = firstNewline + 1;
      const len = shapesText.length;
      while (lineStart < len) {
        let lineEnd = shapesText.indexOf("\n", lineStart);
        if (lineEnd === -1) lineEnd = len;
        let line = shapesText.slice(lineStart, lineEnd);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        lineStart = lineEnd + 1;
        if (!line) continue;

        const parts = line.split(",");
        const shapeId = parts[idCol];
        if (!shapeId || !wantedShapeIds.has(shapeId)) continue;
        const latitude = Number(parts[latCol]);
        const longitude = Number(parts[lonCol]);
        const sequence = Number(parts[seqCol]);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(sequence)) continue;

        let list = rawPointsByShapeId.get(shapeId);
        if (!list) {
          list = [];
          rawPointsByShapeId.set(shapeId, list);
        }
        list.push({ sequence, point: [longitude, latitude] });
      }
    }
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
  const existing = getCachedShapes();
  if (existing && Date.now() - existing.fetchedAt < SHAPES_TTL_MS) {
    return existing;
  }

  let promise = getInFlightShapes();
  if (!promise) {
    promise = downloadShapes(existing)
      .then((fresh) => {
        setCachedShapes(fresh);
        return fresh;
      })
      .catch((error: unknown) => {
        // Jeśli mamy starszą wersję w cache, zwróć ją zamiast całkowicie psuć mapę.
        const fallback = getCachedShapes();
        if (fallback) return fallback;
        throw error;
      })
      .finally(() => {
        setInFlightShapes(null);
      });
    setInFlightShapes(promise);
  }

  return promise;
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

export function prewarmGtfsShapes() {
  // Na Vercel Serverless CPU zamraża się natychmiast po odpowiedzi HTTP — nie wolno odpalać `void` pobierania w tle!
  if (process.env.VERCEL === "1") return;
  const existing = getCachedShapes();
  if (existing && Date.now() - existing.fetchedAt < SHAPES_TTL_MS) return;
  if (getInFlightShapes()) return;
  void getShapesIndex().catch(() => {
    // Ciche rozgrzewanie w tle — przy błędzie ponowi się przy pierwszym zapytaniu
  });
}

export function invalidateGtfsShapesCache() {
  setCachedShapes(null);
}
