/**
 * Czysta logika normalizacji, filtrowania, deduplikacji i rankingu wyników wyszukiwania miejsc (POI + adresy)
 * dla aglomeracji Szczecin. Zero importów bazy ani Next.js — w pełni testowalna jednostkowo.
 */

export type GeocodeProvider = "curated" | "google" | "tomtom" | "arcgis" | "photon" | "nominatim";

export type GeocodeResult = {
  label: string;
  subtitle: string;
  city: string;
  latitude: number;
  longitude: number;
  isPoi?: boolean;
};

export type ScoredGeocodeCandidate = GeocodeResult & {
  provider: GeocodeProvider;
  providerScore?: number;
  rawCategory?: string;
};

export type ArcgisCandidate = {
  address?: string;
  score?: number;
  location?: { x?: number; y?: number };
  attributes?: {
    Addr_type?: string;
    Type?: string;
    PlaceName?: string;
    Place_addr?: string;
    StAddr?: string;
    City?: string;
    Subregion?: string;
    Region?: string;
  };
};

export type GooglePlaceItem = {
  displayName?: { text?: string };
  shortFormattedAddress?: string;
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  primaryTypeDisplayName?: { text?: string };
};

export type TomTomResultItem = {
  type?: string;
  score?: number;
  poi?: {
    name?: string;
    categories?: string[];
  };
  address?: {
    streetName?: string;
    streetNumber?: string;
    municipality?: string;
    municipalitySubdivision?: string;
    countrySecondarySubdivision?: string;
    freeformAddress?: string;
  };
  position?: { lat?: number; lon?: number };
};

// Prostokąt geograficzny aglomeracji obsługiwanej przez ZDiTM Szczecin
export const AGGLO_BOUNDS = {
  minLat: 53.28,
  maxLat: 53.62,
  minLon: 14.3,
  maxLon: 14.85,
} as const;

export const SZCZECIN_CENTER = {
  lat: 53.4285,
  lon: 14.5528,
} as const;

const STREET_PREFIX_TOKENS = new Set([
  "ul",
  "ulica",
  "al",
  "aleja",
  "pl",
  "plac",
  "os",
  "osiedle",
  "sw",
  "ks",
  "gen",
  "im",
]);

// Ogólne słowa kategorii/miasta — same w sobie nie wystarczą, by dopasować przypadkowy obiekt,
// gdy użytkownik podał też konkretną nazwę własną (np. „top boy barber shop” nie powinno zwrócić losowego „Barber”).
const GENERIC_CATEGORY_TOKENS = new Set([
  "barber",
  "barbershop",
  "shop",
  "salon",
  "studio",
  "sklep",
  "market",
  "centrum",
  "galeria",
  "restauracja",
  "kawiarnia",
  "cafe",
  "kebab",
  "pizza",
  "pizzeria",
  "apteka",
  "silownia",
  "fitness",
  "hotel",
  "bank",
  "szkola",
  "szczecin",
  "police",
  "mierzyn",
  "polska",
  "fryzjer",
  "meski",
  "damski",
  "przychodnia",
  "klinika",
  "dentysta",
  "paczkomat",
]);

const ARCGIS_LOCALITY_ADDR_TYPES = new Set([
  "Locality",
  "Subregion",
  "Region",
  "Country",
  "Postal",
  "PostalExt",
  "AdminPlace",
  "Zone",
]);

const ARCGIS_TYPE_LABELS_PL: Record<string, string> = {
  "beauty salon": "salon / barber",
  "barber shop": "barber",
  "hair salon": "fryzjer",
  restaurant: "restauracja",
  "fast food": "fast food",
  "coffee shop": "kawiarnia",
  "tea house": "kawiarnia",
  bakery: "piekarnia",
  "ice cream shop": "lodziarnia",
  "bar or pub": "bar / pub",
  nightclub: "klub",
  grocery: "sklep",
  supermarket: "supermarket",
  "convenience store": "sklep",
  "department store": "sklep",
  "clothing store": "sklep odzieżowy",
  "shoe store": "sklep obuwniczy",
  "electronics store": "elektronika",
  "home improvement store": "sklep budowlany",
  "furniture store": "sklep meblowy",
  "sporting goods store": "sklep sportowy",
  "pet store": "sklep zoologiczny",
  bookstore: "księgarnia",
  pharmacy: "apteka",
  "drug store": "drogeria / apteka",
  "fitness center": "siłownia / fitness",
  "health club": "siłownia / fitness",
  "sports center": "obiekt sportowy",
  "swimming pool": "basen",
  "shopping center": "galeria handlowa",
  hospital: "szpital",
  "medical clinic": "przychodnia",
  doctor: "lekarz",
  dentist: "dentysta",
  veterinarian: "weterynarz",
  hotel: "hotel",
  hostel: "hostel",
  bank: "bank",
  atm: "bankomat",
  "post office": "poczta / paczkomat",
  school: "szkoła",
  "higher education": "uczelnia",
  college: "uczelnia",
  university: "uczelnia",
  library: "biblioteka",
  museum: "muzeum",
  cinema: "kino",
  theater: "teatr",
  park: "park",
  "gas station": "stacja paliw",
  "ev charging station": "ładowarka EV",
  "car wash": "myjnia",
  "auto repair": "warsztat",
  "government office": "urząd",
  "police station": "policja",
  church: "kościół",
};

const PROVIDER_PRIORITY: Record<GeocodeProvider, number> = {
  curated: 0,
  google: 1,
  tomtom: 2,
  arcgis: 3,
  photon: 4,
  nominatim: 5,
};

export function isInsideAgglomeration(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= AGGLO_BOUNDS.minLat &&
    lat <= AGGLO_BOUNDS.maxLat &&
    lon >= AGGLO_BOUNDS.minLon &&
    lon <= AGGLO_BOUNDS.maxLon
  );
}

/**
 * Normalizuje tekst do porównań: polskie małe litery, ł -> l, bez diakrytyków,
 * apostrofy wewnątrz słów sklejone (McDonald's -> mcdonalds), pozostała interpunkcja -> spacja.
 */
export function normalizeGeocodeText(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase("pl-PL")
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Wersja bez spacji — dopasowuje „barber shop” ↔ „barbershop”, „in post” ↔ „inpost”. */
export function compactGeocodeText(value: string): string {
  return normalizeGeocodeText(value).replace(/\s+/g, "");
}

/** Tokeny wyszukiwania: usuwa prefiksy typu „ul.”/„al.” jeśli są inne słowa; zachowuje numery domów. */
export function extractQueryTokens(query: string): string[] {
  const raw = normalizeGeocodeText(query).split(/\s+/).filter(Boolean);
  const meaningful = raw.filter((tok) => tok.length >= 2 || /\d/.test(tok));
  const withoutPrefixes = meaningful.filter((tok) => !STREET_PREFIX_TOKENS.has(tok));
  return withoutPrefixes.length > 0 ? withoutPrefixes : meaningful;
}

export function cleanPolishStreet(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/^ulica\s+/i, "ul. ")
    .replace(/^aleja\s+/i, "al. ")
    .replace(/^plac\s+/i, "pl. ")
    .replace(/^osiedle\s+/i, "os. ");
}

export function translateArcgisType(rawType?: string | null): string | null {
  if (!rawType) return null;
  const key = rawType.trim().toLowerCase();
  if (!key) return null;
  return ARCGIS_TYPE_LABELS_PL[key] ?? null;
}

export function formatArcgisCandidate(
  candidate: ArcgisCandidate,
  query: string,
): ScoredGeocodeCandidate | null {
  const lat = candidate.location?.y;
  const lon = candidate.location?.x;
  if (typeof lat !== "number" || typeof lon !== "number" || !isInsideAgglomeration(lat, lon)) {
    return null;
  }

  const attrs = candidate.attributes ?? {};
  const addrType = attrs.Addr_type ?? "";
  const placeName = attrs.PlaceName?.trim() || "";
  const stAddr = cleanPolishStreet(attrs.StAddr);
  const city = attrs.City?.trim() || "Szczecin";
  const rawType = attrs.Type?.trim() || "";
  const qTokens = extractQueryTokens(query);
  const qCompact = compactGeocodeText(query);

  // Odrzucaj ogólne fallbacki miast/regionów (np. „Top Boy Szczecin” -> centrum Szczecina)
  if (ARCGIS_LOCALITY_ADDR_TYPES.has(addrType) || rawType.toLowerCase() === "city") {
    const cityNorm = normalizeGeocodeText(placeName || city);
    const matchesCityOnly =
      qTokens.length <= 1 && (cityNorm === normalizeGeocodeText(query) || cityNorm.startsWith(qCompact));
    if (!matchesCityOnly) return null;
  }

  const isPoi =
    addrType === "POI" ||
    Boolean(
      placeName &&
        rawType &&
        addrType !== "PointAddress" &&
        addrType !== "StreetAddress" &&
        addrType !== "StreetAddressExt" &&
        addrType !== "StreetName",
    );

  let label = "";
  let subtitle = "";

  if (isPoi && placeName) {
    label = placeName;
    const parts: string[] = [];
    if (stAddr && normalizeGeocodeText(stAddr) !== normalizeGeocodeText(placeName)) {
      parts.push(stAddr);
    }
    if (city) parts.push(city);
    const plType = translateArcgisType(rawType);
    if (plType) parts.push(plType);
    subtitle = parts.join(" · ") || "Aglomeracja Szczecin";
  } else {
    const cleanAddr = stAddr || cleanPolishStreet(candidate.address?.split(",")[0]);
    if (!cleanAddr) return null;
    label = cleanAddr;
    subtitle = city || "Aglomeracja Szczecin";
  }

  return {
    label,
    subtitle,
    city,
    latitude: lat,
    longitude: lon,
    isPoi: isPoi || undefined,
    provider: "arcgis",
    providerScore: typeof candidate.score === "number" ? candidate.score : undefined,
    rawCategory: rawType || undefined,
  };
}

export function formatGooglePlace(place: GooglePlaceItem): ScoredGeocodeCandidate | null {
  const lat = place.location?.latitude;
  const lon = place.location?.longitude;
  const name = place.displayName?.text?.trim();
  if (!name || typeof lat !== "number" || typeof lon !== "number" || !isInsideAgglomeration(lat, lon)) {
    return null;
  }

  const rawAddr = (place.shortFormattedAddress || place.formattedAddress || "")
    .replace(/,\s*Polska$/i, "")
    .replace(/,\s*Poland$/i, "")
    .trim();

  // Wyciągnij miasto (ostatni człon po przecinku) lub domyślnie Szczecin
  const addrParts = rawAddr
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  const lastPart = addrParts[addrParts.length - 1] ?? "";
  const cityClean = lastPart.replace(/^\d{2}-\d{3}\s*/, "").trim() || "Szczecin";
  const streetPart = addrParts.length > 1 ? cleanPolishStreet(addrParts[0]) : cleanPolishStreet(rawAddr);
  const typeLabel = place.primaryTypeDisplayName?.text?.trim();

  const subtitleParts: string[] = [];
  if (streetPart && normalizeGeocodeText(streetPart) !== normalizeGeocodeText(name)) {
    subtitleParts.push(streetPart);
  }
  if (cityClean && (!streetPart || !normalizeGeocodeText(streetPart).includes(normalizeGeocodeText(cityClean)))) {
    subtitleParts.push(cityClean);
  }
  if (typeLabel) subtitleParts.push(typeLabel.toLocaleLowerCase("pl-PL"));

  return {
    label: name,
    subtitle: subtitleParts.join(" · ") || "Szczecin",
    city: cityClean,
    latitude: lat,
    longitude: lon,
    isPoi: true,
    provider: "google",
    providerScore: 100,
    rawCategory: typeLabel,
  };
}

export function formatTomTomResult(item: TomTomResultItem): ScoredGeocodeCandidate | null {
  const lat = item.position?.lat;
  const lon = item.position?.lon;
  if (typeof lat !== "number" || typeof lon !== "number" || !isInsideAgglomeration(lat, lon)) {
    return null;
  }

  const addr = item.address ?? {};
  const streetBase = cleanPolishStreet(addr.streetName);
  const streetFull = streetBase
    ? `${streetBase}${addr.streetNumber ? ` ${addr.streetNumber.trim()}` : ""}`
    : "";
  const city = addr.municipality?.trim() || "Szczecin";
  const isPoi = item.type === "POI" && Boolean(item.poi?.name?.trim());

  let label = "";
  const subtitleParts: string[] = [];

  if (isPoi && item.poi?.name) {
    label = item.poi.name.trim();
    if (streetFull) subtitleParts.push(streetFull);
    if (city) subtitleParts.push(city);
    const cat = item.poi.categories?.[0]?.trim();
    if (cat) subtitleParts.push(cat.toLocaleLowerCase("pl-PL"));
  } else if (streetFull) {
    label = streetFull;
    if (city) subtitleParts.push(city);
    if (addr.municipalitySubdivision && normalizeGeocodeText(addr.municipalitySubdivision) !== normalizeGeocodeText(city)) {
      subtitleParts.push(addr.municipalitySubdivision.trim());
    }
  } else if (addr.freeformAddress?.trim()) {
    label = cleanPolishStreet(addr.freeformAddress.split(",")[0]);
    if (city) subtitleParts.push(city);
  } else {
    return null;
  }

  return {
    label,
    subtitle: subtitleParts.join(" · ") || "Aglomeracja Szczecin",
    city,
    latitude: lat,
    longitude: lon,
    isPoi: isPoi || undefined,
    provider: "tomtom",
    providerScore: typeof item.score === "number" ? item.score : undefined,
  };
}

function approxDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat1 - lat2) * 111_000;
  const dLon = (lon1 - lon2) * 66_000; // cos(53.4°) ≈ 0.596
  return Math.hypot(dLat, dLon);
}

function matchesTokenInText(token: string, normText: string, compactText: string): boolean {
  return normText.includes(token) || compactText.includes(token);
}

function evaluateCandidateRelevance(
  item: ScoredGeocodeCandidate,
  qNorm: string,
  qCompact: string,
  qTokens: string[],
  distinctiveTokens: string[],
): { keep: boolean; matchTier: number; matchedCount: number } {
  // Kuratorowane POI oraz Google Places są już zweryfikowane pod kątem trafności dla zapytania
  const labelNorm = normalizeGeocodeText(item.label);
  const labelCompact = compactGeocodeText(item.label);
  const fullNorm = normalizeGeocodeText(`${item.label} ${item.subtitle} ${item.rawCategory ?? ""}`);
  const fullCompact = compactGeocodeText(`${item.label} ${item.subtitle} ${item.rawCategory ?? ""}`);

  const allTokensInLabel = qTokens.length > 0 && qTokens.every((t) => matchesTokenInText(t, labelNorm, labelCompact));
  const allTokensInFull = qTokens.length > 0 && qTokens.every((t) => matchesTokenInText(t, fullNorm, fullCompact));
  const compactInLabel = qCompact.length >= 3 && labelCompact.includes(qCompact);
  const compactInFull = qCompact.length >= 3 && fullCompact.includes(qCompact);

  const matchedCount = qTokens.filter((t) => matchesTokenInText(t, fullNorm, fullCompact)).length;
  const matchedDistinctive = distinctiveTokens.filter((t) => matchesTokenInText(t, fullNorm, fullCompact)).length;

  let matchTier = 4;
  if (labelNorm === qNorm || labelCompact === qCompact) {
    matchTier = 0;
  } else if (labelNorm.includes(qNorm) || compactInLabel) {
    matchTier = 1;
  } else if (allTokensInLabel) {
    matchTier = 2;
  } else if (allTokensInFull || compactInFull) {
    matchTier = 3;
  }

  if (item.provider === "curated") {
    return { keep: true, matchTier: Math.min(matchTier, 1), matchedCount: qTokens.length };
  }

  // Dla Google Places ufamy trafności nawet przy synonimach (np. „fryzjer” -> nazwa własna),
  // o ile zapytanie ma >= 2 znaki i wynik mieści się w aglomeracji.
  if (item.provider === "google") {
    return { keep: true, matchTier, matchedCount };
  }

  // Gdy zapytanie zawiera słowa charakterystyczne (np. „top”, „boy” w „top boy barber shop”),
  // nie pokazuj losowych obiektów pasujących wyłącznie po słowie generycznym „barber”!
  if (distinctiveTokens.length > 0 && matchedDistinctive === 0 && !compactInFull) {
    return { keep: false, matchTier: 9, matchedCount };
  }

  // Dla zapytań wielowyrazowych wymagaj co najmniej połowy słów charakterystycznych
  if (distinctiveTokens.length >= 2 && matchedDistinctive < Math.ceil(distinctiveTokens.length / 2) && !compactInFull) {
    return { keep: false, matchTier: 9, matchedCount };
  }

  if (qTokens.length > 0 && matchedCount === 0 && !compactInFull) {
    return { keep: false, matchTier: 9, matchedCount };
  }

  return { keep: true, matchTier, matchedCount };
}

/**
 * Scala wyniki ze wszystkich źródeł (Curated, Google, TomTom, ArcGIS, Photon, Nominatim),
 * usuwa duplikaty przestrzenne (~110 m) oraz szum słabych dopasowań i sortuje po trafności + bliskości.
 */
export function mergeAndRankGeocodeResults(
  candidates: ScoredGeocodeCandidate[],
  query: string,
  options: { biasLat?: number; biasLon?: number; limit?: number } = {},
): GeocodeResult[] {
  const biasLat = options.biasLat ?? SZCZECIN_CENTER.lat;
  const biasLon = options.biasLon ?? SZCZECIN_CENTER.lon;
  const limit = options.limit ?? 8;

  const qNorm = normalizeGeocodeText(query);
  const qCompact = compactGeocodeText(query);
  const qTokens = extractQueryTokens(query);
  const distinctiveTokens = qTokens.filter((t) => !GENERIC_CATEGORY_TOKENS.has(t));

  // Najpierw usuń duplikaty (preferując wyższy priorytet dostawcy oraz bogatszy opis)
  const sortedByQuality = [...candidates]
    .filter((c) => isInsideAgglomeration(c.latitude, c.longitude))
    .sort((a, b) => {
      const pDiff = PROVIDER_PRIORITY[a.provider] - PROVIDER_PRIORITY[b.provider];
      if (pDiff !== 0) return pDiff;
      return b.subtitle.length - a.subtitle.length;
    });

  const deduped: ScoredGeocodeCandidate[] = [];
  for (const item of sortedByQuality) {
    const itemCompact = compactGeocodeText(item.label);
    const itemCity = normalizeGeocodeText(item.city);
    const isDup = deduped.some((existing) => {
      const existingCompact = compactGeocodeText(existing.label);
      if (existingCompact === itemCompact) {
        if (approxDistanceMeters(existing.latitude, existing.longitude, item.latitude, item.longitude) < 120) {
          return true;
        }
        // Dwa identyczne adresy (nie-POI) w tym samym mieście (np. Photon + ArcGIS)
        if (!item.isPoi && !existing.isPoi && normalizeGeocodeText(existing.city) === itemCity) {
          return true;
        }
      }
      // Ten sam obiekt pod nieznacznie inną pisownią w promieniu 45 m (np. „KFC” vs „KFC Galaxy” o tej samej lokalizacji tylko gdy jedna nazwa zawiera drugą)
      if (
        item.isPoi &&
        existing.isPoi &&
        (existingCompact.includes(itemCompact) || itemCompact.includes(existingCompact)) &&
        approxDistanceMeters(existing.latitude, existing.longitude, item.latitude, item.longitude) < 45
      ) {
        return true;
      }
      return false;
    });

    if (!isDup) {
      deduped.push(item);
    }
  }

  const evaluated = deduped
    .map((item) => ({
      item,
      rel: evaluateCandidateRelevance(item, qNorm, qCompact, qTokens, distinctiveTokens),
    }))
    .filter((entry) => entry.rel.keep);

  // Jeśli mamy trafienia z pełnym dopasowaniem słów, nie zaśmiecaj listy słabymi trafieniami częściowymi
  const hasStrongHits = evaluated.some((e) => e.rel.matchTier <= 3);
  const finalPool = hasStrongHits
    ? evaluated.filter((e) => e.rel.matchTier <= 3 || e.item.provider === "curated" || e.item.provider === "google")
    : evaluated;

  finalPool.sort((a, b) => {
    if (a.rel.matchTier !== b.rel.matchTier) return a.rel.matchTier - b.rel.matchTier;
    if (a.rel.matchedCount !== b.rel.matchedCount) return b.rel.matchedCount - a.rel.matchedCount;

    const aProv = PROVIDER_PRIORITY[a.item.provider];
    const bProv = PROVIDER_PRIORITY[b.item.provider];
    if (aProv !== bProv) return aProv - bProv;

    const aSzczecin = normalizeGeocodeText(a.item.city) === "szczecin" ? 0 : 1;
    const bSzczecin = normalizeGeocodeText(b.item.city) === "szczecin" ? 0 : 1;
    if (aSzczecin !== bSzczecin) return aSzczecin - bSzczecin;

    const distA = approxDistanceMeters(a.item.latitude, a.item.longitude, biasLat, biasLon);
    const distB = approxDistanceMeters(b.item.latitude, b.item.longitude, biasLat, biasLon);
    return distA - distB;
  });

  return finalPool.slice(0, limit).map(({ item }) => ({
    label: item.label,
    subtitle: item.subtitle,
    city: item.city,
    latitude: item.latitude,
    longitude: item.longitude,
    isPoi: item.isPoi,
  }));
}
