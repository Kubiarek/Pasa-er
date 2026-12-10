import { NextRequest, NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

type GeocodeResult = {
  label: string;
  subtitle: string;
  city: string;
  latitude: number;
  longitude: number;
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

// Prostokąt geograficzny całej aglomeracji obsługiwanej przez ZDiTM Szczecin
// (Szczecin, Police, Mierzyn, Dobra, Bezrzecze, Warzymice, Przecław, Wołczkowo, Tanowo, Kołbaskowo, Kobylanka)
const AGGLO_BBOX = "14.30,53.28,14.85,53.62";
const SZCZECIN_LAT = 53.4285;
const SZCZECIN_LON = 14.5528;

const CACHE_TTL_MS = 15 * 60_000;
const MAX_CACHE_ENTRIES = 350;

const globalForGeocode = globalThis as unknown as {
  __pasazerGeocodeCacheV2?: Map<string, { savedAt: number; results: GeocodeResult[] }>;
};
const cache = (globalForGeocode.__pasazerGeocodeCacheV2 ??= new Map<
  string,
  { savedAt: number; results: GeocodeResult[] }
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

// Mapa miejscowości gminnych wokół Szczecina -> czytelna nazwa gminy dla rozróżnienia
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

function saveCache(key: string, results: GeocodeResult[]) {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, { savedAt: Date.now(), results });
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

function formatPhotonFeature(feature: PhotonFeature): GeocodeResult | null {
  const coords = feature.geometry?.coordinates;
  const props = feature.properties;
  if (!coords || coords.length < 2 || !props) return null;
  const [longitude, latitude] = coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

  // Odfiltruj duplikaty przystanków z OSM (przystanki ZDiTM mamy bezpośrednio z naszej bazy GTFS!)
  if (props.osm_value && SKIPPED_OSM_VALUES.has(props.osm_value)) return null;
  if (props.osm_key === "public_transport") return null;

  const streetBase = props.street?.trim() || "";
  const houseNumber = props.housenumber?.trim() || "";
  const streetFull = streetBase ? `${streetBase}${houseNumber ? ` ${houseNumber}` : ""}` : "";
  const name = props.name?.trim() || "";
  const city = props.city?.trim() || props.locality?.trim() || "";
  const district = props.district?.trim() || "";

  let label = "";
  const subtitleParts: string[] = [];

  if (streetFull && (!name || normalizeStr(name) === normalizeStr(streetBase))) {
    label = streetFull;
  } else if (name && streetFull && normalizeStr(name) !== normalizeStr(streetFull)) {
    label = name;
    subtitleParts.push(streetFull);
  } else if (name) {
    label = name;
  } else if (streetFull) {
    label = streetFull;
  } else {
    return null;
  }

  // Zawsze pokazuj dokładną miejscowość i dzielnicę / gminę (np. „Szczecin · Stare Miasto”, „Police · Osiedle…”, „Mierzyn · gm. Dobra”)
  if (city) {
    subtitleParts.push(city);
  }
  if (district && normalizeStr(district) !== normalizeStr(city)) {
    subtitleParts.push(district);
  } else if (city) {
    const gmina = GMINA_BY_LOCALITY[city.toLocaleLowerCase("pl-PL")];
    if (gmina) subtitleParts.push(gmina);
    else if (props.county && normalizeStr(props.county) !== normalizeStr(city)) {
      subtitleParts.push(props.county);
    }
  }

  return {
    label,
    subtitle: subtitleParts.join(" · ") || "Aglomeracja Szczecin",
    city: city || "Szczecin",
    latitude,
    longitude,
  };
}

async function queryPhoton(url: string): Promise<PhotonFeature[]> {
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "Pasazer-Szczecin/0.2 (Szczecin transit assistant)",
    },
    signal: AbortSignal.timeout(4_000),
  });
  if (!response.ok) throw new Error(`Photon HTTP ${response.status}`);
  const payload = (await response.json()) as { features?: PhotonFeature[] };
  return Array.isArray(payload.features) ? payload.features : [];
}

/**
 * Geokoder dla całej aglomeracji ZDiTM Szczecin (Photon / Komoot API z bounding boxem
 * `14.30..14.85, 53.28..53.62`, bez sztywnego dopisywania „Szczecin”).
 * Rozróżnia duble ulic między gminami (np. Wyszyńskiego w Szczecinie i w Policach)
 * oraz natychmiast odnajduje adresy w gminach ościennych (np. Genewska 36 -> Mierzyn).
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
    return NextResponse.json({ results: [], source: "photon" });
  }
  if (query.length > 120) {
    return NextResponse.json({ results: [], error: "Zapytanie jest zbyt długie." }, { status: 400 });
  }

  const cacheKey = normalizeStr(query);
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS) {
    return NextResponse.json({ results: cached.results, source: "cache" });
  }

  try {
    const hasNumber = /\d/.test(query);

    // 1. Zapytanie po ulicach/adresach w całym prostokącie aglomeracji ZDiTM (bez ostrego biasu,
    //    żeby np. „Wyszyńskiego” i „Wyszyńskiego 10” zwracały zarówno Szczecin, jak i Police!):
    //    - gdy użytkownik NIE wpisał numeru domu: pytamy tylko o layer=street (limit=50),
    //      żeby dziesiątki numerów domów ze Szczecina nie wypchnęły ulic o tej samej nazwie w Policach/Mierzynie;
    //    - gdy użytkownik WPISAŁ numer domu: pytamy o layer=house + layer=street (limit=30).
    const streetUrl = new URL("https://photon.komoot.io/api/");
    streetUrl.searchParams.set("q", query);
    streetUrl.searchParams.set("bbox", AGGLO_BBOX);
    if (hasNumber) {
      streetUrl.searchParams.append("layer", "house");
      streetUrl.searchParams.append("layer", "street");
      streetUrl.searchParams.set("limit", "30");
    } else {
      streetUrl.searchParams.append("layer", "street");
      streetUrl.searchParams.set("limit", "50");
    }

    // 2. Dla zapytań bez numeru domu równolegle szukamy też punktów POI (np. Galaxy, Stadion, Szpital)
    const poiUrl = new URL("https://photon.komoot.io/api/");
    poiUrl.searchParams.set("q", query);
    poiUrl.searchParams.set("bbox", AGGLO_BBOX);
    poiUrl.searchParams.set("lat", String(SZCZECIN_LAT));
    poiUrl.searchParams.set("lon", String(SZCZECIN_LON));
    poiUrl.searchParams.set("limit", "10");

    const [streetFeatures, poiFeatures] = await Promise.all([
      queryPhoton(streetUrl.toString()),
      hasNumber ? Promise.resolve([]) : queryPhoton(poiUrl.toString()).catch(() => []),
    ]);

    const seen = new Set<string>();
    const combined: GeocodeResult[] = [];

    // Najpierw ulice/adresy, potem unikalne POI
    for (const feature of [...streetFeatures, ...poiFeatures]) {
      const formatted = formatPhotonFeature(feature);
      if (!formatted) continue;

      // Deduplikacja segmentów tej samej ulicy w tym samym mieście (zachowuje osobno Szczecin, Police, Mierzyn!)
      const dedupKey = `${normalizeStr(formatted.label)}|${normalizeStr(formatted.city)}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      combined.push(formatted);
    }

    // Odfiltruj przypadkowe trafienia fuzzy Photona (np. zupełnie inna ulica), jeśli mamy realne dopasowania słów z zapytania
    const qNorm = normalizeStr(query);
    const qTokens = qNorm.split(/\s+/).filter((t) => t.length >= 2);
    const matchingTokenHits = combined.filter((item) => {
      const haystack = normalizeStr(`${item.label} ${item.subtitle}`);
      return qTokens.some((tok) => haystack.includes(tok));
    });
    const rankedPool = matchingTokenHits.length > 0 ? matchingTokenHits : combined;

    // Lekkie sortowanie: preferuj dokładniejsze dopasowanie oraz Szczecin przed gminami ościennymi,
    // ale zawsze zachowuj różne miejscowości (np. Szczecin i Police obok siebie!)
    rankedPool.sort((a, b) => {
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

    const results = rankedPool.slice(0, 7);
    saveCache(cacheKey, results);
    return NextResponse.json({ results, source: "Photon (OpenStreetMap)" });
  } catch {
    return NextResponse.json(
      { results: [], error: "Wyszukiwarka adresów chwilowo nie odpowiada." },
      { status: 502 },
    );
  }
}
