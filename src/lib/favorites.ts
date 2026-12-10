export type FavoriteStopItem = {
  stopId: string;
  name: string;
};

export type RecentPlaceItem = {
  label: string;
  subtitle?: string;
  stopName?: string;
  stopId?: string;
  latitude?: number;
  longitude?: number;
  isRail?: boolean;
  kind: "stop" | "place" | "location";
};

export type PinnedPlaceIcon = "home" | "school" | "work" | "gym" | "pin" | "heart";

export type PinnedPlaceItem = {
  id: string;
  name: string;
  icon: PinnedPlaceIcon;
  place: RecentPlaceItem;
};

export type SavedRouteItem = {
  id: string;
  origin: RecentPlaceItem;
  destination: RecentPlaceItem;
  createdAt: number;
};

const STORAGE_KEY = "pasazer-favorite-stops";
const PINNED_PLACES_KEY = "pasazer-pinned-places";
const SAVED_ROUTES_KEY = "pasazer-saved-routes";
const RECENT_PLACES_KEY = "pasazer-recent-places";
const HISTORY_KEY = "pasazer-journey-history";
const EVENT_NAME = "pasazer:favorites-changed";
const PINNED_EVENT_NAME = "pasazer:pinned-places-changed";
const SAVED_ROUTES_EVENT_NAME = "pasazer:saved-routes-changed";
const MAX_FAVORITES = 8;
const MAX_PINNED_PLACES = 10;
const MAX_SAVED_ROUTES = 8;
const MAX_RECENT_PLACES = 5;

function safeSetItem(key: string, value: string) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, value);
  } catch {
    // Tryb prywatny iOS / przepełnione localStorage — nie przerywaj działania UI
  }
}

function safeRemoveItem(key: string) {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignoruj w środowiskach bez zapisu localStorage
  }
}

export function readFavoriteStops(): FavoriteStopItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((item): item is FavoriteStopItem => Boolean(item && typeof item.stopId === "string" && typeof item.name === "string"))
      .slice(0, MAX_FAVORITES);
  } catch {
    return [];
  }
}

export function toggleFavoriteStop(stop: FavoriteStopItem): FavoriteStopItem[] {
  const current = readFavoriteStops();
  const exists = current.some((item) => item.stopId === stop.stopId);
  const next = exists
    ? current.filter((item) => item.stopId !== stop.stopId)
    : [stop, ...current].slice(0, MAX_FAVORITES);
  safeSetItem(STORAGE_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT_NAME));
  return next;
}

export function isFavoriteStop(stopId: string): boolean {
  return readFavoriteStops().some((item) => item.stopId === stopId);
}

export function subscribeFavoriteStops(listener: () => void): () => void {
  window.addEventListener(EVENT_NAME, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(EVENT_NAME, listener);
    window.removeEventListener("storage", listener);
  };
}

const VALID_ICONS = new Set<PinnedPlaceIcon>(["home", "school", "work", "gym", "pin", "heart"]);

export function readPinnedPlaces(): PinnedPlaceItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(localStorage.getItem(PINNED_PLACES_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (item): item is PinnedPlaceItem =>
          Boolean(
            item &&
              typeof item.id === "string" &&
              typeof item.name === "string" &&
              VALID_ICONS.has(item.icon) &&
              item.place &&
              typeof item.place.label === "string",
          ),
      )
      .slice(0, MAX_PINNED_PLACES);
  } catch {
    return [];
  }
}

export function savePinnedPlace(entry: Omit<PinnedPlaceItem, "id"> & { id?: string }): PinnedPlaceItem[] {
  const current = readPinnedPlaces();
  const id = entry.id ?? `pin-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const item: PinnedPlaceItem = {
    id,
    name: (entry.name.trim() || entry.place.label).slice(0, 48),
    icon: VALID_ICONS.has(entry.icon) ? entry.icon : "pin",
    place: entry.place,
  };
  const filtered = current.filter(
    (existing) => existing.id !== id && existing.name.trim().toLowerCase() !== item.name.trim().toLowerCase(),
  );
  const next = [item, ...filtered].slice(0, MAX_PINNED_PLACES);
  safeSetItem(PINNED_PLACES_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PINNED_EVENT_NAME));
  return next;
}

export function removePinnedPlace(id: string): PinnedPlaceItem[] {
  const next = readPinnedPlaces().filter((item) => item.id !== id);
  safeSetItem(PINNED_PLACES_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PINNED_EVENT_NAME));
  return next;
}

export function subscribePinnedPlaces(listener: () => void): () => void {
  window.addEventListener(PINNED_EVENT_NAME, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(PINNED_EVENT_NAME, listener);
    window.removeEventListener("storage", listener);
  };
}

export function readRecentPlaces(): RecentPlaceItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_PLACES_KEY) ?? "[]");
    if (Array.isArray(raw) && raw.length > 0) {
      return raw
        .filter((item): item is RecentPlaceItem => Boolean(item && typeof item.label === "string" && item.kind !== "location"))
        .slice(0, MAX_RECENT_PLACES);
    }
    const history = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
    if (!Array.isArray(history)) return [];
    const seen = new Set<string>();
    const seeded: RecentPlaceItem[] = [];
    for (const entry of history) {
      for (const candidate of [entry?.origin, entry?.destination]) {
        if (!candidate || typeof candidate.label !== "string" || candidate.kind === "location") continue;
        const key = candidate.label.trim().toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        seeded.push(candidate as RecentPlaceItem);
        if (seeded.length >= MAX_RECENT_PLACES) return seeded;
      }
    }
    return seeded;
  } catch {
    return [];
  }
}

export function recordRecentPlace(place: RecentPlaceItem): RecentPlaceItem[] {
  if (typeof window === "undefined" || place.kind === "location") return readRecentPlaces();
  const key = place.label.trim().toLowerCase();
  const current = readRecentPlaces().filter((item) => item.label.trim().toLowerCase() !== key);
  const next = [place, ...current].slice(0, MAX_RECENT_PLACES);
  safeSetItem(RECENT_PLACES_KEY, JSON.stringify(next));
  return next;
}

export function clearRecentPlaces() {
  safeRemoveItem(RECENT_PLACES_KEY);
}

function routePairKey(origin: RecentPlaceItem, destination: RecentPlaceItem): string {
  return `${origin.label.trim().toLowerCase()}->${destination.label.trim().toLowerCase()}`;
}

export function readSavedRoutes(): SavedRouteItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_ROUTES_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (item): item is SavedRouteItem =>
          Boolean(
            item &&
              typeof item.id === "string" &&
              item.origin &&
              typeof item.origin.label === "string" &&
              item.destination &&
              typeof item.destination.label === "string",
          ),
      )
      .slice(0, MAX_SAVED_ROUTES);
  } catch {
    return [];
  }
}

export function isRouteSaved(origin: RecentPlaceItem, destination: RecentPlaceItem): boolean {
  const key = routePairKey(origin, destination);
  return readSavedRoutes().some((r) => routePairKey(r.origin, r.destination) === key);
}

export function toggleSavedRoute(origin: RecentPlaceItem, destination: RecentPlaceItem): {
  saved: boolean;
  items: SavedRouteItem[];
} {
  if (origin.kind === "location" || destination.kind === "location") {
    return { saved: false, items: readSavedRoutes() };
  }
  const current = readSavedRoutes();
  const key = routePairKey(origin, destination);
  const exists = current.some((r) => routePairKey(r.origin, r.destination) === key);
  const next = exists
    ? current.filter((r) => routePairKey(r.origin, r.destination) !== key)
    : [
        {
          id: `route-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          origin,
          destination,
          createdAt: Date.now(),
        },
        ...current,
      ].slice(0, MAX_SAVED_ROUTES);
  safeSetItem(SAVED_ROUTES_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SAVED_ROUTES_EVENT_NAME));
  return { saved: !exists, items: next };
}

export function removeSavedRoute(id: string): SavedRouteItem[] {
  const next = readSavedRoutes().filter((item) => item.id !== id);
  safeSetItem(SAVED_ROUTES_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SAVED_ROUTES_EVENT_NAME));
  return next;
}

export function subscribeSavedRoutes(listener: () => void): () => void {
  window.addEventListener(SAVED_ROUTES_EVENT_NAME, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(SAVED_ROUTES_EVENT_NAME, listener);
    window.removeEventListener("storage", listener);
  };
}
