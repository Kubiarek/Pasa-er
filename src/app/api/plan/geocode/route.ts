import { NextRequest, NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/rate-limit";
import { sanitizeTextInput } from "@/lib/security";
import {
  AGGLO_BOUNDS,
  SZCZECIN_CENTER,
  cleanPolishStreet,
  extractQueryTokens,
  formatArcgisCandidate,
  formatGooglePlace,
  formatTomTomResult,
  isInsideAgglomeration,
  mergeAndRankGeocodeResults,
  normalizeGeocodeText,
  type ArcgisCandidate,
  type GeocodeResult,
  type GooglePlaceItem,
  type ScoredGeocodeCandidate,
  type TomTomResultItem,
} from "@/lib/zditm/geocode-core";
import { SZCZECIN_POIS, searchSzczecinPois } from "@/lib/zditm/szczecin-poi";

export const dynamic = "force-dynamic";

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

type ArcgisSuggestItem = {
  text?: string;
  magicKey?: string;
  isCollection?: boolean;
};

const AGGLO_BBOX = `${AGGLO_BOUNDS.minLon},${AGGLO_BOUNDS.minLat},${AGGLO_BOUNDS.maxLon},${AGGLO_BOUNDS.maxLat}`;
// Nominatim viewbox: left,top,right,bottom (lon_min,lat_max,lon_max,lat_min)
const NOMINATIM_VIEWBOX = `${AGGLO_BOUNDS.minLon},${AGGLO_BOUNDS.maxLat},${AGGLO_BOUNDS.maxLon},${AGGLO_BOUNDS.minLat}`;

const CACHE_TTL_MS = 15 * 60_000;
const MAX_CACHE_ENTRIES = 400;

const globalForGeocode = globalThis as unknown as {
  __pasazerGeocodeCacheV4?: Map<string, { savedAt: number; results: GeocodeResult[]; source: string }>;
  __pasazerPhotonCooldownUntil?: number;
  __pasazerArcgisCooldownUntil?: number;
  __pasazerGoogleCooldownUntil?: number;
  __pasazerTomTomCooldownUntil?: number;
};
const cache = (globalForGeocode.__pasazerGeocodeCacheV4 ??= new Map<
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

const EXACT_CURATED_ALIAS_SET = new Set<string>(
  SZCZECIN_POIS.flatMap((poi) => [normalizeGeocodeText(poi.label), ...poi.aliases.map(normalizeGeocodeText)]),
);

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

function buildSubtitle(
  streetFull: string,
  includeStreet: boolean,
  city: string,
  district: string,
  county?: string,
): string {
  const parts: string[] = [];
  if (includeStreet && streetFull) parts.push(cleanPolishStreet(streetFull));
  if (city) parts.push(city);
  if (district && normalizeGeocodeText(district) !== normalizeGeocodeText(city)) {
    parts.push(district);
  } else if (city) {
    const cityKey = city.toLocaleLowerCase("pl-PL");
    const gmina = Object.hasOwn(GMINA_BY_LOCALITY, cityKey) ? GMINA_BY_LOCALITY[cityKey] : undefined;
    if (gmina) parts.push(gmina);
    else if (county && normalizeGeocodeText(county) !== normalizeGeocodeText(city)) {
      parts.push(county);
    }
  }
  return parts.join(" · ") || "Aglomeracja Szczecin";
}

function formatPhotonFeature(feature: PhotonFeature): ScoredGeocodeCandidate | null {
  const coords = feature.geometry?.coordinates;
  const props = feature.properties;
  if (!coords || coords.length < 2 || !props) return null;
  const [longitude, latitude] = coords;
  if (!isInsideAgglomeration(latitude, longitude)) return null;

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

  if (streetFull && (!name || normalizeGeocodeText(name) === normalizeGeocodeText(streetBase))) {
    label = cleanPolishStreet(streetFull);
  } else if (name && streetFull && normalizeGeocodeText(name) !== normalizeGeocodeText(streetFull)) {
    label = name;
    includeStreetInSubtitle = true;
    isPoi = true;
  } else if (name) {
    label = name;
    isPoi = props.type !== "street" && props.type !== "city" && props.type !== "district" && props.type !== "locality";
  } else if (streetFull) {
    label = cleanPolishStreet(streetFull);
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
    provider: "photon",
  };
}

function formatNominatimItem(item: NominatimItem): ScoredGeocodeCandidate | null {
  const latitude = Number(item.lat);
  const longitude = Number(item.lon);
  if (!isInsideAgglomeration(latitude, longitude)) return null;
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

  if (streetFull && (!name || normalizeGeocodeText(name) === normalizeGeocodeText(streetBase))) {
    label = cleanPolishStreet(streetFull);
  } else if (name && streetFull && normalizeGeocodeText(name) !== normalizeGeocodeText(streetFull)) {
    label = name;
    includeStreetInSubtitle = true;
    isPoi = true;
  } else if (name) {
    label = name;
    isPoi = item.class !== "highway" && item.class !== "boundary" && item.class !== "place";
  } else if (streetFull) {
    label = cleanPolishStreet(streetFull);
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
    provider: "nominatim",
  };
}

async function queryPhotonSingle(query: string): Promise<ScoredGeocodeCandidate[] | null> {
  if ((globalForGeocode.__pasazerPhotonCooldownUntil ?? 0) > Date.now()) {
    return null;
  }
  const url = new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q", query);
  url.searchParams.set("bbox", AGGLO_BBOX);
  url.searchParams.set("limit", "24");

  try {
    const response = await fetch(url.toString(), {
      headers: {
        Accept: "application/json",
        "User-Agent": "Pasazer-Szczecin/0.3 (https://pasazer-szczecin.vercel.app)",
      },
      signal: AbortSignal.timeout(2_500),
    });
    if (response.status === 429 || response.status >= 500) {
      globalForGeocode.__pasazerPhotonCooldownUntil = Date.now() + 30_000;
      return null;
    }
    if (!response.ok) return null;
    const payload = (await response.json()) as { features?: PhotonFeature[] };
    const features = Array.isArray(payload.features) ? payload.features : [];
    const results: ScoredGeocodeCandidate[] = [];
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

async function queryNominatim(query: string): Promise<ScoredGeocodeCandidate[]> {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("bounded", "1");
  url.searchParams.set("viewbox", NOMINATIM_VIEWBOX);
  url.searchParams.set("limit", "12");
  url.searchParams.set("q", query);

  try {
    const response = await fetch(url.toString(), {
      headers: {
        Accept: "application/json",
        "Accept-Language": "pl",
        "User-Agent": "Pasazer-Szczecin/0.3 (https://pasazer-szczecin.vercel.app)",
      },
      signal: AbortSignal.timeout(2_800),
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as NominatimItem[];
    if (!Array.isArray(payload)) return [];
    const results: ScoredGeocodeCandidate[] = [];
    for (const item of payload) {
      const formatted = formatNominatimItem(item);
      if (formatted) results.push(formatted);
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchArcgisCandidates(params: {
  singleLine: string;
  magicKey?: string;
  biasLat: number;
  biasLon: number;
  maxLocations: number;
  timeoutMs: number;
}): Promise<ArcgisCandidate[] | null> {
  const url = new URL(
    "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates",
  );
  url.searchParams.set("f", "json");
  url.searchParams.set("singleLine", params.singleLine);
  if (params.magicKey) url.searchParams.set("magicKey", params.magicKey);
  url.searchParams.set("location", `${params.biasLon},${params.biasLat}`);
  url.searchParams.set("searchExtent", AGGLO_BBOX);
  url.searchParams.set("langCode", "pl");
  url.searchParams.set("outFields", "PlaceName,Place_addr,Type,City,StAddr,Addr_type");
  url.searchParams.set("maxLocations", String(params.maxLocations));

  const response = await fetch(url.toString(), {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(params.timeoutMs),
  });
  if (response.status === 429 || response.status >= 500) {
    globalForGeocode.__pasazerArcgisCooldownUntil = Date.now() + 30_000;
    return null;
  }
  if (!response.ok) return null;
  const payload = (await response.json()) as { candidates?: ArcgisCandidate[] };
  return Array.isArray(payload.candidates) ? payload.candidates : [];
}

/**
 * ArcGIS World Geocoding Service (komercyjna baza POI Esri/HERE/TomTom — bez klucza API).
 * Najpierw szuka pełnych trafień (POI + adresy), a dla niepełnych wpisów podczas pisania
 * (np. „master barb”, „red cut”, „zdrof”, „biedr”) dociąga podpowiedzi przez /suggest + magicKey.
 */
async function queryArcgis(
  query: string,
  biasLat: number,
  biasLon: number,
): Promise<ScoredGeocodeCandidate[]> {
  if ((globalForGeocode.__pasazerArcgisCooldownUntil ?? 0) > Date.now()) {
    return [];
  }

  const wantsEv = /\b(ev|ladowark|charg)/i.test(normalizeGeocodeText(query));
  const formatAll = (raw: ArcgisCandidate[]): ScoredGeocodeCandidate[] => {
    const out: ScoredGeocodeCandidate[] = [];
    for (const c of raw) {
      if (!wantsEv && c.attributes?.Type?.toLowerCase() === "ev charging station") continue;
      const formatted = formatArcgisCandidate(c, query);
      if (formatted) out.push(formatted);
    }
    return out;
  };

  try {
    const directRaw = await fetchArcgisCandidates({
      singleLine: query,
      biasLat,
      biasLon,
      maxLocations: 12,
      timeoutMs: 2_300,
    });
    if (directRaw === null) return [];

    const directFormatted = formatAll(directRaw);
    if (directFormatted.length >= 2 || query.length < 3) {
      return directFormatted;
    }

    // Fallback typeahead przez /suggest (łapie niepełne wpisy w trakcie pisania)
    const suggestUrl = new URL(
      "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/suggest",
    );
    suggestUrl.searchParams.set("f", "json");
    suggestUrl.searchParams.set("text", query);
    suggestUrl.searchParams.set("location", `${biasLon},${biasLat}`);
    suggestUrl.searchParams.set("searchExtent", AGGLO_BBOX);
    suggestUrl.searchParams.set("maxSuggestions", "6");

    const suggestRes = await fetch(suggestUrl.toString(), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(1_600),
    });
    if (!suggestRes.ok) return directFormatted;

    const suggestPayload = (await suggestRes.json()) as { suggestions?: ArcgisSuggestItem[] };
    const concrete = (suggestPayload.suggestions ?? [])
      .filter((s) => !s.isCollection && Boolean(s.text) && Boolean(s.magicKey))
      .slice(0, 4);

    if (concrete.length === 0) return directFormatted;

    const resolvedBatches = await Promise.all(
      concrete.map((s) =>
        fetchArcgisCandidates({
          singleLine: s.text!,
          magicKey: s.magicKey,
          biasLat,
          biasLon,
          maxLocations: 1,
          timeoutMs: 1_500,
        }).catch(() => null),
      ),
    );

    const extra: ScoredGeocodeCandidate[] = [];
    for (const batch of resolvedBatches) {
      if (batch) extra.push(...formatAll(batch));
    }
    return [...directFormatted, ...extra];
  } catch {
    globalForGeocode.__pasazerArcgisCooldownUntil = Date.now() + 20_000;
    return [];
  }
}

/**
 * Opcjonalna integracja Google Places API (New) — aktywuje się automatycznie po ustawieniu
 * zmiennej środowiskowej GOOGLE_PLACES_API_KEY (5 000 darmowych zapytań/mies. w Text Search Pro).
 */
async function queryGooglePlaces(query: string): Promise<ScoredGeocodeCandidate[]> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY?.trim();
  if (!apiKey || query.length < 3) return [];
  if ((globalForGeocode.__pasazerGoogleCooldownUntil ?? 0) > Date.now()) {
    return [];
  }

  try {
    const response = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask":
          "places.displayName,places.shortFormattedAddress,places.formattedAddress,places.location,places.primaryTypeDisplayName",
      },
      body: JSON.stringify({
        textQuery: query,
        languageCode: "pl",
        regionCode: "PL",
        maxResultCount: 8,
        locationRestriction: {
          rectangle: {
            low: { latitude: AGGLO_BOUNDS.minLat, longitude: AGGLO_BOUNDS.minLon },
            high: { latitude: AGGLO_BOUNDS.maxLat, longitude: AGGLO_BOUNDS.maxLon },
          },
        },
      }),
      signal: AbortSignal.timeout(2_500),
    });

    if (response.status === 403 || response.status === 429 || response.status >= 500) {
      globalForGeocode.__pasazerGoogleCooldownUntil = Date.now() + 60_000;
      return [];
    }
    if (!response.ok) return [];

    const payload = (await response.json()) as { places?: GooglePlaceItem[] };
    const places = Array.isArray(payload.places) ? payload.places : [];
    const results: ScoredGeocodeCandidate[] = [];
    for (const p of places) {
      const formatted = formatGooglePlace(p);
      if (formatted) results.push(formatted);
    }
    return results;
  } catch {
    globalForGeocode.__pasazerGoogleCooldownUntil = Date.now() + 25_000;
    return [];
  }
}

/**
 * Opcjonalna integracja TomTom Fuzzy Search API — aktywuje się po ustawieniu TOMTOM_API_KEY
 * (2 500 darmowych zapytań/dzień bez karty płatniczej; baza POI używana m.in. przez Apple Maps).
 */
async function queryTomTom(
  query: string,
  biasLat: number,
  biasLon: number,
): Promise<ScoredGeocodeCandidate[]> {
  const apiKey = process.env.TOMTOM_API_KEY?.trim();
  if (!apiKey || query.length < 2) return [];
  if ((globalForGeocode.__pasazerTomTomCooldownUntil ?? 0) > Date.now()) {
    return [];
  }

  const url = new URL(`https://api.tomtom.com/search/2/search/${encodeURIComponent(query)}.json`);
  url.searchParams.set("key", apiKey);
  url.searchParams.set("language", "pl-PL");
  url.searchParams.set("countrySet", "PL");
  url.searchParams.set("typeahead", "true");
  url.searchParams.set("limit", "10");
  url.searchParams.set("topLeft", `${AGGLO_BOUNDS.maxLat},${AGGLO_BOUNDS.minLon}`);
  url.searchParams.set("btmRight", `${AGGLO_BOUNDS.minLat},${AGGLO_BOUNDS.maxLon}`);
  url.searchParams.set("lat", String(biasLat));
  url.searchParams.set("lon", String(biasLon));

  try {
    const response = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(2_400),
    });
    if (response.status === 403 || response.status === 429 || response.status >= 500) {
      globalForGeocode.__pasazerTomTomCooldownUntil = Date.now() + 60_000;
      return [];
    }
    if (!response.ok) return [];

    const payload = (await response.json()) as { results?: TomTomResultItem[] };
    const items = Array.isArray(payload.results) ? payload.results : [];
    const results: ScoredGeocodeCandidate[] = [];
    for (const item of items) {
      const formatted = formatTomTomResult(item);
      if (formatted) results.push(formatted);
    }
    return results;
  } catch {
    globalForGeocode.__pasazerTomTomCooldownUntil = Date.now() + 25_000;
    return [];
  }
}

/**
 * Wielowarstwowy geokoder miejsc (POI + adresy) aglomeracji ZDiTM Szczecin:
 * 0. Lokalny indeks popularnych miejsc Szczecina (0 ms).
 * 1. Równolegle: ArcGIS World Geocoding (komercyjna baza firm/POI Esri — bez klucza) + Photon (OSM)
 *    + opcjonalnie Google Places API (New) (GOOGLE_PLACES_API_KEY) i TomTom Search (TOMTOM_API_KEY).
 * 2. Fallback Nominatim (OSM), gdy Photon nie odpowie lub trafień jest za mało.
 */
export async function GET(request: NextRequest) {
  const rl = checkRateLimit(request, "plan-geocode", 90, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { results: [], error: "Zbyt wiele zapytań wyszukiwania. Spróbuj za chwilę." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  const rawQuery = request.nextUrl.searchParams.get("q");
  if (rawQuery && rawQuery.trim().length > 120) {
    return NextResponse.json({ results: [], error: "Zapytanie jest zbyt długie." }, { status: 400 });
  }
  const query = sanitizeTextInput(rawQuery, 120);
  if (!query || query.length < 2) {
    return NextResponse.json({ results: [], source: "local" });
  }

  const rawLat = request.nextUrl.searchParams.get("lat");
  const rawLon = request.nextUrl.searchParams.get("lon");
  const parsedLat = rawLat !== null ? Number(rawLat) : NaN;
  const parsedLon = rawLon !== null ? Number(rawLon) : NaN;
  const hasUserBias = isInsideAgglomeration(parsedLat, parsedLon);
  const biasLat = hasUserBias ? parsedLat : SZCZECIN_CENTER.lat;
  const biasLon = hasUserBias ? parsedLon : SZCZECIN_CENTER.lon;

  const qNorm = normalizeGeocodeText(query);
  // Zaokrąglenie siatki biasu (~2 km), żeby zachować wysoką trafność cache
  const biasGrid = hasUserBias ? `@${biasLat.toFixed(2)},${biasLon.toFixed(2)}` : "";
  const cacheKey = `${qNorm}${biasGrid}`;

  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS) {
    return NextResponse.json({ results: cached.results, source: cached.source });
  }

  try {
    const qTokens = extractQueryTokens(query);
    const hasNumber = /\d/.test(query);

    // 0. Natychmiastowe popularne miejsca Szczecina (0 ms)
    const curatedCandidates: ScoredGeocodeCandidate[] = searchSzczecinPois(query).map((poi) => ({
      label: poi.label,
      subtitle: poi.subtitle,
      city: poi.city,
      latitude: poi.latitude,
      longitude: poi.longitude,
      isPoi: true,
      provider: "curated",
    }));

    // Szybki zwrot tylko dla jednoznacznego dokładnego aliasu (np. „sci”, „galaxy”, „kaskada”, „zut”)
    if (curatedCandidates.length > 0 && !hasNumber && qTokens.length <= 2 && EXACT_CURATED_ALIAS_SET.has(qNorm)) {
      const fastResults: GeocodeResult[] = curatedCandidates.slice(0, 8).map((c) => ({
        label: c.label,
        subtitle: c.subtitle,
        city: c.city,
        latitude: c.latitude,
        longitude: c.longitude,
        isPoi: c.isPoi,
      }));
      saveCache(cacheKey, fastResults, "Szczecin POI");
      return NextResponse.json({ results: fastResults, source: "Szczecin POI" });
    }

    // 1. Równoległe zapytania do darmowych dostawców POI i adresów (+ opcjonalny TomTom)
    const [photonRes, arcgisRes, tomtomRes] = await Promise.all([
      queryPhotonSingle(query),
      queryArcgis(query, biasLat, biasLon),
      queryTomTom(query, biasLat, biasLon),
    ]);

    const allCandidates: ScoredGeocodeCandidate[] = [
      ...curatedCandidates,
      ...tomtomRes,
      ...arcgisRes,
      ...(photonRes ?? []),
    ];

    // 2. Fallback do Nominatim OSM, gdy Photon nie odpowiedział lub łączna liczba trafień jest mała
    const shouldTryNominatim = photonRes === null || allCandidates.length < 3;
    const nomRes = shouldTryNominatim ? await queryNominatim(query) : [];
    if (nomRes.length > 0) {
      allCandidates.push(...nomRes);
    }

    // Sprawdź wstępne trafienia po filtrowaniu szumu; jeśli brak pewnych wyników, odpytaj Google Places (oszczędza darmowy limit 5000/mies.)
    const preRanked = mergeAndRankGeocodeResults(allCandidates, query, {
      biasLat,
      biasLon,
      limit: 8,
    });
    const hasGoogleKey = Boolean(process.env.GOOGLE_PLACES_API_KEY?.trim());
    const googleRes =
      hasGoogleKey && query.length >= 3 && preRanked.length < 2
        ? await queryGooglePlaces(query)
        : [];
    if (googleRes.length > 0) {
      allCandidates.push(...googleRes);
    }

    const results =
      googleRes.length > 0
        ? mergeAndRankGeocodeResults(allCandidates, query, {
            biasLat,
            biasLon,
            limit: 8,
          })
        : preRanked;

    const activeSources: string[] = [];
    if (googleRes.length > 0) activeSources.push("Google Places");
    if (tomtomRes.length > 0) activeSources.push("TomTom");
    if (arcgisRes.length > 0) activeSources.push("ArcGIS POI");
    if (photonRes && photonRes.length > 0) activeSources.push("Photon");
    if (nomRes.length > 0) activeSources.push("Nominatim");
    if (curatedCandidates.length > 0 && activeSources.length === 0) activeSources.push("Szczecin POI");
    const sourceLabel = activeSources.join(" + ") || "OpenStreetMap";

    saveCache(cacheKey, results, sourceLabel);
    return NextResponse.json({ results, source: sourceLabel });
  } catch {
    return NextResponse.json(
      { results: [], error: "Wyszukiwarka miejsc chwilowo nie odpowiada." },
      { status: 502 },
    );
  }
}
