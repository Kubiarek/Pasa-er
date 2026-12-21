import { zditm } from "./config";

export type TicketMachineInfo = {
  cards: boolean;
  coins: boolean;
};

export type LiveVehicle = {
  id: number;
  fleetNumber: string | null;
  line: string;
  mode: string | null;
  model: string | null;
  lowFloor: boolean | null;
  ticketMachine: TicketMachineInfo | null;
  occupancyStatus: string | null;
  operator: string | null;
  headsign: string | null;
  nextStop: string | null;
  previousStop: string | null;
  tripId: string | null;
  position: { latitude: number; longitude: number; bearing: number | null; velocity: number | null };
  delayMinutes: number | null;
  delaySeconds: number | null;
  stuck: boolean;
  updatedAt: string | null;
};

export type LiveVehicleSummary = {
  id: number;
  fleetNumber: string | null;
  model: string | null;
  lowFloor: boolean | null;
  occupancyStatus: string | null;
  ticketMachine: TicketMachineInfo | null;
  stuck: boolean;
  delaySeconds: number | null;
};

export type LiveVehiclesSnapshot = {
  source: string;
  fetchedAt: string;
  vehicles: LiveVehicle[];
};

const FETCH_TIMEOUT_MS = 2_800;
const CACHE_TTL_MS = 6_000;
const STALE_TTL_MS = 3 * 60_000;
const FAIL_BACKOFF_MS = 20_000;

type RecordValue = Record<string, unknown>;

type VehiclesCacheState = {
  cached: { data: LiveVehiclesSnapshot; savedAt: number } | null;
  failedAt: number;
  inFlight: Promise<LiveVehiclesSnapshot> | null;
};

const globalForVehicles = globalThis as unknown as { __pasazerVehiclesCache?: VehiclesCacheState };
const state: VehiclesCacheState = (globalForVehicles.__pasazerVehiclesCache ??= {
  cached: null,
  failedAt: 0,
  inFlight: null,
});

function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

async function fetchLiveVehicles(): Promise<LiveVehiclesSnapshot> {
  const response = await fetch(zditm.feeds.vehiclesJson, {
    cache: "no-store",
    headers: {
      Accept: "application/json",
      "User-Agent": "Pasazer/0.1 (Szczecin transit assistant)",
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`ZDiTM vehicles API zwróciło HTTP ${response.status}.`);
  }

  const payload: unknown = await response.json();
  const rawVehicles = isRecord(payload) && Array.isArray(payload.data) ? payload.data : [];

  const vehicles = rawVehicles.flatMap((item): LiveVehicle[] => {
    if (!isRecord(item)) return [];

    const line = isRecord(item.line) ? item.line : {};
    const vehicle = isRecord(item.vehicle) ? item.vehicle : {};
    const ticketMachineRaw = isRecord(vehicle.ticket_machine) ? vehicle.ticket_machine : null;
    const trip = isRecord(item.trip) ? item.trip : {};
    const nextStop = isRecord(item.next_stop) ? item.next_stop : {};
    const previousStop = isRecord(item.previous_stop) ? item.previous_stop : {};
    const position = isRecord(item.position) ? item.position : {};
    const delay = isRecord(item.delay) ? item.delay : {};

    const id = asNumber(vehicle.id);
    const lineNumber = asString(line.number);
    const latitude = asNumber(position.latitude);
    const longitude = asNumber(position.longitude);

    if (id === null || lineNumber === null || latitude === null || longitude === null) {
      return [];
    }

    const ticketMachine: TicketMachineInfo | null = ticketMachineRaw
      ? {
          cards: asBoolean(ticketMachineRaw.cards) === true,
          coins: asBoolean(ticketMachineRaw.coins) === true,
        }
      : null;

    return [{
      id,
      fleetNumber: asString(vehicle.number),
      line: lineNumber,
      mode: asString(vehicle.type)?.toUpperCase() ?? null,
      model: asString(vehicle.model),
      lowFloor: asBoolean(vehicle.low_floor),
      ticketMachine,
      occupancyStatus: asString(item.occupancy_status),
      operator: asString(vehicle.operator),
      headsign: asString(trip.headsign),
      nextStop: asString(nextStop.name),
      previousStop: asString(previousStop.name),
      tripId: asString(trip.gtfs_id),
      position: {
        latitude,
        longitude,
        bearing: asNumber(position.bearing),
        velocity: asNumber(position.velocity),
      },
      delayMinutes: asNumber(delay.minutes),
      delaySeconds: asNumber(delay.seconds),
      stuck: asBoolean(item.stuck) ?? false,
      updatedAt: asString(item.updated_at),
    }];
  });

  return {
    source: zditm.agency,
    fetchedAt: new Date().toISOString(),
    vehicles,
  };
}

/**
 * Pobiera znormalizowaną listę pojazdów ZDiTM API v2 z krótkim serwerowym cache (6 s)
 * i deduplikacją równoległych żądań.
 * UWAGA (Vercel Serverless): po upływie CACHE_TTL_MS zawsze `await`ujemy świeże pobranie
 * (nie używamy `void refresh()` w tle, bo Lambda zamraża CPU natychmiast po zwróceniu HTTP!).
 * Stary cache służy wyłącznie jako bezpieczny fallback, jeśli ZDiTM chwilowo nie odpowie.
 */
export async function getLiveVehicles(): Promise<LiveVehiclesSnapshot> {
  const now = Date.now();
  if (state.cached && now - state.cached.savedAt < CACHE_TTL_MS) {
    return state.cached.data;
  }

  if (state.failedAt && now - state.failedAt < FAIL_BACKOFF_MS) {
    if (state.cached && now - state.cached.savedAt < STALE_TTL_MS) return state.cached.data;
    throw new Error("ZDiTM vehicles API chwilowo niedostępne (backoff).");
  }

  if (!state.inFlight) {
    state.inFlight = fetchLiveVehicles()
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

/** Zwraca ostatni zapisany snapshot pojazdów ZDiTM bez blokowania. */
export function peekLiveVehiclesCache(): LiveVehiclesSnapshot | null {
  if (!state.cached) return null;
  return Date.now() - state.cached.savedAt < STALE_TTL_MS ? state.cached.data : null;
}

/**
 * Tworzy mapę `trip.gtfs_id -> podsumowanie pojazdu na żywo` (zatłoczenie,
 * biletomat, niska podłoga) do szybkiego podpinania w planerze i na tablicach odjazdów.
 */
export function indexVehiclesByTripId(snapshot: LiveVehiclesSnapshot | null): Map<string, LiveVehicleSummary> {
  const map = new Map<string, LiveVehicleSummary>();
  if (!snapshot) return map;
  for (const v of snapshot.vehicles) {
    if (!v.tripId) continue;
    map.set(v.tripId, {
      id: v.id,
      fleetNumber: v.fleetNumber,
      model: v.model,
      lowFloor: v.lowFloor,
      occupancyStatus: v.occupancyStatus,
      ticketMachine: v.ticketMachine,
      stuck: v.stuck,
      delaySeconds: v.delaySeconds,
    });
  }
  return map;
}
