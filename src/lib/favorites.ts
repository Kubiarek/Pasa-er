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
  kind: "stop" | "place" | "location";
};

export type PinnedPlaceIcon = "home" | "school" | "work" | "gym" | "pin" | "heart";

export type PinnedPlaceItem = {
  id: string;
  name: string;
  icon: PinnedPlaceIcon;
  place: RecentPlaceItem;
};

const STORAGE_KEY = "pasazer-favorite-stops";
const PINNED_PLACES_KEY = "pasazer-pinned-places";
const RECENT_PLACES_KEY = "pasazer-recent-places";
const HISTORY_KEY = "pasazer-journey-history";
const EVENT_NAME = "pasazer:favorites-changed";
const PINNED_EVENT_NAME = "pasazer:pinned-places-changed";
const MAX_FAVORITES = 8;
const MAX_PINNED_PLACES = 10;
const MAX_RECENT_PLACES = 5;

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
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(EVENT_NAME));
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
    name: entry.name.trim() || entry.place.label,
    icon: VALID_ICONS.has(entry.icon) ? entry.icon : "pin",
    place: entry.place,
  };
  const filtered = current.filter(
    (existing) => existing.id !== id && existing.name.trim().toLowerCase() !== item.name.trim().toLowerCase(),
  );
  const next = [item, ...filtered].slice(0, MAX_PINNED_PLACES);
  localStorage.setItem(PINNED_PLACES_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(PINNED_EVENT_NAME));
  return next;
}

export function removePinnedPlace(id: string): PinnedPlaceItem[] {
  const next = readPinnedPlaces().filter((item) => item.id !== id);
  localStorage.setItem(PINNED_PLACES_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(PINNED_EVENT_NAME));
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
  localStorage.setItem(RECENT_PLACES_KEY, JSON.stringify(next));
  return next;
}

export function clearRecentPlaces() {
  if (typeof window === "undefined") return;
  localStorage.removeItem(RECENT_PLACES_KEY);
}
