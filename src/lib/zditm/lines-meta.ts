import { zditm } from "./config";

export type LineMeta = {
  number: string;
  onDemand: boolean;
  subtype: string | null;
  type: string | null;
};

export const ZDITM_ON_DEMAND_PHONE = "669 680 146";
export const ZDITM_ON_DEMAND_LEAD_MINUTES = 30;

const LINES_API_URL = "https://www.zditm.szczecin.pl/api/v2/lines";
const CACHE_TTL_MS = 6 * 3_600_000; // 6 godzin
const FAIL_BACKOFF_MS = 60_000;

type LinesMetaCacheState = {
  cached: { map: Map<string, LineMeta>; savedAt: number } | null;
  failedAt: number;
  inFlight: Promise<Map<string, LineMeta>> | null;
};

const globalForLinesMeta = globalThis as unknown as { __pasazerLinesMetaCache?: LinesMetaCacheState };
const state: LinesMetaCacheState = (globalForLinesMeta.__pasazerLinesMetaCache ??= {
  cached: null,
  failedAt: 0,
  inFlight: null,
});

type RawLineItem = {
  number?: unknown;
  on_demand?: unknown;
  subtype?: unknown;
  type?: unknown;
};

async function fetchLinesMeta(): Promise<Map<string, LineMeta>> {
  const response = await fetch(LINES_API_URL, {
    headers: {
      Accept: "application/json",
      "User-Agent": "Pasazer/0.1 (Szczecin transit assistant)",
    },
    signal: AbortSignal.timeout(3_000),
  });
  if (!response.ok) throw new Error(`ZDiTM lines API zwróciło HTTP ${response.status}.`);

  const payload = (await response.json()) as { data?: RawLineItem[] };
  const map = new Map<string, LineMeta>();
  for (const item of payload.data ?? []) {
    if (typeof item.number !== "string" || !item.number.trim()) continue;
    const number = item.number.trim();
    map.set(number.toUpperCase(), {
      number,
      onDemand: item.on_demand === true,
      subtype: typeof item.subtype === "string" ? item.subtype : null,
      type: typeof item.type === "string" ? item.type : null,
    });
  }
  return map;
}

/**
 * Pobiera metadane linii z oficjalnego API v2 ZDiTM (m.in. flaga `on_demand`
 * dla linii na telefon, np. 904, 908 oraz podtyp: FAST, REPLACEMENT itp.).
 */
export async function getLinesMeta(): Promise<Map<string, LineMeta>> {
  const now = Date.now();
  if (state.cached && now - state.cached.savedAt < CACHE_TTL_MS) {
    return state.cached.map;
  }

  if (state.failedAt && now - state.failedAt < FAIL_BACKOFF_MS) {
    return state.cached?.map ?? new Map<string, LineMeta>();
  }

  if (!state.inFlight) {
    state.inFlight = fetchLinesMeta()
      .then((map) => {
        state.cached = { map, savedAt: Date.now() };
        state.failedAt = 0;
        return map;
      })
      .catch(() => {
        state.failedAt = Date.now();
        return state.cached?.map ?? new Map<string, LineMeta>();
      })
      .finally(() => {
        state.inFlight = null;
      });
  }
  return state.inFlight;
}

/** Zwraca zapamiętane metadane linii ZDiTM bez blokowania. */
export function peekLinesMetaCache(): Map<string, LineMeta> | null {
  return state.cached?.map ?? null;
}

/**
 * Sprawdza, czy dana linia działa w formule „transport na żądanie” (na telefon).
 * Korzysta z oficjalnej flagi `on_demand` z API v2 ZDiTM z bezpiecznym fallbackiem
 * dla numeracji 9xx, jeśli API v2 jest chwilowo nieosiągalne.
 */
export function isOnDemandLine(lineNumber: string, metaMap?: Map<string, LineMeta>): boolean {
  const meta = metaMap?.get(lineNumber.trim().toUpperCase());
  if (meta) return meta.onDemand;
  // Fallback gdy API v2 /lines jest chwilowo niedostępne: linie 900–999 w ZDiTM to linie na żądanie.
  return /^9\d{2}$/.test(lineNumber.trim());
}

export function getOnDemandInfo(
  lineNumber: string,
  departureSeconds: number,
  isToday: boolean,
  nowSeconds: number,
  metaMap?: Map<string, LineMeta>,
): {
  onDemand: boolean;
  phone: string;
  leadMinutes: number;
  orderBySeconds: number;
  tooLateToOrder: boolean;
} | null {
  if (!isOnDemandLine(lineNumber, metaMap)) return null;
  const leadSeconds = ZDITM_ON_DEMAND_LEAD_MINUTES * 60;
  const orderBySeconds = departureSeconds - leadSeconds;
  const tooLateToOrder = isToday && departureSeconds - nowSeconds < leadSeconds;
  return {
    onDemand: true,
    phone: ZDITM_ON_DEMAND_PHONE,
    leadMinutes: ZDITM_ON_DEMAND_LEAD_MINUTES,
    orderBySeconds,
    tooLateToOrder,
  };
}

export const zditmLinesSource = zditm.agency;
