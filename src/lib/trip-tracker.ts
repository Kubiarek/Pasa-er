import type { DetailJourney } from "@/components/journey-details-modal";
import { closeLiveTripNotification } from "@/lib/live-activity-bridge";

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
  departureEpochMs: number;
  arrivalEpochMs: number;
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

export const ACTIVE_TRIP_LEAD_MINUTES = 45;
export const MAX_PLANNED_TRIPS = 15;

const ACTIVE_TRIP_KEY = "pasazer-active-tracked-trip";
const ACTIVE_TRIP_EVENT = "pasazer:active-trip-changed";

const PLANNED_TRIPS_KEY = "pasazer-planned-trips";
const PLANNED_TRIPS_EVENT = "pasazer:planned-trips-changed";

const NOTIF_PREFS_KEY = "pasazer-notification-prefs";
const NOTIF_PREFS_EVENT = "pasazer:notification-prefs-changed";

function normStr(v: string): string {
  return v.trim().toLocaleLowerCase("pl-PL");
}

/**
 * Przelicza datę rozkładu YYYY-MM-DD + sekundy GTFS (w tym >= 86400 po północy!)
 * na dokładny timestamp Unix (ms) w strefie Europe/Warsaw (z pełną obsługą CET +1 / CEST +2).
 */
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
 * Sprawdza ściśle kalendarzowo (w UTC epoch ms), czy daną trasę można uruchomić w trybie „Jedź” TERAZ.
 * - Zezwala dla kursów startujących za <= 45 min ORAZ dla kursów właśnie będących w trasie (np. wsiadasz na przystanku pośrednim!).
 * - Blokuje kursy przyszłe (> 45 min / jutro / pojutrze -> wtedy „Zaplanuj”) oraz kursy zakończone (z przeszłości -> brak „Jedź”).
 */
export function canStartActiveTripNow(
  journey: DetailJourney,
  nowMs: number = Date.now(),
):
  | { allowed: true; inProgress: boolean }
  | { allowed: false; reason: "too-early" | "expired"; minutesUntil: number } {
  const depMs = computeJourneyEpochMs(journey.serviceDate, journey.totalDepartureSeconds);
  const arrMs = computeJourneyEpochMs(journey.serviceDate, journey.totalArrivalSeconds);
  const minutesUntil = Math.round((depMs - nowMs) / 60_000);

  if (arrMs <= nowMs) {
    return { allowed: false, reason: "expired", minutesUntil };
  }
  if (depMs - nowMs > ACTIVE_TRIP_LEAD_MINUTES * 60_000) {
    return { allowed: false, reason: "too-early", minutesUntil };
  }
  return { allowed: true, inProgress: depMs <= nowMs };
}

export function isJourneyImmediate(journey: DetailJourney, nowMs: number = Date.now()): boolean {
  return canStartActiveTripNow(journey, nowMs).allowed;
}

export function journeyIdentityKey(journey: DetailJourney): string {
  const firstTrip = journey.legs[0]?.tripExternalId ?? "walk";
  const lastTrip = journey.legs[journey.legs.length - 1]?.tripExternalId ?? "walk";
  return `${journey.serviceDate ?? "today"}:${Math.round(journey.totalDepartureSeconds)}:${firstTrip}:${lastTrip}`;
}

export type TripLiveProgress = {
  progressPct: number;
  currentLegIdx: number;
  minsLeft: number;
  minsToBoard: number;
  isBeforeBoarding: boolean;
  isFinished: boolean;
  departureEpochMs: number;
  arrivalEpochMs: number;
};

/**
 * Czysta funkcja licząca postęp i czasy przejazdu WYŁĄCZNIE w Unix epoch ms —
 * w 100% odporna na przejścia przez północ (23:50 -> 00:25), zmianę miesiąca i strefy czasu.
 */
export function computeTripLiveProgress(
  trip: Pick<ActiveTrackedTrip, "journey" | "departureEpochMs" | "arrivalEpochMs">,
  nowMs: number,
  liveDelayByTripId: Record<string, number | null> = {},
): TripLiveProgress {
  const { journey } = trip;
  const baseDate = journey.serviceDate;
  const depMs =
    Number.isFinite(trip.departureEpochMs) && trip.departureEpochMs > 0
      ? trip.departureEpochMs
      : computeJourneyEpochMs(baseDate, journey.totalDepartureSeconds);
  const arrMs =
    Number.isFinite(trip.arrivalEpochMs) && trip.arrivalEpochMs > 0
      ? trip.arrivalEpochMs
      : computeJourneyEpochMs(baseDate, journey.totalArrivalSeconds);

  const totalSpanMs = Math.max(60_000, arrMs - depMs);
  const progressPct = Math.max(0, Math.min(100, ((nowMs - depMs) / totalSpanMs) * 100));

  const legs = journey.legs;
  let currentLegIdx = legs.length - 1;
  for (let i = 0; i < legs.length; i += 1) {
    const leg = legs[i];
    const delaySec = liveDelayByTripId[leg.tripExternalId] ?? 0;
    const legArrMs = computeJourneyEpochMs(baseDate, leg.scheduledArrivalSeconds + delaySec);
    if (nowMs <= legArrMs) {
      currentLegIdx = i;
      break;
    }
  }
  if (currentLegIdx < 0) currentLegIdx = 0;

  const currentLeg = legs[currentLegIdx] ?? legs[0];
  const currentDelaySec = currentLeg ? (liveDelayByTripId[currentLeg.tripExternalId] ?? null) : null;
  const effBoardMs = currentLeg
    ? computeJourneyEpochMs(baseDate, currentLeg.scheduledDepartureSeconds + (currentDelaySec ?? 0))
    : depMs;

  const isBeforeBoarding = nowMs < effBoardMs;
  const isFinished = nowMs > arrMs + 60_000;
  const minsLeft = Math.max(0, Math.round((arrMs - nowMs) / 60_000));
  const minsToBoard = Math.max(0, Math.round((effBoardMs - nowMs) / 60_000));

  return {
    progressPct,
    currentLegIdx,
    minsLeft,
    minsToBoard,
    isBeforeBoarding,
    isFinished,
    departureEpochMs: depMs,
    arrivalEpochMs: arrMs,
  };
}

/**
 * Czyści efemeryczne pola z wyników wyszukiwania (np. `+3 min po czasie` względem
 * szukanej godziny przyjazdu lub `earlierByMinutes`), żeby po zapisaniu podróży
 * w `/zaplanowane` albo podczas śledzenia na żywo NIE myliły się z opóźnieniem GPS pojazdu!
 */
export function sanitizeSavedJourney(journey: DetailJourney): DetailJourney {
  return {
    ...journey,
    arriveBeforeMinutes: undefined,
    arriveLateByMinutes: undefined,
    lowArriveMargin: undefined,
    earlierByMinutes: undefined,
  };
}

export function readActiveTrip(): ActiveTrackedTrip | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = JSON.parse(localStorage.getItem(ACTIVE_TRIP_KEY) ?? "null") as Partial<ActiveTrackedTrip> | null;
    if (!raw || !raw.journey || !Array.isArray(raw.journey.legs) || raw.journey.legs.length === 0) return null;

    const depMs =
      typeof raw.departureEpochMs === "number" && Number.isFinite(raw.departureEpochMs)
        ? raw.departureEpochMs
        : computeJourneyEpochMs(raw.journey.serviceDate, raw.journey.totalDepartureSeconds);
    const arrMs =
      typeof raw.arrivalEpochMs === "number" && Number.isFinite(raw.arrivalEpochMs)
        ? raw.arrivalEpochMs
        : computeJourneyEpochMs(raw.journey.serviceDate, raw.journey.totalArrivalSeconds);

    const now = Date.now();
    // Automatycznie oczyść nieaktualną albo błędnie zapisaną przyszłą podróż (> 2 godz. po przyjeździe lub > 60 min przed startem)
    if (now > arrMs + 2 * 3_600_000 || depMs - now > 60 * 60_000) {
      localStorage.removeItem(ACTIVE_TRIP_KEY);
      void closeLiveTripNotification(raw.id);
      return null;
    }

    return {
      id: typeof raw.id === "string" ? raw.id : `track-${Date.now()}`,
      startedAt: typeof raw.startedAt === "number" ? raw.startedAt : now,
      originLabel: typeof raw.originLabel === "string" ? raw.originLabel : raw.journey.legs[0].board.name,
      destinationLabel:
        typeof raw.destinationLabel === "string"
          ? raw.destinationLabel
          : raw.journey.legs[raw.journey.legs.length - 1].alight.name,
      originPoint: raw.originPoint,
      destinationPoint: raw.destinationPoint,
      mode: raw.mode === "rush" || raw.mode === "relaxed" ? raw.mode : "optimal",
      plannedTripId: raw.plannedTripId,
      departureEpochMs: depMs,
      arrivalEpochMs: arrMs,
      journey: sanitizeSavedJourney(raw.journey),
    };
  } catch {
    return null;
  }
}

export function startActiveTrip(
  input: Omit<ActiveTrackedTrip, "id" | "startedAt" | "departureEpochMs" | "arrivalEpochMs">,
  nowMs: number = Date.now(),
): { ok: true; trip: ActiveTrackedTrip } | { ok: false; reason: "too-early" | "expired"; message: string } {
  const cleanJourney = sanitizeSavedJourney(input.journey);
  const check = canStartActiveTripNow(cleanJourney, nowMs);
  if (!check.allowed) {
    return {
      ok: false,
      reason: check.reason,
      message:
        check.reason === "too-early"
          ? `Tryb „Jedź” odblokuje się ${ACTIVE_TRIP_LEAD_MINUTES} min przed odjazdem.`
          : "Ten przejazd już się zakończył.",
    };
  }

  const prev = readActiveTrip();
  if (prev) {
    void closeLiveTripNotification(prev.id);
  }

  const departureEpochMs = computeJourneyEpochMs(cleanJourney.serviceDate, cleanJourney.totalDepartureSeconds);
  const arrivalEpochMs = computeJourneyEpochMs(cleanJourney.serviceDate, cleanJourney.totalArrivalSeconds);

  const trip: ActiveTrackedTrip = {
    ...input,
    journey: cleanJourney,
    id: `track-${nowMs}`,
    startedAt: nowMs,
    departureEpochMs,
    arrivalEpochMs,
  };

  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(ACTIVE_TRIP_KEY, JSON.stringify(trip));
    } catch {
      // Ignoruj tryb prywatny
    }
    window.dispatchEvent(new Event(ACTIVE_TRIP_EVENT));
  }
  return { ok: true, trip };
}

export function stopActiveTrip() {
  if (typeof window === "undefined") return;
  const prev = readActiveTrip();
  try {
    localStorage.removeItem(ACTIVE_TRIP_KEY);
  } catch {
    // Ignoruj
  }
  void closeLiveTripNotification(prev?.id);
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

export function readPlannedTrips(nowMs: number = Date.now()): PlannedTrip[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(localStorage.getItem(PLANNED_TRIPS_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    const cutoff = nowMs - 2 * 3_600_000;
    return raw
      .filter(
        (item): item is PlannedTrip =>
          Boolean(
            item &&
              typeof item.id === "string" &&
              typeof item.departureEpochMs === "number" &&
              typeof item.arrivalEpochMs === "number" &&
              Number.isFinite(item.departureEpochMs) &&
              Number.isFinite(item.arrivalEpochMs) &&
              item.arrivalEpochMs > cutoff &&
              item.journey &&
              Array.isArray(item.journey.legs) &&
              item.journey.legs.length > 0,
          ),
      )
      .map((item) => ({
        ...item,
        journey: sanitizeSavedJourney(item.journey),
      }))
      .sort((a, b) => a.departureEpochMs - b.departureEpochMs)
      .slice(0, MAX_PLANNED_TRIPS);
  } catch {
    return [];
  }
}

export function isJourneyPlanned(journey: DetailJourney): boolean {
  const key = journeyIdentityKey(journey);
  const depMs = computeJourneyEpochMs(journey.serviceDate, journey.totalDepartureSeconds);
  return readPlannedTrips().some(
    (p) => journeyIdentityKey(p.journey) === key || Math.abs(p.departureEpochMs - depMs) < 60_000 && p.journey.legs[0]?.line === journey.legs[0]?.line,
  );
}

export function savePlannedTrip(
  input: Omit<PlannedTrip, "id" | "createdAt" | "departureEpochMs" | "arrivalEpochMs">,
  nowMs: number = Date.now(),
): { ok: boolean; reason?: "duplicate" | "expired" | "limit"; trips: PlannedTrip[] } {
  const cleanJourney = sanitizeSavedJourney(input.journey);
  const departureEpochMs = computeJourneyEpochMs(cleanJourney.serviceDate, cleanJourney.totalDepartureSeconds);
  const arrivalEpochMs = computeJourneyEpochMs(cleanJourney.serviceDate, cleanJourney.totalArrivalSeconds);
  const current = readPlannedTrips(nowMs);

  if (arrivalEpochMs <= nowMs) {
    return { ok: false, reason: "expired", trips: current };
  }

  const key = journeyIdentityKey(cleanJourney);
  const origNorm = normStr(input.originLabel);
  const destNorm = normStr(input.destinationLabel);

  // Deduplikacja twarda: identyczny kurs LUB identyczna relacja w tym samym oknie 2 min -> nigdy 20 dubli!
  const isDuplicate = current.some(
    (p) =>
      journeyIdentityKey(p.journey) === key ||
      (normStr(p.originLabel) === origNorm &&
        normStr(p.destinationLabel) === destNorm &&
        Math.abs(p.departureEpochMs - departureEpochMs) < 120_000),
  );
  if (isDuplicate) {
    return { ok: false, reason: "duplicate", trips: current };
  }

  if (current.length >= MAX_PLANNED_TRIPS) {
    return { ok: false, reason: "limit", trips: current };
  }

  const item: PlannedTrip = {
    ...input,
    journey: cleanJourney,
    id: `plan-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: nowMs,
    departureEpochMs,
    arrivalEpochMs,
  };
  const next = [...current, item].sort((a, b) => a.departureEpochMs - b.departureEpochMs);
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(PLANNED_TRIPS_KEY, JSON.stringify(next));
    } catch {
      // Ignoruj tryb prywatny
    }
    window.dispatchEvent(new Event(PLANNED_TRIPS_EVENT));
  }
  return { ok: true, trips: next };
}

/**
 * Usuwa zaplanowaną podróż i synchronizuje stan z aktywną podróżą:
 * jeśli usunięta podróż była jednocześnie aktywna w trybie „Jedź”, natychmiast ją zatrzymuje!
 */
export function removePlannedTrip(idOrJourneyKey: string): PlannedTrip[] {
  const current = readPlannedTrips();
  const removed = current.filter(
    (p) => p.id === idOrJourneyKey || journeyIdentityKey(p.journey) === idOrJourneyKey,
  );
  const next = current.filter(
    (p) => p.id !== idOrJourneyKey && journeyIdentityKey(p.journey) !== idOrJourneyKey,
  );

  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(PLANNED_TRIPS_KEY, JSON.stringify(next));
    } catch {
      // Ignoruj
    }
    window.dispatchEvent(new Event(PLANNED_TRIPS_EVENT));

    // Pełna synchronizacja: jeśli usunięta zaplanowana podróż była aktywna, wyłącz również aktywny pasek „Jedź”
    const active = readActiveTrip();
    if (active) {
      const activeKey = journeyIdentityKey(active.journey);
      const matchesRemoved = removed.some(
        (r) => r.id === active.plannedTripId || journeyIdentityKey(r.journey) === activeKey,
      );
      if (matchesRemoved || active.plannedTripId === idOrJourneyKey || activeKey === idOrJourneyKey) {
        stopActiveTrip();
      }
    }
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
