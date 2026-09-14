import { NextRequest, NextResponse } from "next/server";

type GeocodeResult = { label: string; latitude: number; longitude: number };

const cache = new Map<string, { savedAt: number; results: GeocodeResult[] }>();
let lastRequestAt = 0;

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("q")?.trim();
  if (!query || query.length < 3) return NextResponse.json({ results: [] });
  const key = query.toLocaleLowerCase("pl-PL");
  const cached = cache.get(key);
  if (cached && Date.now() - cached.savedAt < 86_400_000) return NextResponse.json({ results: cached.results, source: "cache" });
  if (Date.now() - lastRequestAt < 1_000) return NextResponse.json({ results: [], retryAfterMs: 1_000 - (Date.now() - lastRequestAt) }, { status: 429 });

  try {
    lastRequestAt = Date.now();
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("q", `${query}, Szczecin`);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("limit", "5");
    url.searchParams.set("countrycodes", "pl");
    url.searchParams.set("viewbox", "14.43,53.50,14.72,53.32");
    url.searchParams.set("bounded", "1");
    const response = await fetch(url, { headers: { "User-Agent": "Pasazer-Szczecin/0.1 (contact: local-development)", Accept: "application/json" }, signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw new Error("Geocoding request failed");
    const payload = await response.json() as { display_name: string; lat: string; lon: string }[];
    const results = payload.flatMap((item) => {
      const latitude = Number(item.lat); const longitude = Number(item.lon);
      return Number.isFinite(latitude) && Number.isFinite(longitude) ? [{ label: item.display_name, latitude, longitude }] : [];
    });
    cache.set(key, { savedAt: Date.now(), results });
    return NextResponse.json({ results, source: "OpenStreetMap" });
  } catch {
    return NextResponse.json({ error: "Nie udało się wyszukać adresu." }, { status: 502 });
  }
}
