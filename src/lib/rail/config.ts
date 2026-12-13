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
   * Prostokąt geograficzny obejmujący całe woj. zachodniopomorskie i przygraniczne korytarze szczecińskie
   * (Szczecin, Police, Gryfino, Stargard, Goleniów, Nowogard, Świnoujście, Kołobrzeg, Koszalin, Choszczno,
   * oraz przygraniczne stacje DB: Pasewalk, Angermünde, Löcknitz, Grambow, Tantow, Casekow, Passow),
   * dzięki czemu baza Neon pozostaje lekka i błyskawiczna w ramach darmowego planu (512 MB).
   */
  regionBbox: {
    minLat: 52.8,
    maxLat: 54.45,
    minLon: 13.95,
    maxLon: 16.35,
  },
  /**
   * Przewoźnicy włączani dla regionu zachodniopomorskiego:
   * PR = PolRegio (w tym SKM Szczecin S1/S2/S3 i kursy transgraniczne PL↔DE),
   * IC = PKP Intercity (IC, TLK, EIC, EIP, EC).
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

const GERMAN_RAIL_PATTERN =
  /(?:^|[^\p{L}\p{N}])(angerm[uü]nde|l[uü]beck|pasewalk|l[oö]cknitz|grambow|tantow|casekow|petershagen|passow|sch[oö]now|zerrenthin|berlin|schwedt|rostock|stralsund|b[uü]tzow|neubrandenburg|uckermark|ueckerm[uü]nde|[uü]ckerm[uü]nde|stadttore|schwerin|eberswalde|prenzlau|hamburg)(?=$|[^\p{L}\p{N}])/iu;

export function isGermanBorderName(text: string | null | undefined): boolean {
  if (!text) return false;
  return GERMAN_RAIL_PATTERN.test(text);
}

export type ParsedRailHeadsign = {
  destination: string;
  trainName: string | null;
  trainCode: string | null;
};

/**
 * Parsuje wzbogacony `headsign` z importera kolejowego, np.:
 * - `"Warszawa Wschodnia · Bolesław Prus [EIC 8100]"` -> `{ destination: "Warszawa Wschodnia", trainName: "Bolesław Prus", trainCode: "EIC 8100" }`
 * - `"Stargard [R 88214]"` -> `{ destination: "Stargard", trainName: null, trainCode: "R 88214" }`
 * - `"Szczecin Główny · Chrobry"` -> `{ destination: "Szczecin Główny", trainName: "Chrobry", trainCode: null }`
 */
export function parseRailHeadsign(rawHeadsign: string | null | undefined): ParsedRailHeadsign {
  const raw = (rawHeadsign ?? "").trim();
  if (!raw) return { destination: "Pociąg pasażerski", trainName: null, trainCode: null };

  let trainCode: string | null = null;
  const codeMatch = /\s*\[([^\]]{2,24})\]\s*$/.exec(raw);
  const withoutCode = codeMatch ? raw.slice(0, codeMatch.index).trim() : raw;
  if (codeMatch) {
    trainCode = codeMatch[1].trim();
  }

  const parts = withoutCode.split(/\s*·\s*/).filter(Boolean);
  const destination = parts[0] ?? withoutCode;
  const trainName = parts.length > 1 ? parts.slice(1).join(" · ") : null;

  return { destination, trainName, trainCode };
}

export type RailCategory = "regio" | "skm" | "ic" | "crossborder-de" | "zka";

export type RailClassification = {
  category: RailCategory;
  carrier: string;
  colorHex: string;
  badgeClass: string;
  isReplacementBus: boolean;
  isCrossBorderDe: boolean;
};

/**
 * Jednolita klasyfikacja kolorystyczna i przewoźników na mapie pociągów oraz w tablicach:
 * - Polregio (`REG`, `REG P`, `R20`): pomarańczowy `#EA580C`
 * - SKM Szczecin (`S1–S3`): szmaragdowy `#059669`
 * - PKP Intercity (`IC`, `TLK`, `EIC`, `EIP`, `EC`): niebieski `#2563EB`
 * - Kolej transgraniczna PL ↔ DE (`Angermünde`, `Lübeck`, `Pasewalk`, `Berlin`…): malinowy `#E11D48`
 * - ZKA (autobus zastępczy za pociąg): indygo `#6366F1`
 */
export function classifyRailTrain(
  line: string,
  headsign?: string | null,
  stopNames?: string[],
): RailClassification {
  const upper = line.trim().toUpperCase();
  const isZka = upper.startsWith("ZKA");
  const isIc = /^(IC|TLK|EIC|EIP|EC|EN)\b/.test(upper);
  const isSkm = upper.startsWith("SKM") || /^S[1-9]$/.test(upper);
  const isDe =
    isGermanBorderName(headsign) || Boolean(stopNames?.some((s) => isGermanBorderName(s)));

  if (isZka) {
    return {
      category: "zka",
      carrier: isDe ? "ZKA (autobus zastępczy PL ↔ DE)" : "ZKA (autobus zastępczy)",
      colorHex: "#6366F1",
      badgeClass: "bg-[#6366F1] text-white",
      isReplacementBus: true,
      isCrossBorderDe: isDe,
    };
  }
  if (isDe) {
    return {
      category: "crossborder-de",
      carrier: isIc ? "PKP Intercity / DB (PL ↔ DE)" : "Polregio / DB (PL ↔ DE)",
      colorHex: "#E11D48",
      badgeClass: "bg-[#E11D48] text-white",
      isReplacementBus: false,
      isCrossBorderDe: true,
    };
  }
  if (isIc) {
    return {
      category: "ic",
      carrier: "PKP Intercity",
      colorHex: "#2563EB",
      badgeClass: "bg-[#2563EB] text-white",
      isReplacementBus: false,
      isCrossBorderDe: false,
    };
  }
  if (isSkm) {
    return {
      category: "skm",
      carrier: "SKM Szczecin / Polregio",
      colorHex: "#059669",
      badgeClass: "bg-[#059669] text-white",
      isReplacementBus: false,
      isCrossBorderDe: false,
    };
  }
  return {
    category: "regio",
    carrier: "Polregio",
    colorHex: "#EA580C",
    badgeClass: "bg-[#EA580C] text-white",
    isReplacementBus: false,
    isCrossBorderDe: false,
  };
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
    const match = /_RAIL_([^_]+)_([^_]+)$/i.exec(externalId);
    if (match) return `peron ${match[1]} t. ${match[2]}`;
    return null;
  }
  return `stan. ${externalId}`;
}
