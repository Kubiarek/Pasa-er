import type { DetailJourney } from "@/components/journey-details-modal";

export type TrackerEndpointPoint = {
  label: string;
  stopName?: string;
  stopId?: string;
  latitude?: number;
  longitude?: number;
  isRail?: boolean;
};

export type ActiveTrackedTrip = {
  id: string;
  startedAt: number;
  originLabel: string;
  destinationLabel: string;
  originPoint?: TrackerEndpointPoint;
  destinationPoint?: TrackerEndpointPoint;
  mode: "optimal" | "rush" | "relaxed";
  plannedTripId?: string;
  journey: DetailJourney;
};

export type PlannedTrip = {
  id: string;
  createdAt: number;
  originLabel: string;
  destinationLabel: string;
  originPoint?: TrackerEndpointPoint;
  destinationPoint?: TrackerEndpointPoint;
  mode: "optimal" | "rush" | "relaxed";
  departureEpochMs: number;
  arrivalEpochMs: number;
  journey: DetailJourney;
};

export type NotificationPreferences = {
  browserNotifications: boolean;
  reminderLeadMinutes: 15 | 30 | 60 | 90;
  warnOnCancelled: boolean;
  warnOnDisruptions: boolean;
  warnOnTransferRisk: boolean;
  liveProgressUpdates: boolean;
  useGpsTracking: boolean;
};

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  browserNotifications: true,
  reminderLeadMinutes: 60,
  warnOnCancelled: true,
  warnOnDisruptions: true,
  warnOnTransferRisk: true,
  liveProgressUpdates: true,
  useGpsTracking: true,
};

const ACTIVE_TRIP_KEY = "pasazer-active-tracked-trip";
const ACTIVE_TRIP_EVENT = "pasazer:active-trip-changed";

const PLANNED_TRIPS_KEY = "pasazer-planned-trips";
const PLANNED_TRIPS_EVENT = "pasazer:planned-trips-changed";

const NOTIF_PREFS_KEY = "pasazer-notification-prefs";
const NOTIF_PREFS_EVENT = "pasazer:notification-prefs-changed";

const MAX_PLANNED_TRIPS = 15;

/** Przelicza datę rozkładu YYYY-MM-DD + sekundy GTFS (także >= 86400) na dokładny timestamp Unix w strefie Europe/Warsaw. */
export function computeJourneyEpochMs(dateKey: string | undefined, secondsFromMidnight: number): number {
  const safeDate =
    dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)
      ? dateKey
      : new Intl.DateTimeFormat("en-CA", {
          timeZone: "Europe/Warsaw",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date());

  const [y, m, d] = safeDate.split("-").map(Number);
  // Wyznacz dokładny offset Europe/Warsaw dla tej konkretnej daty (CET +1 / CEST +2)
  const utcMidday = Date.UTC(y, m - 1, d, 12, 0, 0);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Warsaw",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(utcMidday));
  const wHour = Number(parts.find((p) => p.type === "hour")?.value ?? "13");
  const offsetHours = wHour - 12;
  const midnightUtcMs = Date.UTC(y, m - 1, d, 0, 0, 0) - offsetHours * 3_600_000;
  return midnightUtcMs + Math.round(secondsFromMidnight) * 1000;
}

/**
 * Zwraca `true`, jeśli połączenie startuje „teraz / w najbliższej chwili” (<= 45 min od teraz
 * lub jest właśnie w trakcie jazdy) -> wtedy pokazujemy przycisk „Jedź”.
 * Dla przyszłych godzin (> 45 min od teraz albo innego dnia) zwraca `false` -> pokazujemy „Zaplanuj”.
 */
export function isJourneyImmediate(journey: DetailJourney, nowMs: number = Date.now()): boolean {
  const depMs = computeJourneyEpochMs(journey.serviceDate, journey.totalDepartureSeconds);
  const arrMs = computeJourneyEpochMs(journey.serviceDate, journey.totalArrivalSeconds);
  // Jeśli odjazd jest za <= 45 min i jeszcze nie minął przyjazd (+15 min bufora) -> „Jedź”
  return depMs - nowMs <= 45 * 60_000 && arrMs + 15 * 60_000 >= nowMs;
}

export function journeyIdentityKey(journey: DetailJourney): string {
  const firstTrip = journey.legs[0]?.tripExternalId ?? "walk";
  const lastTrip = journey.legs[journey.legs.length - 1]?.tripExternalId ?? "walk";
  return `${journey.serviceDate ?? "today"}:${Math.round(journey.totalDepartureSeconds)}:${firstTrip}:${lastTrip}`;
}

export function readActiveTrip(): ActiveTrackedTrip | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = JSON.parse(localStorage.getItem(ACTIVE_TRIP_KEY) ?? "null") as ActiveTrackedTrip | null;
    if (!raw || !raw.journey || !Array.isArray(raw.journey.legs) || raw.journey.legs.length === 0) return null;
    if (Date.now() - raw.startedAt > 6 * 3_600_000) {
      localStorage.removeItem(ACTIVE_TRIP_KEY);
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

export function startActiveTrip(input: Omit<ActiveTrackedTrip, "id" | "startedAt">): ActiveTrackedTrip {
  const trip: ActiveTrackedTrip = {
    ...input,
    id: `track-${Date.now()}`,
    startedAt: Date.now(),
  };
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(ACTIVE_TRIP_KEY, JSON.stringify(trip));
    } catch {
      // Ignoruj tryb prywatny
    }
    window.dispatchEvent(new Event(ACTIVE_TRIP_EVENT));
  }
  return trip;
}

export function stopActiveTrip() {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(ACTIVE_TRIP_KEY);
  } catch {
    // Ignoruj
  }
  window.dispatchEvent(new Event(ACTIVE_TRIP_EVENT));
}

export function subscribeActiveTrip(listener: () => void): () => void {
  window.addEventListener(ACTIVE_TRIP_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(ACTIVE_TRIP_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

export function readPlannedTrips(): PlannedTrip[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(localStorage.getItem(PLANNED_TRIPS_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    const cutoff = Date.now() - 2 * 3_600_000; // Usuń stare podróże > 2 godz. po przyjeździe
    const valid = raw
      .filter(
        (item): item is PlannedTrip =>
          Boolean(
            item &&
              typeof item.id === "string" &&
              typeof item.departureEpochMs === "number" &&
              typeof item.arrivalEpochMs === "number" &&
              item.arrivalEpochMs > cutoff &&
              item.journey &&
              Array.isArray(item.journey.legs) &&
              item.journey.legs.length > 0,
          ),
      )
      .sort((a, b) => a.departureEpochMs - b.departureEpochMs)
      .slice(0, MAX_PLANNED_TRIPS);
    return valid;
  } catch {
    return [];
  }
}

export function isJourneyPlanned(journey: DetailJourney): boolean {
  const key = journeyIdentityKey(journey);
  return readPlannedTrips().some((p) => journeyIdentityKey(p.journey) === key);
}

export function savePlannedTrip(
  input: Omit<PlannedTrip, "id" | "createdAt" | "departureEpochMs" | "arrivalEpochMs">,
): PlannedTrip[] {
  const departureEpochMs = computeJourneyEpochMs(input.journey.serviceDate, input.journey.totalDepartureSeconds);
  const arrivalEpochMs = computeJourneyEpochMs(input.journey.serviceDate, input.journey.totalArrivalSeconds);
  const key = journeyIdentityKey(input.journey);
  const current = readPlannedTrips().filter((p) => journeyIdentityKey(p.journey) !== key);
  const item: PlannedTrip = {
    ...input,
    id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
    departureEpochMs,
    arrivalEpochMs,
  };
  const next = [...current, item]
    .sort((a, b) => a.departureEpochMs - b.departureEpochMs)
    .slice(0, MAX_PLANNED_TRIPS);
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(PLANNED_TRIPS_KEY, JSON.stringify(next));
    } catch {
      // Ignoruj tryb prywatny
    }
    window.dispatchEvent(new Event(PLANNED_TRIPS_EVENT));
  }
  return next;
}

export function removePlannedTrip(idOrJourneyKey: string): PlannedTrip[] {
  const next = readPlannedTrips().filter(
    (p) => p.id !== idOrJourneyKey && journeyIdentityKey(p.journey) !== idOrJourneyKey,
  );
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(PLANNED_TRIPS_KEY, JSON.stringify(next));
    } catch {
      // Ignoruj
    }
    window.dispatchEvent(new Event(PLANNED_TRIPS_EVENT));
  }
  return next;
}

export function subscribePlannedTrips(listener: () => void): () => void {
  window.addEventListener(PLANNED_TRIPS_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(PLANNED_TRIPS_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

export function readNotificationPrefs(): NotificationPreferences {
  if (typeof window === "undefined") return DEFAULT_NOTIFICATION_PREFS;
  try {
    const raw = JSON.parse(localStorage.getItem(NOTIF_PREFS_KEY) ?? "null") as Partial<NotificationPreferences> | null;
    if (!raw || typeof raw !== "object") return DEFAULT_NOTIFICATION_PREFS;
    const lead = raw.reminderLeadMinutes;
    const safeLead: 15 | 30 | 60 | 90 = lead === 15 || lead === 30 || lead === 60 || lead === 90 ? lead : 60;
    return {
      browserNotifications: raw.browserNotifications !== false,
      reminderLeadMinutes: safeLead,
      warnOnCancelled: raw.warnOnCancelled !== false,
      warnOnDisruptions: raw.warnOnDisruptions !== false,
      warnOnTransferRisk: raw.warnOnTransferRisk !== false,
      liveProgressUpdates: raw.liveProgressUpdates !== false,
      useGpsTracking: raw.useGpsTracking !== false,
    };
  } catch {
    return DEFAULT_NOTIFICATION_PREFS;
  }
}

export function saveNotificationPrefs(next: NotificationPreferences): NotificationPreferences {
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(NOTIF_PREFS_KEY, JSON.stringify(next));
    } catch {
      // Ignoruj
    }
    window.dispatchEvent(new Event(NOTIF_PREFS_EVENT));
  }
  return next;
}

export function subscribeNotificationPrefs(listener: () => void): () => void {
  window.addEventListener(NOTIF_PREFS_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(NOTIF_PREFS_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}
