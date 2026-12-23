import GtfsRealtimeBindings from "gtfs-realtime-bindings";

import { zditm } from "./config";

export type AlertSeverity = "high" | "medium" | "info";

export type TransitAlert = {
  id: string;
  header: string;
  description: string;
  url: string | null;
  effectLabel: string;
  severity: AlertSeverity;
  routeExternalIds: string[];
  stopExternalIds: string[];
  tripExternalIds: string[];
  activeFrom: string | null;
  activeUntil: string | null;
};

export type AlertsSnapshot = {
  source: string;
  fetchedAt: string;
  alerts: TransitAlert[];
};

const CACHE_TTL_MS = 60_000;
const STALE_TTL_MS = 30 * 60_000;
const FAIL_BACKOFF_MS = 45_000;
const FETCH_TIMEOUT_MS = 2_800;
const Effect = GtfsRealtimeBindings.transit_realtime.Alert.Effect;

type AlertsCacheState = {
  cached: { data: AlertsSnapshot; savedAt: number } | null;
  failedAt: number;
  inFlight: Promise<AlertsSnapshot> | null;
};

const globalForAlerts = globalThis as unknown as { __pasazerAlertsCache?: AlertsCacheState };
const state: AlertsCacheState = (globalForAlerts.__pasazerAlertsCache ??= {
  cached: null,
  failedAt: 0,
  inFlight: null,
});

const NAMED_ENTITIES: Record<string, string> = {
  quot: '"',
  apos: "'",
  amp: "&",
  lt: "<",
  gt: ">",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  bdquo: "„",
  rdquo: "”",
  ldquo: "“",
  laquo: "«",
  raquo: "»",
};

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number(dec);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _match;
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _match;
    })
    .replace(/&([a-zA-Z]+);/g, (match, name: string) => {
      const key = name.toLowerCase();
      return Object.hasOwn(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key] : match;
    })
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeHttpUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function pickTranslation(
  translated: { translation?: { text?: string | null; language?: string | null }[] | null } | null | undefined,
): string {
  const entries = translated?.translation ?? [];
  if (!entries.length) return "";
  const polish = entries.find((item) => item.language?.toLowerCase().startsWith("pl") && item.text?.trim());
  if (polish?.text) return decodeHtmlEntities(polish.text);
  const first = entries.find((item) => item.text?.trim());
  return first?.text ? decodeHtmlEntities(first.text) : "";
}

function toEpochSeconds(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (value && typeof value === "object" && "toNumber" in value && typeof (value as { toNumber: () => number }).toNumber === "function") {
    const num = (value as { toNumber: () => number }).toNumber();
    return Number.isFinite(num) && num > 0 ? num : null;
  }
  return null;
}

function mapEffect(effect: number | null | undefined): { label: string; severity: AlertSeverity } {
  switch (effect) {
    case Effect.NO_SERVICE:
      return { label: "Wstrzymany ruch", severity: "high" };
    case Effect.DETOUR:
      return { label: "Objazd", severity: "high" };
    case Effect.SIGNIFICANT_DELAYS:
      return { label: "Znaczne opóźnienia", severity: "medium" };
    case Effect.REDUCED_SERVICE:
      return { label: "Ograniczone kursowanie", severity: "medium" };
    case Effect.MODIFIED_SERVICE:
      return { label: "Zmiany w kursowaniu", severity: "medium" };
    case Effect.STOP_MOVED:
      return { label: "Przeniesiony przystanek", severity: "medium" };
    default:
      return { label: "Komunikat ZDiTM", severity: "info" };
  }
}

async function fetchAlerts(): Promise<AlertsSnapshot> {
  const response = await fetch(zditm.feeds.alerts, {
    cache: "no-store",
    headers: { "User-Agent": "Pasazer/0.1 (Szczecin transit assistant)" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Nie udało się pobrać komunikatów GTFS-Realtime ZDiTM (HTTP ${response.status}).`);
  }

  const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(await response.arrayBuffer()));
  const nowSeconds = Math.floor(Date.now() / 1000);
  const alerts: TransitAlert[] = [];

  for (const entity of feed.entity) {
    const alert = entity.alert;
    if (!alert) continue;

    const periods = alert.activePeriod ?? [];
    // Jeśli podano okresy aktywności, pomijamy alerty już wygasłe lub bardzo odległe (> 48 h w przód).
    let activeFrom: number | null = null;
    let activeUntil: number | null = null;
    if (periods.length > 0) {
      const relevant = periods.filter((period) => {
        const start = toEpochSeconds(period.start);
        const end = toEpochSeconds(period.end);
        if (end !== null && end < nowSeconds) return false;
        if (start !== null && start > nowSeconds + 48 * 3600) return false;
        return true;
      });
      if (relevant.length === 0) continue;
      activeFrom = toEpochSeconds(relevant[0]?.start);
      activeUntil = toEpochSeconds(relevant[0]?.end);
    }

    const header = pickTranslation(alert.headerText);
    const description = pickTranslation(alert.descriptionText);
    const url = sanitizeHttpUrl(pickTranslation(alert.url));
    if (!header && !description) continue;

    const routeIds = new Set<string>();
    const stopIds = new Set<string>();
    const tripIds = new Set<string>();

    for (const informed of alert.informedEntity ?? []) {
      if (informed.routeId) routeIds.add(informed.routeId);
      if (informed.stopId) stopIds.add(informed.stopId);
      if (informed.trip?.tripId) tripIds.add(informed.trip.tripId);
      if (informed.trip?.routeId) routeIds.add(informed.trip.routeId);
    }

    const mapped = mapEffect(alert.effect);

    alerts.push({
      id: entity.id || `${header.slice(0, 24)}-${alerts.length}`,
      header: header || mapped.label,
      description,
      url,
      effectLabel: mapped.label,
      severity: mapped.severity,
      routeExternalIds: [...routeIds],
      stopExternalIds: [...stopIds],
      tripExternalIds: [...tripIds],
      activeFrom: activeFrom ? new Date(activeFrom * 1000).toISOString() : null,
      activeUntil: activeUntil ? new Date(activeUntil * 1000).toISOString() : null,
    });
  }

  return {
    source: zditm.agency,
    fetchedAt: new Date().toISOString(),
    alerts,
  };
}

/**
 * Pobiera bieżące alerty i utrudnienia w ruchu z GTFS-Realtime ZDiTM
 * (cache 60 s + deduplikacja równoległych żądań).
 */
export async function getServiceAlerts(): Promise<AlertsSnapshot> {
  const now = Date.now();
  if (state.cached && now - state.cached.savedAt < CACHE_TTL_MS) {
    return state.cached.data;
  }

  // Jeśli ZDiTM przed chwilą zwrócił błąd/timeout, nie blokuj kolejnych kliknięć przez 45 s
  if (state.failedAt && now - state.failedAt < FAIL_BACKOFF_MS) {
    if (state.cached) return state.cached.data;
    return { source: zditm.agency, fetchedAt: new Date(state.failedAt).toISOString(), alerts: [] };
  }

  if (!state.inFlight) {
    state.inFlight = fetchAlerts()
      .then((data) => {
        state.cached = { data, savedAt: Date.now() };
        state.failedAt = 0;
        return data;
      })
      .catch((err: unknown) => {
        state.failedAt = Date.now();
        if (state.cached && Date.now() - state.cached.savedAt < STALE_TTL_MS) {
          return state.cached.data;
        }
        throw err;
      })
      .finally(() => {
        state.inFlight = null;
      });
  }

  return state.inFlight;
}

/** Zwraca ostatnie zapisane komunikaty ZDiTM bez blokowania. */
export function peekServiceAlertsCache(): AlertsSnapshot | null {
  if (!state.cached) return null;
  return Date.now() - state.cached.savedAt < STALE_TTL_MS ? state.cached.data : null;
}

/**
 * Zwraca listę alertów ZDiTM, które dotyczą wskazanych linii, tras lub przystanków.
 */
export function matchServiceAlerts(
  alerts: TransitAlert[],
  filter: {
    routeExternalIds?: Iterable<string>;
    lineNumbers?: Iterable<string>;
    stopExternalIds?: Iterable<string>;
    tripExternalIds?: Iterable<string>;
  },
): TransitAlert[] {
  const routes = new Set(filter.routeExternalIds ?? []);
  const lines = new Set(Array.from(filter.lineNumbers ?? [], (line) => line.toLowerCase()));
  const stops = new Set(filter.stopExternalIds ?? []);
  const trips = new Set(filter.tripExternalIds ?? []);

  return alerts.filter((alert) => {
    if (alert.routeExternalIds.some((id) => routes.has(id) || lines.has(id.toLowerCase()))) return true;
    if (alert.stopExternalIds.some((id) => stops.has(id))) return true;
    if (alert.tripExternalIds.some((id) => trips.has(id))) return true;
    return false;
  });
}
