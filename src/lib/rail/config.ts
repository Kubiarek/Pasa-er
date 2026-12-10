/**
 * Konfiguracja i pomocniki dla zweryfikowanego feedu kolejowego
 * (Polish Trains GTFS — mkuran.pl / PKP PLK: Polregio, SKM Szczecin, PKP Intercity / TLK / EIC / EIP / EC).
 */

export const RAIL_STOP_PREFIX = "rail:";

export const polishRailConfig = {
  provider: "polish-trains-zp",
  region: "Zachodniopomorskie",
  license: "PKP PLK / Polish Trains GTFS (mkuran.pl)",
  feeds: {
    staticGtfs: "https://mkuran.pl/gtfs/polish_trains.zip",
    realtimeTripUpdates: "https://mkuran.pl/gtfs/polish_trains/updates.pb",
  },
  /**
   * Prostokąt geograficzny ograniczający import do woj. zachodniopomorskiego i korytarza szczecińskiego
   * (Szczecin, Police, Gryfino, Stargard, Goleniów, Nowogard, Świnoujście, Kołobrzeg, Koszalin, Choszczno),
   * dzięki czemu baza Neon pozostaje lekka (~3 MB) i błyskawiczna.
   */
  regionBbox: {
    minLat: 52.8,
    maxLat: 54.45,
    minLon: 14.0,
    maxLon: 16.35,
  },
  /**
   * Przewoźnicy włączani dla regionu zachodniopomorskiego:
   * PR = PolRegio (w tym SKM Szczecin S1/S2/S3), IC = PKP Intercity (IC, TLK, EIC, EIP, EC).
   */
  includedAgencies: new Set(["PR", "IC"]),
} as const;

export function isInRailRegion(lat: number, lon: number): boolean {
  const b = polishRailConfig.regionBbox;
  return lat >= b.minLat && lat <= b.maxLat && lon >= b.minLon && lon <= b.maxLon;
}

export function isRailStopId(externalId: string | null | undefined): boolean {
  return typeof externalId === "string" && externalId.startsWith(RAIL_STOP_PREFIX);
}

/**
 * Formatuje czytelne oznaczenie stanowiska / peronu:
 * - Dla przystanków ZDiTM: `stan. 80211`
 * - Dla stacji kolejowych z peronem: `peron 1 t. 1`
 * - Dla stacji kolejowych bez znanego peronu (`_FALLBACK`): `null` (nigdy nie pokazujemy surowego ID!).
 */
export function formatStopPlatformLabel(
  externalId: string | null | undefined,
  platformCode?: string | null,
): string | null {
  if (!externalId) return null;
  if (isRailStopId(externalId)) {
    const cleanCode = platformCode?.trim();
    if (cleanCode) return `peron ${cleanCode}`;
    // Wyciągnij numer peronu/toru z identyfikatora np. `rail:109_RAIL_1_2` -> `peron 1 t. 2`
    const match = /_RAIL_([^_]+)_([^_]+)$/i.exec(externalId);
    if (match) return `peron ${match[1]} t. ${match[2]}`;
    return null;
  }
  return `stan. ${externalId}`;
}
