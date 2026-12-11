import type { DetailJourney } from "@/components/journey-details-modal";

export type ActiveTrackedTrip = {
  id: string;
  startedAt: number;
  originLabel: string;
  destinationLabel: string;
  destinationPoint?: {
    label: string;
    stopName?: string;
    stopId?: string;
    latitude?: number;
    longitude?: number;
    isRail?: boolean;
  };
  mode: "optimal" | "rush" | "relaxed";
  journey: DetailJourney;
};

const ACTIVE_TRIP_KEY = "pasazer-active-tracked-trip";
const ACTIVE_TRIP_EVENT = "pasazer:active-trip-changed";

export function readActiveTrip(): ActiveTrackedTrip | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = JSON.parse(localStorage.getItem(ACTIVE_TRIP_KEY) ?? "null") as ActiveTrackedTrip | null;
    if (!raw || !raw.journey || !Array.isArray(raw.journey.legs) || raw.journey.legs.length === 0) return null;
    // Automatycznie wygaś po 6 godz. od rozpoczęcia śledzenia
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
