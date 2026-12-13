import { randomUUID } from "node:crypto";
import AdmZip from "adm-zip";

import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { invalidateRaptorCache } from "@/lib/zditm/raptor";
import { shiftDateKey, warsawClock } from "@/lib/zditm/service-date";
import { invalidateStopsSearchIndex } from "@/lib/zditm/stops-index";
import { isInRailRegion, polishRailConfig, RAIL_STOP_PREFIX } from "./config";
import { invalidateRailRealtimeCache } from "./realtime";
import { invalidateRailShapesCache, type RailShapeLatLng } from "./shapes";

export type RailSyncResult =
  | { status: "skipped"; reason: string }
  | {
      status: "imported";
      stops: number;
      routes: number;
      trips: number;
      stopTimes: number;
      shapes: number;
      validFrom: string | null;
      validUntil: string | null;
    };

const globalForRailSync = globalThis as unknown as {
  __pasazerInFlightRailSync?: Promise<RailSyncResult> | null;
  __pasazerRailLastEtag?: string | null;
};

function chunks<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, idx) => items.slice(idx * size, (idx + 1) * size));
}

function timeToSeconds(value: string): number | null {
  if (!value) return null;
  const parts = value.split(":").map(Number);
  if (parts.length !== 3 || !parts.every(Number.isFinite)) return null;
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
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

/**
 * Szybki parser jednego wiersza CSV (obsługuje pola w cudzysłowach i przecinki wewnątrz nazw),
 * nie alokuje obiektów — świetny dla dużych plików GTFS (450k wierszy stop_times / 1.5M wierszy shapes).
 */
function splitCsvLine(line: string): string[] {
  if (!line.includes('"')) {
    return line.split(",");
  }
  const fields: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      fields.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function titleCaseTrainName(raw: string): string {
  const clean = raw.trim();
  if (!clean) return "";
  return clean
    .toLocaleLowerCase("pl-PL")
    .split(/(\s+|-)/)
    .map((part) => (part.length > 0 && !/^\s+$|^-$/.test(part) ? part[0].toLocaleUpperCase("pl-PL") + part.slice(1) : part))
    .join("");
}

/**
 * Upraszczanie polilinii torów algorytmem Ramer-Douglas-Peucker (~30 m tolerancji w stopniach),
 * redukuje rozmiar `shapes.txt` o ~85% przy zachowaniu idealnie gładkich łuków torów na mapie Leaflet.
 */
function perpendicularDistSq(p: RailShapeLatLng, a: RailShapeLatLng, b: RailShapeLatLng): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) {
    const px = p[0] - a[0];
    const py = p[1] - a[1];
    return px * px + py * py;
  }
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  const projX = a[0] + t * dx;
  const projY = a[1] + t * dy;
  const ex = p[0] - projX;
  const ey = p[1] - projY;
  return ex * ex + ey * ey;
}

function simplifyPolyline(points: RailShapeLatLng[], toleranceDeg: number): RailShapeLatLng[] {
  if (points.length <= 2) return points;
  const tolSq = toleranceDeg * toleranceDeg;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxDistSq = 0;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i += 1) {
      const d = perpendicularDistSq(points[i], points[start], points[end]);
      if (d > maxDistSq) {
        maxDistSq = d;
        maxIdx = i;
      }
    }
    if (maxDistSq > tolSq && maxIdx !== -1) {
      keep[maxIdx] = 1;
      if (maxIdx - start > 1) stack.push([start, maxIdx]);
      if (end - maxIdx > 1) stack.push([maxIdx, end]);
    }
  }

  const out: RailShapeLatLng[] = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i]) {
      out.push([Number(points[i][0].toFixed(5)), Number(points[i][1].toFixed(5))]);
    }
  }
  return out;
}

async function runRailSync(options: { force?: boolean }): Promise<RailSyncResult> {
  const force = options.force ?? false;
  const existingFeed = await db.transitFeed.findUnique({
    where: { provider_city: { provider: polishRailConfig.provider, city: polishRailConfig.region } },
    select: {
      id: true,
      importedAt: true,
      validUntil: true,
      _count: { select: { trips: true, stops: true, routeShapes: true } },
    },
  });

  const clock = warsawClock();
  const hasCompleteData = Boolean(
    existingFeed &&
      existingFeed._count.trips > 0 &&
      existingFeed._count.stops > 0 &&
      existingFeed._count.routeShapes > 0 &&
      existingFeed.validUntil &&
      existingFeed.validUntil >= clock.date,
  );

  const headers: Record<string, string> = {
    "User-Agent": "Pasazer-Szczecin/0.2 (Szczecin transit assistant)",
  };
  if (!force && hasCompleteData && existingFeed) {
    if (globalForRailSync.__pasazerRailLastEtag) headers["If-None-Match"] = globalForRailSync.__pasazerRailLastEtag;
    headers["If-Modified-Since"] = existingFeed.importedAt.toUTCString();
  }

  const response = await fetch(polishRailConfig.feeds.staticGtfs, {
    headers,
    signal: AbortSignal.timeout(90_000),
  });

  if (response.status === 304 && hasCompleteData) {
    return { status: "skipped", reason: "Paczka Polish Trains GTFS nie zmieniła się od ostatniego importu (HTTP 304)." };
  }
  if (!response.ok) {
    throw new Error(`Nie udało się pobrać Polish Trains GTFS (HTTP ${response.status}).`);
  }

  const remoteLastModified = response.headers.get("last-modified");
  if (!force && hasCompleteData && existingFeed && remoteLastModified) {
    const remoteDate = new Date(remoteLastModified);
    if (!Number.isNaN(remoteDate.getTime()) && remoteDate <= existingFeed.importedAt) {
      return { status: "skipped", reason: "Rozkład kolejowy w bazie jest aktualny względem Last-Modified." };
    }
  }

  const zip = new AdmZip(Buffer.from(await response.arrayBuffer()));
  const getText = (name: string): string => {
    const entry = zip.getEntry(name);
    if (!entry) throw new Error(`Brak pliku ${name} w Polish Trains GTFS.`);
    return entry.getData().toString("utf8").replace(/^\uFEFF/, "");
  };

  // 1. Wczytaj stacje w województwie zachodniopomorskim (regionBbox)
  const stopsText = getText("stops.txt");
  const stopLines = stopsText.split(/\r?\n/);
  const stopHdr = splitCsvLine(stopLines[0] ?? "");
  const sIdIdx = stopHdr.indexOf("stop_id");
  const sNameIdx = stopHdr.indexOf("stop_name");
  const sLatIdx = stopHdr.indexOf("stop_lat");
  const sLonIdx = stopHdr.indexOf("stop_lon");
  const sPlatIdx = stopHdr.indexOf("platform_code");

  const regionalStopByRawId = new Map<
    string,
    { rawId: string; name: string; lat: number; lon: number; platformCode: string | null }
  >();
  for (let i = 1; i < stopLines.length; i += 1) {
    const line = stopLines[i];
    if (!line) continue;
    const cols = splitCsvLine(line);
    const rawId = cols[sIdIdx]?.trim();
    const name = cols[sNameIdx]?.trim();
    const lat = Number(cols[sLatIdx]);
    const lon = Number(cols[sLonIdx]);
    if (!rawId || !name || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (!isInRailRegion(lat, lon)) continue;
    regionalStopByRawId.set(rawId, {
      rawId,
      name,
      lat,
      lon,
      platformCode: cols[sPlatIdx]?.trim() || null,
    });
  }

  // 2. Wczytaj linie przewoźników PR (Polregio + SKM Szczecin) oraz IC (PKP Intercity)
  const routeLines = getText("routes.txt").split(/\r?\n/);
  const routeHdr = splitCsvLine(routeLines[0] ?? "");
  const rIdIdx = routeHdr.indexOf("route_id");
  const rAgencyIdx = routeHdr.indexOf("agency_id");
  const rShortIdx = routeHdr.indexOf("route_short_name");
  const rLongIdx = routeHdr.indexOf("route_long_name");
  const rColorIdx = routeHdr.indexOf("route_color");

  const allowedRoutes = new Map<
    string,
    { externalId: string; shortName: string; longName: string | null; color: string | null }
  >();
  for (let i = 1; i < routeLines.length; i += 1) {
    const line = routeLines[i];
    if (!line) continue;
    const cols = splitCsvLine(line);
    const routeId = cols[rIdIdx]?.trim();
    const agencyId = cols[rAgencyIdx]?.trim();
    const shortName = cols[rShortIdx]?.trim();
    if (!routeId || !agencyId || !shortName) continue;
    if (!polishRailConfig.includedAgencies.has(agencyId)) continue;
    allowedRoutes.set(routeId, {
      externalId: routeId,
      shortName,
      longName: cols[rLongIdx]?.trim() || null,
      color: cols[rColorIdx]?.trim() || null,
    });
  }

  // 3. Wczytaj kursy z dozwolonych linii (wraz z oficjalnym kodem/numerem pociągu PKP PLK!)
  const tripLines = getText("trips.txt").split(/\r?\n/);
  const tripHdr = splitCsvLine(tripLines[0] ?? "");
  const tIdIdx = tripHdr.indexOf("trip_id");
  const tRouteIdx = tripHdr.indexOf("route_id");
  const tSvcIdx = tripHdr.indexOf("service_id");
  const tDirIdx = tripHdr.indexOf("direction_id");
  const tShapeIdx = tripHdr.indexOf("shape_id");
  const tShortIdx = tripHdr.indexOf("trip_short_name");
  const tHeadIdx = tripHdr.indexOf("trip_headsign");
  const tCatIdx = tripHdr.indexOf("plk_category_code");
  const tNumIdx = tripHdr.indexOf("plk_train_number");
  const tNameIdx = tripHdr.indexOf("plk_train_name");

  const candidateTrips = new Map<
    string,
    {
      externalId: string;
      routeExternalId: string;
      serviceId: string;
      directionId: number | null;
      shapeExternalId: string | null;
      headsign: string | null;
    }
  >();
  for (let i = 1; i < tripLines.length; i += 1) {
    const line = tripLines[i];
    if (!line) continue;
    const cols = splitCsvLine(line);
    const tripId = cols[tIdIdx]?.trim();
    const routeId = cols[tRouteIdx]?.trim();
    const serviceId = cols[tSvcIdx]?.trim();
    if (!tripId || !routeId || !serviceId || !allowedRoutes.has(routeId)) continue;

    const rawDir = cols[tDirIdx]?.trim();
    const parsedDir = rawDir ? Number(rawDir) : null;
    const directionId = parsedDir !== null && Number.isInteger(parsedDir) ? parsedDir : null;
    const rawHeadsign = cols[tHeadIdx]?.trim() || null;
    const rawTrainName = tNameIdx >= 0 ? cols[tNameIdx]?.trim() || "" : "";
    const niceTrainName = rawTrainName ? titleCaseTrainName(rawTrainName) : "";

    // Oficjalny numer/kod pociągu PKP PLK (np. "IC 81104", "R 88214", "EIC 8100")
    const rawCat = tCatIdx >= 0 ? cols[tCatIdx]?.trim() || "" : "";
    const rawNum = tNumIdx >= 0 ? cols[tNumIdx]?.trim() || "" : "";
    const rawShort = tShortIdx >= 0 ? cols[tShortIdx]?.trim() || "" : "";
    const routeShort = allowedRoutes.get(routeId)?.shortName ?? "";
    let trainCode = "";
    if (rawNum) {
      const prefix = rawCat || routeShort;
      trainCode = prefix && !rawNum.toUpperCase().startsWith(prefix.toUpperCase()) ? `${prefix} ${rawNum}` : rawNum;
    } else if (rawShort && /\d/.test(rawShort)) {
      trainCode = routeShort && !rawShort.toUpperCase().startsWith(routeShort.toUpperCase()) ? `${routeShort} ${rawShort}` : rawShort;
    }

    let headsign =
      rawHeadsign && niceTrainName && !rawHeadsign.toLowerCase().includes(niceTrainName.toLowerCase())
        ? `${rawHeadsign} · ${niceTrainName}`
        : rawHeadsign;
    if (headsign && trainCode) {
      headsign = `${headsign} [${trainCode}]`;
    }

    candidateTrips.set(tripId, {
      externalId: tripId,
      routeExternalId: routeId,
      serviceId,
      directionId,
      shapeExternalId: cols[tShapeIdx]?.trim() || null,
      headsign,
    });
  }

  // 4. Przeskanuj stop_times.txt w dwóch szybkich przejściach:
  //    zachowujemy WYŁĄCZNIE kursy zatrzymujące się na >= 2 stacjach w woj. zachodniopomorskim
  //    oraz WYŁĄCZNIE ich przystanki wewnątrz regionu (dla 100% spójności i lekkiej bazy).
  const stLines = getText("stop_times.txt").split(/\r?\n/);
  const stHdr = splitCsvLine(stLines[0] ?? "");
  const stTripIdx = stHdr.indexOf("trip_id");
  const stSeqIdx = stHdr.indexOf("stop_sequence");
  const stStopIdx = stHdr.indexOf("stop_id");
  const stArrIdx = stHdr.indexOf("arrival_time");
  const stDepIdx = stHdr.indexOf("departure_time");
  const stPickIdx = stHdr.indexOf("pickup_type");
  const stDropIdx = stHdr.indexOf("drop_off_type");

  const regionalStopCountByTrip = new Map<string, number>();
  for (let i = 1; i < stLines.length; i += 1) {
    const line = stLines[i];
    if (!line) continue;
    const cols = splitCsvLine(line);
    const tripId = cols[stTripIdx]?.trim();
    const rawStopId = cols[stStopIdx]?.trim();
    if (!tripId || !rawStopId || !candidateTrips.has(tripId)) continue;
    if (regionalStopByRawId.has(rawStopId)) {
      regionalStopCountByTrip.set(tripId, (regionalStopCountByTrip.get(tripId) ?? 0) + 1);
    }
  }

  const keptTripIds = new Set<string>();
  const usedRouteIds = new Set<string>();
  const usedServiceIds = new Set<string>();
  const usedShapeIds = new Set<string>();
  for (const [tripId, count] of regionalStopCountByTrip) {
    if (count < 2) continue;
    keptTripIds.add(tripId);
    const meta = candidateTrips.get(tripId)!;
    usedRouteIds.add(meta.routeExternalId);
    usedServiceIds.add(meta.serviceId);
    if (meta.shapeExternalId) usedShapeIds.add(meta.shapeExternalId);
  }

  type ParsedStopTime = {
    tripExternalId: string;
    stopExternalId: string;
    sequence: number;
    arrivalSeconds: number | null;
    departureSeconds: number | null;
    pickupAllowed: boolean;
    dropOffAllowed: boolean;
  };

  const keptStopTimes: ParsedStopTime[] = [];
  const usedStopRawIds = new Set<string>();
  for (let i = 1; i < stLines.length; i += 1) {
    const line = stLines[i];
    if (!line) continue;
    const cols = splitCsvLine(line);
    const tripId = cols[stTripIdx]?.trim();
    if (!tripId || !keptTripIds.has(tripId)) continue;
    const rawStopId = cols[stStopIdx]?.trim();
    if (!rawStopId || !regionalStopByRawId.has(rawStopId)) continue;
    const sequence = Number(cols[stSeqIdx]?.trim());
    if (!Number.isInteger(sequence)) continue;

    usedStopRawIds.add(rawStopId);
    keptStopTimes.push({
      tripExternalId: tripId,
      stopExternalId: `${RAIL_STOP_PREFIX}${rawStopId}`,
      sequence,
      arrivalSeconds: timeToSeconds(cols[stArrIdx]?.trim() ?? ""),
      departureSeconds: timeToSeconds(cols[stDepIdx]?.trim() ?? ""),
      pickupAllowed: cols[stPickIdx]?.trim() !== "1",
      dropOffAllowed: cols[stDropIdx]?.trim() !== "1",
    });
  }

  // 5. Kalendarz (opcjonalny calendar.txt + calendar_dates.txt): okno [dziś - 2 dni .. dziś + 35 dni] dla użytych serviceId
  const minCalDate = shiftDateKey(clock.dateKey, -2).date;
  const maxCalDate = shiftDateKey(clock.dateKey, 35).date;
  let minValidTs = Number.POSITIVE_INFINITY;
  let maxValidTs = Number.NEGATIVE_INFINITY;
  const trackValidDate = (d: Date) => {
    const ts = d.getTime();
    if (ts < minValidTs) minValidTs = ts;
    if (ts > maxValidTs) maxValidTs = ts;
  };

  const parsedCalendars: {
    serviceId: string;
    monday: boolean;
    tuesday: boolean;
    wednesday: boolean;
    thursday: boolean;
    friday: boolean;
    saturday: boolean;
    sunday: boolean;
    startDate: Date;
    endDate: Date;
  }[] = [];
  const calEntry = zip.getEntry("calendar.txt");
  if (calEntry) {
    const calLines = calEntry.getData().toString("utf8").replace(/^\uFEFF/, "").split(/\r?\n/);
    const hdr = splitCsvLine(calLines[0] ?? "");
    const idxSvc = hdr.indexOf("service_id");
    const idxMon = hdr.indexOf("monday");
    const idxTue = hdr.indexOf("tuesday");
    const idxWed = hdr.indexOf("wednesday");
    const idxThu = hdr.indexOf("thursday");
    const idxFri = hdr.indexOf("friday");
    const idxSat = hdr.indexOf("saturday");
    const idxSun = hdr.indexOf("sunday");
    const idxStart = hdr.indexOf("start_date");
    const idxEnd = hdr.indexOf("end_date");
    const seenCal = new Set<string>();
    for (let i = 1; i < calLines.length; i += 1) {
      const line = calLines[i];
      if (!line) continue;
      const cols = splitCsvLine(line);
      const serviceId = cols[idxSvc]?.trim();
      if (!serviceId || !usedServiceIds.has(serviceId) || seenCal.has(serviceId)) continue;
      const startDate = gtfsDate(cols[idxStart]?.trim() ?? "");
      const endDate = gtfsDate(cols[idxEnd]?.trim() ?? "");
      if (!startDate || !endDate || endDate < minCalDate || startDate > maxCalDate) continue;
      seenCal.add(serviceId);
      trackValidDate(startDate);
      trackValidDate(endDate);
      parsedCalendars.push({
        serviceId,
        monday: cols[idxMon]?.trim() === "1",
        tuesday: cols[idxTue]?.trim() === "1",
        wednesday: cols[idxWed]?.trim() === "1",
        thursday: cols[idxThu]?.trim() === "1",
        friday: cols[idxFri]?.trim() === "1",
        saturday: cols[idxSat]?.trim() === "1",
        sunday: cols[idxSun]?.trim() === "1",
        startDate,
        endDate,
      });
    }
  }

  const parsedExceptions: { serviceId: string; date: Date; exceptionType: number }[] = [];
  const calDatesEntry = zip.getEntry("calendar_dates.txt");
  if (calDatesEntry) {
    const calDateLines = calDatesEntry.getData().toString("utf8").replace(/^\uFEFF/, "").split(/\r?\n/);
    const calHdr = splitCsvLine(calDateLines[0] ?? "");
    const cSvcIdx = calHdr.indexOf("service_id");
    const cDateIdx = calHdr.indexOf("date");
    const cTypeIdx = calHdr.indexOf("exception_type");

    const seenExc = new Set<string>();
    for (let i = 1; i < calDateLines.length; i += 1) {
      const line = calDateLines[i];
      if (!line) continue;
      const cols = splitCsvLine(line);
      const serviceId = cols[cSvcIdx]?.trim();
      if (!serviceId || !usedServiceIds.has(serviceId)) continue;
      const rawDate = cols[cDateIdx]?.trim() ?? "";
      const date = gtfsDate(rawDate);
      const exceptionType = Number(cols[cTypeIdx]?.trim());
      if (!date || !Number.isInteger(exceptionType)) continue;
      if (date < minCalDate || date > maxCalDate) continue;
      const key = `${serviceId}:${rawDate}`;
      if (seenExc.has(key)) continue;
      seenExc.add(key);
      trackValidDate(date);
      parsedExceptions.push({ serviceId, date, exceptionType });
    }
  }

  const validFrom = Number.isFinite(minValidTs) ? new Date(minValidTs) : null;
  const validUntil = Number.isFinite(maxValidTs) ? new Date(maxValidTs) : null;

  // 6. Wyodrębnij i uprość realne przebiegi torów (shapes.txt) wyłącznie dla użytych shape_id!
  const shapePointsById = new Map<string, { seq: number; lat: number; lon: number }[]>();
  const shapesEntry = zip.getEntry("shapes.txt");
  if (shapesEntry && usedShapeIds.size > 0) {
    const shapeText = shapesEntry.getData().toString("utf8").replace(/^\uFEFF/, "");
    const shapeLines = shapeText.split(/\r?\n/);
    const shHdr = splitCsvLine(shapeLines[0] ?? "").map((h) => h.trim());
    const shIdIdx = shHdr.indexOf("shape_id");
    const shLatIdx = shHdr.indexOf("shape_pt_lat");
    const shLonIdx = shHdr.indexOf("shape_pt_lon");
    const shSeqIdx = shHdr.indexOf("shape_pt_sequence");

    if (shIdIdx >= 0 && shLatIdx >= 0 && shLonIdx >= 0 && shSeqIdx >= 0) {
      for (let i = 1; i < shapeLines.length; i += 1) {
        const line = shapeLines[i];
        if (!line) continue;
        // Szybki prefiks-check gdy shape_id jest w pierwszej kolumnie bez cudzysłowów
        if (shIdIdx === 0 && !line.includes('"')) {
          const firstComma = line.indexOf(",");
          if (firstComma <= 0) continue;
          const fastId = line.slice(0, firstComma).trim();
          if (!usedShapeIds.has(fastId)) continue;
        }

        const cols = splitCsvLine(line);
        const shapeId = cols[shIdIdx]?.trim();
        if (!shapeId || !usedShapeIds.has(shapeId)) continue;

        const lat = Number(cols[shLatIdx]);
        const lon = Number(cols[shLonIdx]);
        const seq = Number(cols[shSeqIdx]);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(seq)) continue;
        // Zachowaj punkty w lekkim marginesie wokół woj. zachodniopomorskiego i korytarza Pasewalk/Angermünde
        if (lat < 52.5 || lat > 54.6 || lon < 13.7 || lon > 16.8) continue;
        let bucket = shapePointsById.get(shapeId);
        if (!bucket) {
          bucket = [];
          shapePointsById.set(shapeId, bucket);
        }
        bucket.push({ seq, lat, lon });
      }
    }
  }

  const simplifiedShapes: { shapeExternalId: string; pointsJson: string }[] = [];
  for (const [shapeId, pts] of shapePointsById) {
    if (pts.length < 2) continue;
    pts.sort((a, b) => a.seq - b.seq);
    const rawLatLng: RailShapeLatLng[] = pts.map((p) => [p.lat, p.lon]);
    // Tolerancja ~0.00028 deg (~30 m) daje idealną dokładność na mapie i super mały JSON
    const simp = simplifyPolyline(rawLatLng, 0.00028);
    if (simp.length >= 2) {
      simplifiedShapes.push({ shapeExternalId: shapeId, pointsJson: JSON.stringify(simp) });
    }
  }

  // 7. Zapisz feed, stacje, linie, kursy, odjazdy i kształty torów w PostgreSQL (masowy UPSERT + atomowa transakcja)
  const feed = await db.transitFeed.upsert({
    where: { provider_city: { provider: polishRailConfig.provider, city: polishRailConfig.region } },
    create: {
      provider: polishRailConfig.provider,
      city: polishRailConfig.region,
      staticUrl: polishRailConfig.feeds.staticGtfs,
      license: polishRailConfig.license,
      validFrom,
      validUntil,
    },
    update: {
      staticUrl: polishRailConfig.feeds.staticGtfs,
      license: polishRailConfig.license,
    },
  });

  const stopsToUpsert = [...usedStopRawIds].map((rawId) => {
    const s = regionalStopByRawId.get(rawId)!;
    return {
      feedId: feed.id,
      externalId: `${RAIL_STOP_PREFIX}${rawId}`,
      name: s.name,
      latitude: s.lat.toFixed(6),
      longitude: s.lon.toFixed(6),
      // Przechowujemy numer peronu/toru (np. "1 t. 1") w parentExternalId dla błyskawicznego wyświetlania
      parentExternalId: s.platformCode,
    };
  });

  const routesToUpsert = [...usedRouteIds].map((routeId) => {
    const r = allowedRoutes.get(routeId)!;
    return {
      feedId: feed.id,
      externalId: r.externalId,
      shortName: r.shortName,
      longName: r.longName,
      // Wszystkie linie feedu kolejowego (w tym ZKA zastępcze dla pociągów) oznaczamy jako TRAIN,
      // dzięki czemu są spójnie sterowane filtrem „Pociągi” i nie mieszają się z autobusami ZDiTM.
      mode: "TRAIN" as const,
      color: r.color,
    };
  });

  for (const batch of chunks(stopsToUpsert, 500)) {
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

  for (const batch of chunks(routesToUpsert, 500)) {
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
  const routeIdByExternalId = new Map(storedRoutes.map((r) => [r.externalId, r.id]));
  const stopIdByExternalId = new Map(storedStops.map((s) => [s.externalId, s.id]));

  const tripsToCreate = [...keptTripIds].flatMap((tripId) => {
    const t = candidateTrips.get(tripId);
    if (!t) return [];
    const routeId = routeIdByExternalId.get(t.routeExternalId);
    if (!routeId) return [];
    return [{
      feedId: feed.id,
      routeId,
      externalId: t.externalId,
      serviceId: t.serviceId,
      headsign: t.headsign,
      directionId: t.directionId,
      shapeExternalId: t.shapeExternalId,
    }];
  });

  const calendarsToCreate = parsedCalendars.map((cal) => ({ ...cal, feedId: feed.id }));
  const exceptionsToCreate = parsedExceptions.map((exc) => ({ ...exc, feedId: feed.id }));
  const shapesToCreate = simplifiedShapes.map((sh) => ({ ...sh, feedId: feed.id }));

  let insertedStopTimesCount = 0;

  await db.$transaction(
    async (tx) => {
      await tx.serviceCalendar.deleteMany({ where: { feedId: feed.id } });
      for (const batch of chunks(calendarsToCreate, 1_500)) {
        await tx.serviceCalendar.createMany({ data: batch, skipDuplicates: true });
      }
      await tx.serviceException.deleteMany({ where: { feedId: feed.id } });
      for (const batch of chunks(exceptionsToCreate, 1_500)) {
        await tx.serviceException.createMany({ data: batch, skipDuplicates: true });
      }

      await tx.routeShape.deleteMany({ where: { feedId: feed.id } });
      for (const batch of chunks(shapesToCreate, 100)) {
        await tx.routeShape.createMany({ data: batch, skipDuplicates: true });
      }

      await tx.trip.deleteMany({ where: { feedId: feed.id } });
      for (const batch of chunks(tripsToCreate, 1_500)) {
        await tx.trip.createMany({ data: batch, skipDuplicates: true });
      }

      const storedTrips = await tx.trip.findMany({
        where: { feedId: feed.id },
        select: { id: true, externalId: true },
      });
      const tripIdByExternalId = new Map(storedTrips.map((t) => [t.externalId, t.id]));

      const stopTimesToCreate = keptStopTimes.flatMap((st) => {
        const tripId = tripIdByExternalId.get(st.tripExternalId);
        const stopId = stopIdByExternalId.get(st.stopExternalId);
        if (!tripId || !stopId) return [];
        return [{
          tripId,
          stopId,
          sequence: st.sequence,
          arrivalSeconds: st.arrivalSeconds,
          departureSeconds: st.departureSeconds,
          pickupAllowed: st.pickupAllowed,
          dropOffAllowed: st.dropOffAllowed,
        }];
      });

      insertedStopTimesCount = stopTimesToCreate.length;
      for (const batch of chunks(stopTimesToCreate, 4_000)) {
        await tx.stopTime.createMany({ data: batch, skipDuplicates: true });
      }

      await tx.transitFeed.update({
        where: { id: feed.id },
        data: { importedAt: new Date(), validFrom, validUntil },
      });
    },
    { maxWait: 20_000, timeout: 300_000 },
  );

  globalForRailSync.__pasazerRailLastEtag = response.headers.get("etag");
  invalidateRaptorCache();
  invalidateStopsSearchIndex();
  invalidateRailShapesCache();
  invalidateRailRealtimeCache();

  return {
    status: "imported",
    stops: stopsToUpsert.length,
    routes: routesToUpsert.length,
    trips: tripsToCreate.length,
    stopTimes: insertedStopTimesCount,
    shapes: shapesToCreate.length,
    validFrom: validFrom ? validFrom.toISOString().slice(0, 10) : null,
    validUntil: validUntil ? validUntil.toISOString().slice(0, 10) : null,
  };
}

export function syncPolishRailNetwork(options: { force?: boolean } = {}): Promise<RailSyncResult> {
  if (!globalForRailSync.__pasazerInFlightRailSync) {
    globalForRailSync.__pasazerInFlightRailSync = runRailSync(options).finally(() => {
      globalForRailSync.__pasazerInFlightRailSync = null;
    });
  }
  return globalForRailSync.__pasazerInFlightRailSync;
}
