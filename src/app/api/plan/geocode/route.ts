import { NextRequest, NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/rate-limit";
import { searchSzczecinPois } from "@/lib/zditm/szczecin-poi";

export const dynamic = "force-dynamic";

type GeocodeResult = {
  label: string;
  subtitle: string;
  city: string;
  latitude: number;
  longitude: number;
  isPoi?: boolean;
};

type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    name?: string;
    street?: string;
    housenumber?: string;
    district?: string;
    locality?: string;
    city?: string;
    county?: string;
    state?: string;
    postcode?: string;
    osm_key?: string;
    osm_value?: string;
    type?: string;
  };
};

type NominatimItem = {
  lat?: string;
  lon?: string;
  name?: string;
  class?: string;
  type?: string;
  address?: {
    road?: string;
    pedestrian?: string;
    footway?: string;
    square?: string;
    house_number?: string;
    suburb?: string;
    city_district?: string;
    neighbourhood?: string;
    city?: string;
    town?: string;
    village?: string;
    municipality?: string;
    county?: string;
  };
};

// Prostokąt geograficzny całej aglomeracji obsługiwanej przez ZDiTM Szczecin
// (Szczecin, Police, Mierzyn, Dobra, Bezrzecze, Warzymice, Przecław, Wołczkowo, Tanowo, Kołbaskowo, Kobylanka)
const AGGLO_BBOX = "14.30,53.28,14.85,53.62";
// Nominatim viewbox: left,top,right,bottom (lon_min,lat_max,lon_max,lat_min)
const NOMINATIM_VIEWBOX = "14.30,53.62,14.85,53.28";
const SZCZECIN_LAT = 53.4285;
const SZCZECIN_LON = 14.5528;

const CACHE_TTL_MS = 15 * 60_000;
const MAX_CACHE_ENTRIES = 350;

const globalForGeocode = globalThis as unknown as {
  __pasazerGeocodeCacheV3?: Map<string, { savedAt: number; results: GeocodeResult[]; source: string }>;
  __pasazerPhotonCooldownUntil?: number;
};
const cache = (globalForGeocode.__pasazerGeocodeCacheV3 ??= new Map<
  string,
  { savedAt: number; results: GeocodeResult[]; source: string }
>());

const SKIPPED_OSM_VALUES = new Set([
  "bus_stop",
  "tram_stop",
  "platform",
  "stop_position",
  "station",
  "crossing",
  "traffic_signals",
]);

const GMINA_BY_LOCALITY: Record<string, string> = {
  mierzyn: "gm. Dobra",
  bezrzecze: "gm. Dobra",
  wołczkowo: "gm. Dobra",
  dobra: "powiat policki",
  warzymice: "gm. Kołbaskowo",
  przecław: "gm. Kołbaskowo",
  kołbaskowo: "powiat policki",
  tanowo: "gm. Police",
  pilchowo: "gm. Police",
  trzeszczyn: "gm. Police",
  radziszewo: "gm. Gryfino",
  kobylanka: "powiat stargardzki",
  załam: "Szczecin",
};

function saveCache(key: string, results: GeocodeResult[], source: string) {
  if (results.length === 0) return;
  if (cache.has(key)) cache.delete(key);
  cache.set(key, { savedAt: Date.now(), results, source });
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

function normalizeStr(v: string): string {
  return v
    .trim()
    .toLocaleLowerCase("pl-PL")
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function buildSubtitle(
  streetFull: string,
  includeStreet: boolean,
  city: string,
  district: string,
  county?: string,
): string {
  const parts: string[] = [];
  if (includeStreet && streetFull) parts.push(streetFull);
  if (city) parts.push(city);
  if (district && normalizeStr(district) !== normalizeStr(city)) {
    parts.push(district);
  } else if (city) {
    const gmina = GMINA_BY_LOCALITY[city.toLocaleLowerCase("pl-PL")];
    if (gmina) parts.push(gmina);
    else if (county && normalizeStr(county) !== normalizeStr(city)) {
      parts.push(county);
    }
  }
  return parts.join(" · ") || "Aglomeracja Szczecin";
}

function formatPhotonFeature(feature: PhotonFeature): GeocodeResult | null {
  const coords = feature.geometry?.coordinates;
  const props = feature.properties;
  if (!coords || coords.length < 2 || !props) return null;
  const [longitude, latitude] = coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

  if (props.osm_value && SKIPPED_OSM_VALUES.has(props.osm_value)) return null;
  if (props.osm_key === "public_transport") return null;

  const streetBase = props.street?.trim() || "";
  const houseNumber = props.housenumber?.trim() || "";
  const streetFull = streetBase ? `${streetBase}${houseNumber ? ` ${houseNumber}` : ""}` : "";
  const name = props.name?.trim() || "";
  const city = props.city?.trim() || props.locality?.trim() || "";
  const district = props.district?.trim() || "";

  let label = "";
  let includeStreetInSubtitle = false;
  let isPoi = false;

  if (streetFull && (!name || normalizeStr(name) === normalizeStr(streetBase))) {
    label = streetFull;
  } else if (name && streetFull && normalizeStr(name) !== normalizeStr(streetFull)) {
    label = name;
    includeStreetInSubtitle = true;
    isPoi = true;
  } else if (name) {
    label = name;
    isPoi = props.type !== "street" && props.type !== "city" && props.type !== "district" && props.type !== "locality";
  } else if (streetFull) {
    label = streetFull;
  } else {
    return null;
  }

  return {
    label,
    subtitle: buildSubtitle(streetFull, includeStreetInSubtitle, city, district, props.county),
    city: city || "Szczecin",
    latitude,
    longitude,
    isPoi: isPoi || undefined,
  };
}

function formatNominatimItem(item: NominatimItem): GeocodeResult | null {
  const latitude = Number(item.lat);
  const longitude = Number(item.lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (item.class === "public_transport") return null;
  if (item.type && SKIPPED_OSM_VALUES.has(item.type)) return null;

  const addr = item.address ?? {};
  const streetBase = (addr.road || addr.pedestrian || addr.square || addr.footway || "").trim();
  const houseNumber = (addr.house_number || "").trim();
  const streetFull = streetBase ? `${streetBase}${houseNumber ? ` ${houseNumber}` : ""}` : "";
  const name = (item.name || "").trim();
  const city = (addr.city || addr.town || addr.village || "").trim();
  const district = (addr.suburb || addr.city_district || addr.neighbourhood || "").trim();

  let label = "";
  let includeStreetInSubtitle = false;
  let isPoi = false;

  if (streetFull && (!name || normalizeStr(name) === normalizeStr(streetBase))) {
    label = streetFull;
  } else if (name && streetFull && normalizeStr(name) !== normalizeStr(streetFull)) {
    label = name;
    includeStreetInSubtitle = true;
    isPoi = true;
  } else if (name) {
    label = name;
    isPoi = item.class !== "highway" && item.class !== "boundary" && item.class !== "place";
  } else if (streetFull) {
    label = streetFull;
  } else {
    return null;
  }

  return {
    label,
    subtitle: buildSubtitle(streetFull, includeStreetInSubtitle, city, district, addr.county),
    city: city || "Szczecin",
    latitude,
    longitude,
    isPoi: isPoi || undefined,
  };
}

async function queryPhotonSingle(query: string): Promise<GeocodeResult[] | null> {
  if ((globalForGeocode.__pasazerPhotonCooldownUntil ?? 0) > Date.now()) {
    return null;
  }
  const url = new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q", query);
  url.searchParams.set("bbox", AGGLO_BBOX);
  url.searchParams.set("limit", "30");

  try {
    const response = await fetch(url.toString(), {
      headers: {
        Accept: "application/json",
        "User-Agent": "Pasazer-Szczecin/0.3 (https://pasazer-szczecin.vercel.app)",
      },
      signal: AbortSignal.timeout(3_200),
    });
    if (response.status === 429 || response.status >= 500) {
      globalForGeocode.__pasazerPhotonCooldownUntil = Date.now() + 30_000;
      return null;
    }
    if (!response.ok) return null;
    const payload = (await response.json()) as { features?: PhotonFeature[] };
    const features = Array.isArray(payload.features) ? payload.features : [];
    const results: GeocodeResult[] = [];
    for (const f of features) {
      const formatted = formatPhotonFeature(f);
      if (formatted) results.push(formatted);
    }
    return results;
  } catch {
    globalForGeocode.__pasazerPhotonCooldownUntil = Date.now() + 25_000;
    return null;
  }
}

async function queryNominatim(query: string): Promise<GeocodeResult[]> {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("bounded", "1");
  url.searchParams.set("viewbox", NOMINATIM_VIEWBOX);
  url.searchParams.set("limit", "14");
  url.searchParams.set("q", query);

  try {
    const response = await fetch(url.toString(), {
      headers: {
        Accept: "application/json",
        "Accept-Language": "pl",
        "User-Agent": "Pasazer-Szczecin/0.3 (https://pasazer-szczecin.vercel.app)",
      },
      signal: AbortSignal.timeout(3_500),
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as NominatimItem[];
    if (!Array.isArray(payload)) return [];
    const results: GeocodeResult[] = [];
    for (const item of payload) {
      const formatted = formatNominatimItem(item);
      if (formatted) results.push(formatted);
    }
    return results;
  } catch {
    return [];
  }
}

/**
 * 3-warstwowy geokoder aglomeracji ZDiTM Szczecin:
 * 0. Lokalny indeks popularnych miejsc Szczecina (0 ms: SCI, CH Galaxy, Galeria Kaskada, TME, ZUT, US, szpitale, stadiony).
 * 1. Pojedyncze zapytanie do Photon (Komoot API) w bboxie aglomeracji (bez rate-limitujących dubli).
 * 2. Automatyczny fallback do Nominatim OSM (świetny dla „Sklep + ulica”, np. „Lidl Krasińskiego”, oraz przy chwilowym 503 Photona).
 */
export async function GET(request: NextRequest) {
  const rl = checkRateLimit(request, "plan-geocode", 90, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { results: [], error: "Zbyt wiele zapytań wyszukiwania. Spróbuj za chwilę." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  const query = request.nextUrl.searchParams.get("q")?.trim();
  if (!query || query.length < 2) {
    return NextResponse.json({ results: [], source: "local" });
  }
  if (query.length > 120) {
    return NextResponse.json({ results: [], error: "Zapytanie jest zbyt długie." }, { status: 400 });
  }

  const cacheKey = normalizeStr(query);
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS) {
    return NextResponse.json({ results: cached.results, source: cached.source });
  }

  try {
    const qNorm = normalizeStr(query);
    const qTokens = qNorm.split(/\s+/).filter((t) => t.length >= 2);
    const hasNumber = /\d/.test(query);

    // 0. Natychmiastowe popularne miejsca Szczecina (0 ms, zero ruchu sieciowego)
    const curatedPois: GeocodeResult[] = searchSzczecinPois(query).map((poi) => ({
      label: poi.label,
      subtitle: poi.subtitle,
      city: poi.city,
      latitude: poi.latitude,
      longitude: poi.longitude,
      isPoi: true,
    }));

    // Jeśli zapytanie bez numeru domu jednoznacznie trafia w popularne miejsce (np. „sci”, „galaxy”, „kaskada”),
    // zwracamy natychmiast w 0 ms, oszczędzając limity zewnętrznych geokoderów.
    if (curatedPois.length > 0 && !hasNumber && qTokens.length <= 2) {
      saveCache(cacheKey, curatedPois.slice(0, 8), "Szczecin POI");
      return NextResponse.json({ results: curatedPois.slice(0, 8), source: "Szczecin POI" });
    }

    // 1. Pojedyncze zapytanie do Photona (ulice + numery + sklepy/POI naraz)
    let externalResults: GeocodeResult[] = [];
    let sourceLabel = "Photon (OpenStreetMap)";
    const photonRes = await queryPhotonSingle(query);

    if (photonRes && photonRes.length > 0) {
      externalResults = photonRes;
    } else {
      // 2. Fallback do Nominatim OSM (gdy Photon zwróci 503/timeout LUB 0 trafień, np. „Lidl Krasińskiego”)
      const nomRes = await queryNominatim(query);
      if (nomRes.length > 0) {
        externalResults = nomRes;
        sourceLabel = "Nominatim (OpenStreetMap)";
      }
    }

    const seen = new Set<string>();
    const combined: GeocodeResult[] = [];

    for (const poi of curatedPois) {
      const key = `poi:${normalizeStr(poi.label)}`;
      seen.add(key);
      combined.push(poi);
    }

    for (const item of externalResults) {
      const locKey = item.isPoi
        ? `${normalizeStr(item.label)}|${normalizeStr(item.subtitle)}|${item.latitude.toFixed(3)},${item.longitude.toFixed(3)}`
        : `${normalizeStr(item.label)}|${normalizeStr(item.city)}`;
      if (seen.has(locKey)) continue;
      seen.add(locKey);
      combined.push(item);
    }

    const matchingTokenHits = combined.filter((item) => {
      if (curatedPois.includes(item)) return true;
      const haystack = normalizeStr(`${item.label} ${item.subtitle}`);
      return qTokens.every((tok) => haystack.includes(tok));
    });
    const partialTokenHits =
      matchingTokenHits.length > 0
        ? matchingTokenHits
        : combined.filter((item) => {
            const haystack = normalizeStr(`${item.label} ${item.subtitle}`);
            return qTokens.some((tok) => haystack.includes(tok));
          });
    const rankedPool = partialTokenHits.length > 0 ? partialTokenHits : combined;

    const curatedSet = new Set(curatedPois);
    rankedPool.sort((a, b) => {
      const aCur = curatedSet.has(a) ? 0 : 1;
      const bCur = curatedSet.has(b) ? 0 : 1;
      if (aCur !== bCur) return aCur - bCur;

      const aNorm = normalizeStr(a.label);
      const bNorm = normalizeStr(b.label);
      const aScore = aNorm === qNorm ? 0 : aNorm.includes(qNorm) ? 1 : qTokens.every((t) => aNorm.includes(t)) ? 2 : 3;
      const bScore = bNorm === qNorm ? 0 : bNorm.includes(qNorm) ? 1 : qTokens.every((t) => bNorm.includes(t)) ? 2 : 3;
      if (aScore !== bScore) return aScore - bScore;

      const aSzczecin = normalizeStr(a.city) === "szczecin" ? 0 : 1;
      const bSzczecin = normalizeStr(b.city) === "szczecin" ? 0 : 1;
      if (aSzczecin !== bSzczecin) return aSzczecin - bSzczecin;

      const distA = Math.hypot(a.latitude - SZCZECIN_LAT, a.longitude - SZCZECIN_LON);
      const distB = Math.hypot(b.latitude - SZCZECIN_LAT, b.longitude - SZCZECIN_LON);
      return distA - distB;
    });

    const results = rankedPool.slice(0, 8);
    saveCache(cacheKey, results, sourceLabel);
    return NextResponse.json({ results, source: sourceLabel });
  } catch {
    return NextResponse.json(
      { results: [], error: "Wyszukiwarka adresów chwilowo nie odpowiada." },
      { status: 502 },
    );
  }
}
