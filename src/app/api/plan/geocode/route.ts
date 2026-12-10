import { NextRequest, NextResponse } from "next/server";

type GeocodeResult = {
  label: string;
  subtitle: string;
  latitude: number;
  longitude: number;
};

type NominatimItem = {
  name?: string;
  display_name: string;
  lat: string;
  lon: string;
  address?: {
    road?: string;
    house_number?: string;
    suburb?: string;
    quarter?: string;
    neighbourhood?: string;
    city_district?: string;
    city?: string;
    town?: string;
    village?: string;
  };
};

const CACHE_TTL_MS = 86_400_000;
const MAX_CACHE_ENTRIES = 300;
const MIN_REQUEST_GAP_MS = 1_000;

const globalForGeocode = globalThis as unknown as {
  __pasazerGeocodeCache?: Map<string, { savedAt: number; results: GeocodeResult[] }>;
  __pasazerGeocodeLastReq?: number;
};
const cache = (globalForGeocode.__pasazerGeocodeCache ??= new Map<
  string,
  { savedAt: number; results: GeocodeResult[] }
>());

function saveCache(key: string, results: GeocodeResult[]) {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, { savedAt: Date.now(), results });
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

/**
 * Zamienia gigantyczne `display_name` z Nominatim (często >150 znaków)
 * na krótką, czytelną etykietę (np. „Stadion Miejski im. Floriana Krygiera”
 * + podtytuł „ul. Mieczysława Karłowicza · Pogodno”).
 */
function formatNominatimPlace(item: NominatimItem): { label: string; subtitle: string } {
  const addr = item.address ?? {};
  const street = addr.road ? `${addr.road}${addr.house_number ? ` ${addr.house_number}` : ""}` : "";
  const district = addr.suburb || addr.quarter || addr.neighbourhood || addr.city_district || "";
  const city = addr.city || addr.town || addr.village || "Szczecin";
  const poiName = item.name?.trim() || "";

  let label: string;
  let subtitleParts: string[];

  if (poiName && poiName.toLowerCase() !== street.toLowerCase()) {
    label = poiName;
    subtitleParts = [street, district, city !== "Szczecin" ? city : ""].filter(Boolean);
  } else if (street) {
    label = street;
    subtitleParts = [district, city].filter(Boolean);
  } else {
    const parts = item.display_name
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part && !/^(województwo|polska|\d{2}-\d{3})/i.test(part));
    label = parts[0] || item.display_name;
    subtitleParts = parts.slice(1, 3);
  }

  return {
    label,
    subtitle: subtitleParts.join(" · ") || "Szczecin",
  };
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("q")?.trim();
  if (!query || query.length < 3) return NextResponse.json({ results: [] });

  const key = query.toLocaleLowerCase("pl-PL");
  const cached = cache.get(key);
  if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS) {
    return NextResponse.json({ results: cached.results, source: "cache" });
  }

  const elapsed = Date.now() - (globalForGeocode.__pasazerGeocodeLastReq ?? 0);
  if (elapsed < MIN_REQUEST_GAP_MS) {
    const retryAfterMs = MIN_REQUEST_GAP_MS - elapsed;
    return NextResponse.json(
      { error: "Zbyt wiele zapytań o adres. Spróbuj za sekundę.", results: [], retryAfterMs },
      { status: 429, headers: { "Retry-After": "1" } },
    );
  }

  try {
    globalForGeocode.__pasazerGeocodeLastReq = Date.now();
    const hasMunicipality =
      /\b(szczecin|police|mierzyn|dobra|kołbaskowo|kolbaskowo|radziszewo|przecław|przeclaw|warzymice|bezrzecze|wołczkowo|wolczkowo|tanowo|pilchowo|za[łl]om)\b/i.test(
        query,
      );
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("q", hasMunicipality ? query : `${query}, Szczecin`);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("limit", "5");
    url.searchParams.set("countrycodes", "pl");
    // Pełna aglomeracja obsługiwana przez ZDiTM Szczecin (w tym Police, Załom, Radziszewo, Mierzyn, Dobra)
    url.searchParams.set("viewbox", "14.38,53.58,14.80,53.28");
    url.searchParams.set("bounded", "1");

    const response = await fetch(url, {
      headers: {
        "User-Agent": "Pasazer-Szczecin/0.1 (Szczecin transit assistant)",
        Accept: "application/json",
        "Accept-Language": "pl",
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error("Geocoding request failed");

    const payload = (await response.json()) as NominatimItem[];
    const seen = new Set<string>();
    const results: GeocodeResult[] = [];

    for (const item of payload) {
      const latitude = Number(item.lat);
      const longitude = Number(item.lon);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
      const formatted = formatNominatimPlace(item);
      const dedup = `${formatted.label.toLowerCase()}|${formatted.subtitle.toLowerCase()}`;
      if (seen.has(dedup)) continue;
      seen.add(dedup);
      results.push({ ...formatted, latitude, longitude });
    }

    saveCache(key, results);
    return NextResponse.json({ results, source: "OpenStreetMap" });
  } catch {
    return NextResponse.json({ error: "Nie udało się wyszukać adresu." }, { status: 502 });
  }
}
