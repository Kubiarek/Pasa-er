"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { DateTimePicker, type TimeType } from "@/components/date-time-picker";
import { JourneyDetailsModal } from "@/components/journey-details-modal";
import { updatePlannerTrail } from "@/components/smart-back";
import { VehicleAmenities, type VehicleInfoBadgeData } from "@/components/vehicle-amenities";
import {
  clearRecentPlaces,
  readFavoriteStops,
  readRecentPlaces,
  recordRecentPlace,
  subscribeFavoriteStops,
  type FavoriteStopItem,
  type RecentPlaceItem,
} from "@/lib/favorites";
import { currentWarsawSeconds, formatDepartureRelative, type RelativeDepartureBadge } from "@/lib/format";

type TravelStyle = "optimal" | "rush" | "relaxed";

type Place = {
  label: string;
  subtitle?: string;
  stopName?: string;
  stopId?: string;
  latitude?: number;
  longitude?: number;
  kind: "stop" | "place" | "location";
};

type StopGroupSuggestion = {
  type: "stop-group";
  label: string;
  stopName: string;
  stopCount: number;
};

type StopPoint = {
  id: string;
  externalId: string;
  name: string;
  walkMinutes: number;
  walkMeters: number;
};

type OnDemandLegInfo = {
  phone: string;
  leadMinutes: number;
  orderByTime: string;
  tooLateToOrder: boolean;
};

type LegStop = {
  name: string;
  externalId: string;
  time: string;
  scheduledTime: string;
  lat: number;
  lon: number;
};

type Leg = {
  line: string;
  routeExternalId: string;
  tripExternalId: string;
  mode: string;
  direction: string | null;
  board: StopPoint;
  alight: StopPoint;
  stopsCount: number;
  stops?: LegStop[];
  scheduledDepartureSeconds: number;
  scheduledArrivalSeconds: number;
  departureSeconds: number;
  arrivalSeconds: number;
  delayMinutes: number | null;
  realtimeApplied: boolean;
  transferWalkMinutes?: number;
  transferWalkMeters?: number;
  transferWaitMinutes?: number;
  tightTransfer?: boolean;
  onDemand?: OnDemandLegInfo;
  vehicleInfo?: VehicleInfoBadgeData;
};

type JourneyAlert = {
  id: string;
  header: string;
  description: string;
  effectLabel: string;
  severity: "high" | "medium" | "info";
  url: string | null;
};

type Journey = {
  journeyKey: string;
  serviceDate: string;
  departureDate: string;
  arrivalDate: string;
  legs: Leg[];
  totalDurationMinutes: number;
  totalDepartureSeconds: number;
  totalArrivalSeconds: number;
  isFastest: boolean;
  isEarliestArrival?: boolean;
  isBestArriveMatch?: boolean;
  isDirect: boolean;
  hasTightTransfer: boolean;
  earlierByMinutes?: number;
  arriveBeforeMinutes?: number;
  arriveLateByMinutes?: number;
  bunchingNote?: string;
  alerts: JourneyAlert[];
};

type WalkingOption = {
  minutes: number;
  meters: number;
};

type PlanResponse = {
  journeys: Journey[];
  walkingOption: WalkingOption | null;
  message: string | null;
  autoRolledToNextDay?: boolean;
  arriveMissed?: boolean;
  earliestPossibleArrivalTime?: string | null;
  earliestLateByMinutes?: number | null;
  canMakeItInRush?: boolean;
  nowSeconds?: number;
  isToday: boolean;
  date: string;
  time: string;
  timeType: TimeType;
  direction: "earlier" | "later";
  mode: TravelStyle;
  showMore: boolean;
  realtimeAvailable: boolean;
  realtimeFetchedAt: string | null;
  skippedCancelledCount: number;
  origin: Place;
  destination: Place;
};

type HistoryItem = {
  origin: Place;
  destination: Place;
};

const toDate = (offsetDays = 0) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  const date = new Date(Date.UTC(value("year"), value("month") - 1, value("day") + offsetDays));
  return date.toISOString().slice(0, 10);
};

const toTime = (offsetMinutes = 0) => {
  const target = new Date(Date.now() + offsetMinutes * 60_000);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Warsaw",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(target);
};

const toClock = (seconds: number) => {
  const normalized = ((Math.round(seconds) % 86_400) + 86_400) % 86_400;
  return `${String(Math.floor(normalized / 3600)).padStart(2, "0")}:${String(Math.floor((normalized % 3600) / 60)).padStart(2, "0")}`;
};

function formatDayPill(dateKey: string, todayKey: string, tomorrowKey: string): string {
  if (dateKey === todayKey) return "dziś";
  if (dateKey === tomorrowKey) return "jutro";
  const parsed = new Date(`${dateKey}T12:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return dateKey;
  return new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "short", timeZone: "UTC" }).format(parsed);
}

function formatJourneyRelative(
  journey: Journey,
  todayKey: string,
  nowSec: number | null,
): RelativeDepartureBadge | null {
  if (!todayKey || nowSec === null) return null;
  const todayMs = Date.parse(`${todayKey}T00:00:00.000Z`);
  const depDateMs = Date.parse(`${journey.departureDate}T00:00:00.000Z`);
  if (Number.isNaN(todayMs) || Number.isNaN(depDateMs)) return null;
  const dayOffset = Math.round((depDateMs - todayMs) / 86_400_000);
  if (dayOffset < -1 || dayOffset > 1) return null;
  const depClockSec = ((Math.round(journey.totalDepartureSeconds) % 86_400) + 86_400) % 86_400;
  const diff = depClockSec + dayOffset * 86_400 - nowSec;
  return formatDepartureRelative(diff);
}

function formatDelayBadge(delayMinutes: number | null) {
  if (delayMinutes === null) return null;
  if (delayMinutes > 0) return { text: `+${delayMinutes} min`, tone: "delayed" as const };
  if (delayMinutes < 0) return { text: `${Math.abs(delayMinutes)} min przed czasem`, tone: "early" as const };
  return { text: "na czas", tone: "ontime" as const };
}

function PlaceField({
  id,
  label,
  placeholder,
  value,
  onChange,
  favoriteStops,
  recentPlaces,
  onClearRecent,
}: {
  id: string;
  label: string;
  placeholder: string;
  value: Place | null;
  onChange: (place: Place | null) => void;
  favoriteStops: FavoriteStopItem[];
  recentPlaces: RecentPlaceItem[];
  onClearRecent: () => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [stopSuggestions, setStopSuggestions] = useState<StopGroupSuggestion[]>([]);
  const [addressSuggestions, setAddressSuggestions] = useState<Place[]>([]);
  const [searchingAddress, setSearchingAddress] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [nearestCache, setNearestCache] = useState<{
    key: string;
    name: string;
    walkMinutes: number;
    meters: number;
  } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const trimmed = query.trim();
  const coordKey =
    value && typeof value.latitude === "number" && typeof value.longitude === "number"
      ? `${value.latitude.toFixed(5)},${value.longitude.toFixed(5)}`
      : null;

  useEffect(() => {
    if (!coordKey || !value || typeof value.latitude !== "number" || typeof value.longitude !== "number") return;
    const controller = new AbortController();
    fetch(`/api/zditm/nearest-stop?lat=${value.latitude}&lon=${value.longitude}`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { nearest?: { name: string; walkMinutes: number; meters: number } | null } | null) => {
        if (controller.signal.aborted || !payload?.nearest) return;
        setNearestCache({
          key: coordKey,
          name: payload.nearest.name,
          walkMinutes: payload.nearest.walkMinutes,
          meters: payload.nearest.meters,
        });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [coordKey, value]);

  const nearestForCurrent = coordKey && nearestCache?.key === coordKey ? nearestCache : null;

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  useEffect(() => {
    if (trimmed.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/zditm/search?mode=planner&q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (response.ok) {
          const payload = (await response.json()) as { results: StopGroupSuggestion[] };
          setStopSuggestions(payload.results ?? []);
          setActiveIndex(0);
        }
      } catch {
        // Ignoruj przerwane żądania
      }
    }, 150);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [trimmed]);

  // Gdy pole jest puste (< 2 znaki), pokazujemy przypięte przystanki i 5 ostatnio używanych miejsc!
  const isQuickMode = trimmed.length < 2 && addressSuggestions.length === 0;

  const uniquePinned = Array.from(
    new Map(favoriteStops.map((fav) => [fav.name.trim().toLowerCase(), fav])).values(),
  );
  const pinnedKeys = new Set(uniquePinned.map((fav) => fav.name.trim().toLowerCase()));
  const filteredRecent = recentPlaces.filter((item) => !pinnedKeys.has(item.label.trim().toLowerCase()));

  const quickItems: { key: string; label: string; subtitle?: string; tag: string; isPinned: boolean; onPick: () => void }[] =
    isQuickMode
      ? [
          ...uniquePinned.map((fav) => ({
            key: `fav:${fav.stopId}`,
            label: fav.name,
            tag: "★ Przypięty",
            isPinned: true,
            onPick: () => {
              onChange({ label: fav.name, stopName: fav.name, kind: "stop" });
              setQuery("");
              setOpen(false);
            },
          })),
          ...filteredRecent.map((item, idx) => ({
            key: `recent:${item.label}:${idx}`,
            label: item.label,
            subtitle: item.subtitle,
            tag: "🕒 Ostatnie",
            isPinned: false,
            onPick: () => {
              onChange(item);
              setQuery("");
              setOpen(false);
            },
          })),
        ]
      : [];

  const searchItems: { key: string; label: string; subtitle?: string; tag: string; isPinned: boolean; onPick: () => void }[] =
    !isQuickMode
      ? [
          ...stopSuggestions.map((item) => ({
            key: `stop:${item.stopName}`,
            label: item.label,
            tag: "Przystanek",
            isPinned: false,
            onPick: () => {
              onChange({ label: item.label, stopName: item.stopName, kind: "stop" });
              setQuery("");
              setStopSuggestions([]);
              setAddressSuggestions([]);
              setStatusMessage("");
              setOpen(false);
            },
          })),
          ...addressSuggestions.map((place, index) => ({
            key: `addr:${place.label}:${index}`,
            label: place.label,
            subtitle: place.subtitle,
            tag: "Adres",
            isPinned: false,
            onPick: () => {
              onChange(place);
              setQuery("");
              setStopSuggestions([]);
              setAddressSuggestions([]);
              setStatusMessage("");
              setOpen(false);
            },
          })),
        ]
      : [];

  const combinedItems = isQuickMode ? quickItems : searchItems;

  const findAddress = async () => {
    if (trimmed.length < 3) {
      setStatusMessage("Wpisz min. 3 znaki, aby wyszukać adres.");
      return;
    }
    setSearchingAddress(true);
    setStatusMessage("");
    setOpen(true);
    try {
      const response = await fetch(`/api/plan/geocode?q=${encodeURIComponent(trimmed)}`);
      const payload = (await response.json()) as {
        results?: { label: string; subtitle?: string; latitude: number; longitude: number }[];
        error?: string;
      };
      if (!response.ok) {
        setAddressSuggestions([]);
        setStatusMessage(payload.error ?? "Nie udało się wyszukać adresu.");
        return;
      }
      const next = (payload.results ?? []).map((item) => ({ ...item, kind: "place" as const }));
      setAddressSuggestions(next);
      setActiveIndex(0);
      if (next.length === 0) setStatusMessage("Brak pasujących adresów w Szczecinie.");
    } catch {
      setAddressSuggestions([]);
      setStatusMessage("Brak połączenia z wyszukiwarką adresów.");
    } finally {
      setSearchingAddress(false);
    }
  };

  const useLocation = () => {
    setStatusMessage("");
    if (!navigator.geolocation) {
      setStatusMessage("Przeglądarka nie obsługuje geolokalizacji.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        onChange({
          label: "Moja lokalizacja",
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          kind: "location",
        });
        setQuery("");
        setOpen(false);
      },
      () => setStatusMessage("Brak zgody na lokalizację. Wpisz przystanek lub adres."),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || combinedItems.length === 0) {
      if (event.key === "Enter" && trimmed.length >= 3) {
        event.preventDefault();
        void findAddress();
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % combinedItems.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + combinedItems.length) % combinedItems.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      combinedItems[activeIndex]?.onPick();
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div className="relative min-w-0" ref={boxRef}>
      <label htmlFor={id} className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#5b6b64]">
        {label}
      </label>

      {value ? (
        <div
          title={value.subtitle ? `${value.label} (${value.subtitle})` : value.label}
          className="flex min-h-[54px] w-full min-w-0 items-center justify-between gap-2 overflow-hidden rounded-2xl border border-[#b9d8c9] bg-[#eef7f2] px-4 py-2"
        >
          <div className="min-w-0 flex-1 overflow-hidden">
            <span className="block truncate font-semibold text-[#164435]">{value.label}</span>
            {value.subtitle && <span className="block truncate text-[11px] text-[#4d7264]">{value.subtitle}</span>}
            {nearestForCurrent && (
              <span className="mt-0.5 block truncate text-[11px] font-medium text-[#27634d]">
                🚶 Najbliższy przystanek: <strong>{nearestForCurrent.name}</strong> · ok.{" "}
                {nearestForCurrent.walkMinutes} min ({nearestForCurrent.meters} m)
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              onChange(null);
              setQuery("");
              setStopSuggestions([]);
              setAddressSuggestions([]);
              setOpen(true);
              window.setTimeout(() => inputRef.current?.focus(), 0);
            }}
            className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-[#48655a] transition hover:bg-white/80 hover:text-[#14211d]"
          >
            Zmień
          </button>
        </div>
      ) : (
        <div className="flex min-h-[54px] w-full min-w-0 items-center gap-1.5 rounded-2xl border border-[#cfd9d3] bg-white px-3 transition focus-within:border-[#29725a] focus-within:ring-4 focus-within:ring-[#29725a]/10">
          <input
            ref={inputRef}
            id={id}
            className="min-w-0 flex-1 bg-transparent py-3 text-base text-[#14211d] outline-none placeholder:text-[#84928c]"
            value={query}
            onFocus={() => setOpen(true)}
            onKeyDown={handleKeyDown}
            onChange={(event) => {
              const next = event.target.value;
              setQuery(next);
              setOpen(true);
              setStatusMessage("");
              setAddressSuggestions([]);
              if (next.trim().length < 2) setStopSuggestions([]);
            }}
            placeholder={placeholder}
            autoComplete="off"
          />
          <button
            type="button"
            title="Użyj mojej bieżącej lokalizacji GPS"
            onClick={useLocation}
            className="shrink-0 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[#29725a] transition hover:bg-[#edf5f0]"
          >
            GPS
          </button>
        </div>
      )}

      {statusMessage && !open && <p className="mt-1.5 text-xs text-[#9c4630]">{statusMessage}</p>}

      {!value && open && (combinedItems.length > 0 || trimmed.length >= 2 || statusMessage) && (
        <div className="absolute right-0 left-0 top-full z-30 mt-1.5 overflow-hidden rounded-2xl border border-[#d6e0da] bg-white shadow-[0_20px_50px_rgba(20,33,29,0.16)]">
          {isQuickMode && combinedItems.length > 0 && (
            <div className="flex items-center justify-between border-b border-[#eef2ef] bg-[#f9fbfa] px-4 py-2 text-[11px] font-semibold text-[#5b6b64]">
              <span>Szybki wybór (przypięte i ostatnie)</span>
              {filteredRecent.length > 0 && (
                <button
                  type="button"
                  onClick={onClearRecent}
                  className="text-[#788780] transition hover:text-[#9c4630]"
                >
                  Wyczyść ostatnie
                </button>
              )}
            </div>
          )}
          {combinedItems.length > 0 && (
            <ul className="max-h-64 divide-y divide-[#eef2ef] overflow-y-auto py-1" role="listbox">
              {combinedItems.map((item, idx) => (
                <li key={item.key}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={item.onPick}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm transition ${
                      idx === activeIndex ? "bg-[#edf6f1] text-[#14211d]" : "text-[#14211d] hover:bg-[#f5f8f6]"
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{item.label}</span>
                      {item.subtitle && <span className="block truncate text-[11px] text-[#6a7972]">{item.subtitle}</span>}
                    </span>
                    <span
                      className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                        item.isPinned ? "bg-[#e3f3eb] text-[#1d5b45]" : "bg-[#eef2ef] text-[#52615b]"
                      }`}
                    >
                      {item.tag}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {statusMessage && <p className="px-4 py-2.5 text-xs text-[#9c4630]">{statusMessage}</p>}

          {trimmed.length >= 3 && (
            <div className="border-t border-[#eef2ef] bg-[#f9fbfa] px-3 py-2">
              <button
                type="button"
                disabled={searchingAddress}
                onClick={() => void findAddress()}
                className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-xs font-semibold text-[#205a47] transition hover:bg-[#e8f3ec] disabled:opacity-60"
              >
                <span className="truncate">
                  {searchingAddress ? "Szukam adresu…" : `Szukaj adresu w Szczecinie: „${trimmed}”`}
                </span>
                <span className="ml-2 shrink-0">OSM →</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function JourneyPlanner() {
  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const [todayKey, setTodayKey] = useState("");
  const [tomorrowKey, setTomorrowKey] = useState("");
  const [dayAfterKey, setDayAfterKey] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [timeType, setTimeType] = useState<TimeType>("depart");
  const [isLiveNow, setIsLiveNow] = useState(true);
  const [travelStyle, setTravelStyle] = useState<TravelStyle>("optimal");
  const [showMore, setShowMore] = useState(false);
  const [data, setData] = useState<PlanResponse | null>(null);
  const [error, setError] = useState("");
  const [planning, setPlanning] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [favoriteStops, setFavoriteStops] = useState<FavoriteStopItem[]>([]);
  const [recentPlaces, setRecentPlaces] = useState<RecentPlaceItem[]>([]);
  const [expandedLegKeys, setExpandedLegKeys] = useState<Record<string, boolean>>({});
  const [selectedModal, setSelectedModal] = useState<{ journey: Journey; tab: "stops" | "map" } | null>(null);
  const [formCollapsedMobile, setFormCollapsedMobile] = useState(false);
  const [loadingMore, setLoadingMore] = useState<"earlier" | "later" | null>(null);
  const [noMoreEarlier, setNoMoreEarlier] = useState(false);
  const [noMoreLater, setNoMoreLater] = useState(false);
  const [listExpanded, setListExpanded] = useState(false);
  const [nowSec, setNowSec] = useState<number | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const activeRequestRef = useRef<AbortController | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<HistoryItem[]>([]);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  const toggleLegStops = (legKey: string) => {
    setExpandedLegKeys((prev) => ({ ...prev, [legKey]: !prev[legKey] }));
  };

  const syncUrlParams = useCallback(
    (params: {
      origin: Place;
      destination: Place;
      date: string;
      time: string;
      timeType: TimeType;
      mode: TravelStyle;
      showMore: boolean;
    }) => {
      if (typeof window === "undefined") return;
      const search = new URLSearchParams();
      search.set("from", params.origin.label);
      if (typeof params.origin.latitude === "number" && typeof params.origin.longitude === "number") {
        search.set("fromLat", params.origin.latitude.toFixed(5));
        search.set("fromLon", params.origin.longitude.toFixed(5));
      }
      search.set("to", params.destination.label);
      if (typeof params.destination.latitude === "number" && typeof params.destination.longitude === "number") {
        search.set("toLat", params.destination.latitude.toFixed(5));
        search.set("toLon", params.destination.longitude.toFixed(5));
      }
      search.set("date", params.date);
      search.set("time", params.time);
      if (params.timeType !== "depart") search.set("timeType", params.timeType);
      if (params.mode !== "optimal") search.set("mode", params.mode);
      if (params.showMore) search.set("more", "1");

      const nextUrl = `${window.location.pathname}?${search.toString()}`;
      window.history.replaceState(null, "", nextUrl);
      updatePlannerTrail(nextUrl);
    },
    [],
  );

  const plan = useCallback(
    async (options?: {
      originOverride?: Place;
      destinationOverride?: Place;
      direction?: "earlier" | "later";
      requestedDate?: string;
      requestedTime?: string;
      timeTypeOverride?: TimeType;
      modeOverride?: TravelStyle;
      showMoreOverride?: boolean;
      remember?: boolean;
      silent?: boolean;
      autoCollapse?: boolean;
    }) => {
      const start = options?.originOverride ?? origin;
      const end = options?.destinationOverride ?? destination;
      if (!start || !end) {
        setError("Wybierz przystanek lub miejsce początkowe i docelowe.");
        return;
      }

      const direction = options?.direction ?? "later";
      const nextTimeType = options?.timeTypeOverride ?? timeType;
      const requestedDate = options?.requestedDate ?? (date || toDate(0));
      const requestedTime =
        options?.requestedTime ??
        (nextTimeType === "depart" && isLiveNow && !options?.requestedTime ? toTime(0) : time || toTime(0));
      const mode = options?.modeOverride ?? travelStyle;
      const nextShowMore = options?.showMoreOverride ?? showMore;
      const remember = options?.remember ?? true;
      const silent = options?.silent ?? false;
      const autoCollapse = options?.autoCollapse ?? !silent;

      activeRequestRef.current?.abort();
      const controller = new AbortController();
      activeRequestRef.current = controller;

      if (!silent) {
        setError("");
        setPlanning(true);
      }
      try {
        const response = await fetch("/api/plan/route", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            origin: start,
            destination: end,
            date: requestedDate,
            time: requestedTime,
            timeType: nextTimeType,
            direction,
            mode,
            showMore: nextShowMore,
          }),
        });
        const payload = (await response.json()) as PlanResponse & { error?: string };
        if (controller.signal.aborted) return;
        if (!response.ok) {
          if (!silent) setError(payload.error ?? "Nie udało się wyszukać trasy.");
          return;
        }
        setDate(payload.date);
        setTime(requestedTime);
        setData(payload);
        setNowSec(currentWarsawSeconds());

        if (!silent) {
          setExpandedLegKeys({});
          setSelectedModal(null);
          setLoadingMore(null);
          setNoMoreEarlier(false);
          setNoMoreLater(false);
          setListExpanded(false);
          syncUrlParams({
            origin: start,
            destination: end,
            date: payload.date,
            time: requestedTime,
            timeType: nextTimeType,
            mode,
            showMore: nextShowMore,
          });
          if (autoCollapse) {
            setFormCollapsedMobile(true);
            if (typeof window !== "undefined" && window.innerWidth < 768) {
              requestAnimationFrame(() => {
                resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
              });
            }
          }
        }

        if (remember) {
          const next: HistoryItem[] = [
            { origin: start, destination: end },
            ...historyRef.current.filter(
              (item) => item.origin.label !== start.label || item.destination.label !== end.label,
            ),
          ].slice(0, 5);
          setHistory(next);
          localStorage.setItem("pasazer-journey-history", JSON.stringify(next));
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError" && !silent) {
          setError("Nie udało się połączyć z planerem podróży.");
        }
      } finally {
        if (!controller.signal.aborted && !silent) setPlanning(false);
      }
    },
    [date, destination, isLiveNow, origin, showMore, syncUrlParams, time, timeType, travelStyle],
  );

  // Inicjalizacja dat, zegara odliczania, ulubionych/historii i odczyt udostępnionego linku z URL
  const initialPlanRef = useRef(plan);
  useEffect(() => {
    initialPlanRef.current = plan;
  }, [plan]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const t0 = toDate(0);
      const currentClock = toTime(0);
      setTodayKey(t0);
      setTomorrowKey(toDate(1));
      setDayAfterKey(toDate(2));
      setNowSec(currentWarsawSeconds());
      setFavoriteStops(readFavoriteStops());
      setRecentPlaces(readRecentPlaces());

      try {
        const raw = JSON.parse(localStorage.getItem("pasazer-journey-history") ?? "[]") as HistoryItem[];
        setHistory(Array.isArray(raw) ? raw.slice(0, 5) : []);
      } catch {
        setHistory([]);
      }

      const params = new URLSearchParams(window.location.search);
      const fromLabel = params.get("from")?.trim();
      const toLabel = params.get("to")?.trim();

      if (fromLabel && toLabel) {
        const fromLat = Number(params.get("fromLat"));
        const fromLon = Number(params.get("fromLon"));
        const toLat = Number(params.get("toLat"));
        const toLon = Number(params.get("toLon"));

        const urlOrigin: Place =
          params.has("fromLat") && params.has("fromLon") && Number.isFinite(fromLat) && Number.isFinite(fromLon)
            ? {
                label: fromLabel,
                latitude: fromLat,
                longitude: fromLon,
                kind: fromLabel === "Moja lokalizacja" ? "location" : "place",
              }
            : { label: fromLabel, stopName: fromLabel, kind: "stop" };

        const urlDest: Place =
          params.has("toLat") && params.has("toLon") && Number.isFinite(toLat) && Number.isFinite(toLon)
            ? {
                label: toLabel,
                latitude: toLat,
                longitude: toLon,
                kind: toLabel === "Moja lokalizacja" ? "location" : "place",
              }
            : { label: toLabel, stopName: toLabel, kind: "stop" };

        const rawDate = params.get("date");
        const urlDate = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : t0;
        const rawTime = params.get("time");
        const urlTime = rawTime && /^\d{2}:\d{2}$/.test(rawTime) ? rawTime : currentClock;
        const urlTimeType: TimeType = params.get("timeType") === "arrive" ? "arrive" : "depart";
        const rawMode = params.get("mode");
        const urlMode: TravelStyle = rawMode === "rush" || rawMode === "relaxed" ? rawMode : "optimal";
        const urlMore = params.get("more") === "1";

        setOrigin(urlOrigin);
        setDestination(urlDest);
        setDate(urlDate);
        setTime(urlTime);
        setTimeType(urlTimeType);
        setTravelStyle(urlMode);
        setShowMore(urlMore);
        setIsLiveNow(!rawTime && urlDate === t0 && urlTimeType === "depart");

        void initialPlanRef.current({
          originOverride: urlOrigin,
          destinationOverride: urlDest,
          requestedDate: urlDate,
          requestedTime: urlTime,
          timeTypeOverride: urlTimeType,
          modeOverride: urlMode,
          showMoreOverride: urlMore,
          remember: false,
          autoCollapse: true,
        });
      } else {
        setDate(t0);
        setTime(currentClock);
      }
    }, 0);

    const clockInterval = window.setInterval(() => {
      setNowSec(currentWarsawSeconds());
      const nextToday = toDate(0);
      setTodayKey((prev) => {
        if (prev && prev !== nextToday) {
          setTomorrowKey(toDate(1));
          setDayAfterKey(toDate(2));
        }
        return nextToday;
      });
    }, 15_000);
    const unsub = subscribeFavoriteStops(() => setFavoriteStops(readFavoriteStops()));
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(clockInterval);
      unsub();
    };
  }, []);

  // Ciche odświeżanie wyników co 30 s w trybie „Odjazd teraz” (pauzuje, gdy użytkownik rozszerzył listę lub otworzył modal)
  useEffect(() => {
    if (
      !data ||
      !data.isToday ||
      !isLiveNow ||
      data.timeType !== "depart" ||
      !origin ||
      !destination ||
      selectedModal ||
      listExpanded
    ) {
      return;
    }
    const interval = window.setInterval(() => {
      void plan({
        requestedDate: toDate(0),
        requestedTime: toTime(0),
        remember: false,
        silent: true,
      });
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [data, destination, isLiveNow, listExpanded, origin, plan, selectedModal]);

  const handleSelectOrigin = (place: Place | null) => {
    setOrigin(place);
    if (place) setRecentPlaces(recordRecentPlace(place));
  };

  const handleSelectDestination = (place: Place | null) => {
    setDestination(place);
    if (place) setRecentPlaces(recordRecentPlace(place));
  };

  const handleClearRecent = () => {
    clearRecentPlaces();
    setRecentPlaces([]);
  };

  const copyShareLink = async () => {
    const url = window.location.href;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const el = document.createElement("textarea");
        el.value = url;
        el.style.position = "fixed";
        el.style.opacity = "0";
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
      }
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Ignoruj, jeśli przeglądarka blokuje schowek
    }
  };

  const selectStyle = (next: TravelStyle) => {
    setTravelStyle(next);
    if (origin && destination && data) {
      void plan({ modeOverride: next, remember: false, autoCollapse: false });
    }
  };

  const toggleStyle = (target: "rush" | "relaxed") => {
    const next: TravelStyle = travelStyle === target ? "optimal" : target;
    selectStyle(next);
  };

  const toggleShowMore = () => {
    const next = !showMore;
    setShowMore(next);
    if (origin && destination && data) {
      void plan({ showMoreOverride: next, remember: false, autoCollapse: false });
    }
  };

  const handleDateTimeChange = (next: { date: string; time: string; timeType: TimeType; isLiveNow: boolean }) => {
    setDate(next.date);
    setTime(next.time);
    setTimeType(next.timeType);
    setIsLiveNow(next.isLiveNow);
    if (origin && destination && data) {
      void plan({
        requestedDate: next.date,
        requestedTime: next.time,
        timeTypeOverride: next.timeType,
        remember: false,
        autoCollapse: false,
      });
    }
  };

  const swapEndpoints = () => {
    const prevOrigin = origin;
    const prevDest = destination;
    setOrigin(prevDest);
    setDestination(prevOrigin);
    if (data && prevOrigin && prevDest) {
      void plan({ originOverride: prevDest, destinationOverride: prevOrigin, remember: false, autoCollapse: false });
    }
  };

  // Rozrastająca się chronologiczna lista (jak w Jakdojade):
  // NIGDY nie zmienia wybranej godziny/daty w planerze — dokłada dokładnie kolejne/poprzednie kursy po kolei!
  // W trybie „Przyjazd na” (gdy zdążysz na czas) lista jest posortowana malejąco od docelowej godziny:
  // #1 na górze = „Najlepszy wyjazd”, pod nim maks. 1 wcześniejszy zapas, na górze „↑ Późniejsze”, na dole „↓ Wcześniejsze”.
  const loadMore = async (edge: "earlier" | "later") => {
    if (!data || !data.journeys.length || loadingMore || planning) return;

    const isArriveDesc = data.timeType === "arrive" && !data.arriveMissed;
    const isTopEdge = isArriveDesc ? edge === "later" : edge === "earlier";
    const anchor = isTopEdge ? data.journeys[0] : data.journeys[data.journeys.length - 1];
    if (!anchor) return;

    const cursorKind =
      data.timeType === "arrive"
        ? edge === "earlier"
          ? ("before_arrival" as const)
          : ("after_arrival" as const)
        : edge === "earlier"
          ? ("before_departure" as const)
          : ("after_departure" as const);

    const cursorSeconds = data.timeType === "arrive" ? anchor.totalArrivalSeconds : anchor.totalDepartureSeconds;
    const anchorOtherSeconds = data.timeType === "arrive" ? anchor.totalDepartureSeconds : anchor.totalArrivalSeconds;
    const excludeKeys = data.journeys.map((j) => j.journeyKey);

    setLoadingMore(edge);
    setError("");
    try {
      const response = await fetch("/api/plan/route", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin: data.origin,
          destination: data.destination,
          date: data.date,
          time: data.time,
          timeType: data.timeType,
          mode: data.mode,
          showMore: data.showMore,
          cursor: {
            kind: cursorKind,
            date: anchor.serviceDate,
            seconds: cursorSeconds,
            anchorOtherSeconds,
            excludeKeys,
          },
        }),
      });
      const payload = (await response.json()) as PlanResponse & { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Nie udało się załadować kolejnych połączeń.");
        return;
      }

      const existingKeys = new Set(data.journeys.map((j) => j.journeyKey));
      const fresh = (payload.journeys ?? []).filter((j) => !existingKeys.has(j.journeyKey));

      if (fresh.length === 0) {
        if (edge === "earlier") setNoMoreEarlier(true);
        else setNoMoreLater(true);
        return;
      }

      setListExpanded(true);
      setData((prev) => {
        if (!prev) return prev;
        const prevKeys = new Set(prev.journeys.map((j) => j.journeyKey));
        const uniqueFresh = fresh.filter((j) => !prevKeys.has(j.journeyKey));
        if (uniqueFresh.length === 0) return prev;
        const orderedFresh = isArriveDesc ? [...uniqueFresh].reverse() : uniqueFresh;
        return {
          ...prev,
          realtimeFetchedAt: payload.realtimeFetchedAt ?? prev.realtimeFetchedAt,
          journeys: isTopEdge ? [...orderedFresh, ...prev.journeys] : [...prev.journeys, ...orderedFresh],
        };
      });
    } catch {
      setError("Nie udało się załadować kolejnych połączeń.");
    } finally {
      setLoadingMore(null);
    }
  };

  const modeBadge =
    travelStyle === "rush"
      ? { label: "⚡ Spieszy mi się", desc: "Szuka najszybszych okazji do 4 przesiadek — także na styk (1–2 min)." }
      : travelStyle === "relaxed"
        ? { label: "☕ Spokojna podróż", desc: "Bez biegania — min. 6–7 min zapasu i silny priorytet bezpośrednich." }
        : { label: "✨ Optymalny", desc: "Wygodne, logiczne przesiadki (min. 3–4 min zapasu), bez pośpiechu." };

  const fetchedClock = data?.realtimeFetchedAt
    ? new Intl.DateTimeFormat("pl-PL", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(
        new Date(data.realtimeFetchedAt),
      )
    : null;

  return (
    <section className="min-w-0">
      {/* Kompaktowy pasek podsumowania na telefonie po wyszukaniu (2 linijki: Skąd i Dokąd zawsze w całości widoczne!) */}
      {formCollapsedMobile && data && origin && destination && (
        <div className="mb-3 flex items-center justify-between gap-2.5 rounded-2xl border border-[#cde0d6] bg-white px-3.5 py-2.5 shadow-[0_8px_24px_rgba(20,33,29,0.06)] md:hidden">
          <button
            type="button"
            onClick={() => setFormCollapsedMobile(false)}
            className="min-w-0 flex-1 space-y-0.5 text-left"
          >
            <p className="truncate text-[13px] font-bold leading-snug text-[#14211d]">
              <span className="mr-1.5 text-[10px] text-[#29725a]" aria-hidden="true">●</span>
              {origin.label}
            </p>
            <p className="truncate text-[13px] font-bold leading-snug text-[#14211d]">
              <span className="mr-1.5 text-xs text-[#64756d]" aria-hidden="true">→</span>
              {destination.label}
            </p>
            <p className="pt-0.5 truncate text-[11px] font-medium text-[#55665e]">
              {timeType === "arrive" ? `Przyjazd na ${time}` : isLiveNow ? `Odjazd teraz (${time})` : `Odjazd ${time}`}
              {date && todayKey && date !== todayKey ? ` · ${date}` : ""}
            </p>
          </button>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={swapEndpoints}
              aria-label="Zamień kierunek"
              className="flex size-9 items-center justify-center rounded-xl border border-[#d6e0da] bg-[#f7f9f8] text-sm font-bold text-[#29725a]"
            >
              ⇄
            </button>
            <button
              type="button"
              onClick={() => setFormCollapsedMobile(false)}
              className="rounded-xl bg-[#edf6f1] px-3 py-2 text-xs font-bold text-[#1f5c48]"
            >
              Edytuj
            </button>
          </div>
        </div>
      )}

      <div
        className={`rounded-3xl border border-[#dce3de] bg-white p-4 shadow-[0_18px_50px_rgba(20,33,29,0.07)] sm:p-6 ${
          formCollapsedMobile && data ? "hidden md:block" : "block"
        }`}
      >
        {/* Skąd ↔ Dokąd — na telefonach zwarty układ, żeby cały formularz + Szukaj trasy mieściły się na 1 ekranie */}
        <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-end md:gap-3">
          <PlaceField
            id="planner-origin"
            label="Skąd ruszasz?"
            placeholder="np. Plac Kościuszki, Rondo Ułanów…"
            value={origin}
            onChange={handleSelectOrigin}
            favoriteStops={favoriteStops}
            recentPlaces={recentPlaces}
            onClearRecent={handleClearRecent}
          />

          <button
            type="button"
            onClick={swapEndpoints}
            title="Zamień kierunek podróży"
            aria-label="Zamień początek z celem"
            className="mx-auto -my-1 flex h-8 w-8 items-center justify-center rounded-full border border-[#d6e0da] bg-[#f7f9f8] text-sm font-bold text-[#29725a] transition hover:border-[#29725a] hover:bg-[#e8f4ee] md:my-0 md:mb-1.5 md:h-10 md:w-10 md:text-base"
          >
            ⇄
          </button>

          <PlaceField
            id="planner-destination"
            label="Dokąd jedziesz?"
            placeholder="np. Plac Rodła, Sanatoryjna, Stadion…"
            value={destination}
            onChange={handleSelectDestination}
            favoriteStops={favoriteStops}
            recentPlaces={recentPlaces}
            onClearRecent={handleClearRecent}
          />
        </div>

        {/* Nowy, szybki selektor daty i godziny (Odjazd / Przyjazd na) */}
        <DateTimePicker
          date={date}
          time={time}
          timeType={timeType}
          isLiveNow={isLiveNow}
          todayKey={todayKey}
          tomorrowKey={tomorrowKey}
          dayAfterKey={dayAfterKey}
          onChange={handleDateTimeChange}
        />

        {/* Kompaktowy przełącznik trybu na telefonach (bez zbędnych opisów, mieści przycisk „Szukaj trasy” od razu na ekranie!) */}
        <div className="mt-3 grid grid-cols-3 gap-1 rounded-2xl border border-[#dce3de] bg-[#f7f9f8] p-1 md:hidden">
          {(
            [
              { id: "optimal", label: "✨ Optymalny" },
              { id: "rush", label: "⚡ Szybko" },
              { id: "relaxed", label: "☕ Spokojnie" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={travelStyle === opt.id}
              onClick={() => selectStyle(opt.id)}
              className={`rounded-xl py-2 text-xs font-bold transition ${
                travelStyle === opt.id
                  ? opt.id === "rush"
                    ? "bg-[#c85c35] text-white shadow-2xs"
                    : "bg-[#29725a] text-white shadow-2xs"
                  : "text-[#4c5d56] hover:bg-white/70"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Kafelki trybu podróży (desktop/tablet) + przycisk szukania (zawsze) */}
        <div className="mt-3 grid gap-3 md:mt-4 md:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-stretch">
          <button
            type="button"
            aria-pressed={travelStyle === "rush"}
            onClick={() => toggleStyle("rush")}
            className={`hidden items-start gap-3 rounded-2xl border p-3.5 text-left transition md:flex ${
              travelStyle === "rush"
                ? "border-[#c85c35] bg-[#fff5f0] ring-2 ring-[#c85c35]/20"
                : "border-[#e1e7e3] bg-[#fafbfa] hover:border-[#c9d6cf]"
            }`}
          >
            <span className="mt-0.5 text-lg" aria-hidden="true">
              ⚡
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-[#14211d]">Spieszy mi się</span>
              <span className="mt-0.5 block text-xs leading-4 text-[#5e6d66]">
                Najszybsze okazje (do 4 przesiadek), nawet na styk 1–2 min
              </span>
            </span>
          </button>

          <button
            type="button"
            aria-pressed={travelStyle === "relaxed"}
            onClick={() => toggleStyle("relaxed")}
            className={`hidden items-start gap-3 rounded-2xl border p-3.5 text-left transition md:flex ${
              travelStyle === "relaxed"
                ? "border-[#29725a] bg-[#edf7f2] ring-2 ring-[#29725a]/20"
                : "border-[#e1e7e3] bg-[#fafbfa] hover:border-[#c9d6cf]"
            }`}
          >
            <span className="mt-0.5 text-lg" aria-hidden="true">
              ☕
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-[#14211d]">Spokojna podróż</span>
              <span className="mt-0.5 block text-xs leading-4 text-[#5e6d66]">
                Bez stresu, 6–7 min na przesiadkę i priorytet bezpośrednich
              </span>
            </span>
          </button>

          <button
            type="button"
            disabled={planning}
            onClick={() => void plan()}
            className="flex min-h-[50px] items-center justify-center gap-2.5 rounded-2xl bg-[#29725a] px-7 py-3 text-base font-semibold text-white shadow-[0_12px_28px_rgba(41,114,90,0.28)] transition hover:bg-[#1f5d49] disabled:cursor-wait disabled:opacity-70 md:col-span-2 md:min-h-[56px] md:py-3.5 lg:col-span-1"
          >
            <span>{planning ? "Przeliczam…" : "Szukaj trasy"}</span>
            <span aria-hidden="true">→</span>
          </button>
        </div>

        <p className="mt-3 hidden text-xs text-[#65736c] md:block">
          <strong className="text-[#2e3e38]">{modeBadge.label}:</strong> {modeBadge.desc}
        </p>
      </div>

      {/* Ostatnie trasy — 1 klik i jedziesz */}
      {history.length > 0 && (
        <div
          className={`mt-4 flex flex-wrap items-center gap-2 ${
            formCollapsedMobile && data ? "hidden md:flex" : "flex"
          }`}
        >
          <span className="text-xs font-semibold text-[#65736c]">Ostatnie:</span>
          {history.map((item, index) => (
            <button
              type="button"
              key={`${item.origin.label}-${item.destination.label}-${index}`}
              onClick={() => {
                setOrigin(item.origin);
                setDestination(item.destination);
                const nowDate = toDate(0);
                const nowTime = toTime(0);
                setDate(nowDate);
                setTime(nowTime);
                setTimeType("depart");
                setIsLiveNow(true);
                void plan({
                  originOverride: item.origin,
                  destinationOverride: item.destination,
                  requestedDate: nowDate,
                  requestedTime: nowTime,
                  timeTypeOverride: "depart",
                });
              }}
              className="max-w-xs truncate rounded-full border border-[#dce3de] bg-white px-3 py-1.5 text-xs font-medium text-[#2d3c36] transition hover:border-[#29725a] hover:bg-[#f2f8f5]"
            >
              {item.origin.label} → {item.destination.label}
            </button>
          ))}
        </div>
      )}

      {error && (
        <p className="mt-5 rounded-2xl border border-[#ebc5b8] bg-[#fff4f0] px-4 py-3.5 text-sm font-medium text-[#8e361d]">
          {error}
        </p>
      )}

      {/* Wyniki podróży */}
      {data && (
        <div ref={resultsRef} className="mt-5 scroll-mt-20 space-y-3.5 sm:mt-6 sm:space-y-4">
          {/* Szybki przełącznik trybu pod kciuk na telefonie (bez rozwijania formularza) */}
          <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-[#dce3de] bg-white p-1 shadow-2xs md:hidden">
            {(
              [
                { id: "optimal", label: "✨ Optymalny" },
                { id: "rush", label: "⚡ Szybko" },
                { id: "relaxed", label: "☕ Spokojnie" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={travelStyle === opt.id}
                onClick={() => selectStyle(opt.id)}
                className={`rounded-xl py-2 text-xs font-bold transition ${
                  travelStyle === opt.id
                    ? opt.id === "rush"
                      ? "bg-[#c85c35] text-white shadow-2xs"
                      : "bg-[#29725a] text-white shadow-2xs"
                    : "text-[#4c5d56] hover:bg-[#f2f6f4]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Pasek nagłówka wyników + akcje */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 px-1">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="hidden truncate text-lg font-bold text-[#14211d] md:block">
                  {data.origin.label} → {data.destination.label}
                </h2>
                <span className="hidden rounded-full bg-[#e8f2ec] px-2.5 py-0.5 text-[11px] font-bold text-[#205a47] md:inline-flex">
                  {data.mode === "rush" ? "⚡ Spieszy mi się" : data.mode === "relaxed" ? "☕ Spokojna" : "✨ Optymalny"}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-[#5d6c65]">
                {data.timeType === "arrive" ? (
                  <>
                    <strong className="text-[#14211d]">Przyjazd na {data.time}</strong> ({data.date})
                    {data.isToday && data.realtimeAvailable && fetchedClock ? ` · na żywo (${fetchedClock})` : ""}
                  </>
                ) : data.isToday ? (
                  data.realtimeAvailable ? (
                    `Czasy na żywo ZDiTM${fetchedClock ? ` (${fetchedClock})` : ""} · auto-odświeżanie co 30 s`
                  ) : (
                    "Planowy rozkład ZDiTM (dane na żywo chwilowo niedostępne)"
                  )
                ) : (
                  `Rozkład planowany na ${data.date} od ${data.time}`
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              {data.skippedCancelledCount > 0 && (
                <span className="rounded-full bg-[#fce7e0] px-2.5 py-1 text-[11px] font-semibold text-[#8e361d]">
                  Pominięto odwołane
                </span>
              )}
              <button
                type="button"
                disabled={planning}
                onClick={() =>
                  void plan({
                    requestedDate: isLiveNow && data.timeType === "depart" ? toDate(0) : data.date,
                    requestedTime: isLiveNow && data.timeType === "depart" ? toTime(0) : data.time,
                    remember: false,
                    autoCollapse: false,
                  })
                }
                title="Odśwież czasy na żywo"
                className="inline-flex items-center gap-1 rounded-full border border-[#cfd9d3] bg-white px-3 py-1.5 text-xs font-semibold text-[#2e4039] transition hover:border-[#29725a] hover:bg-[#edf6f1] disabled:opacity-50"
              >
                <span className={planning ? "inline-block animate-spin" : ""} aria-hidden="true">
                  ↻
                </span>
                <span>Odśwież</span>
              </button>
              <button
                type="button"
                onClick={() => void copyShareLink()}
                title="Kopiuj link do tej trasy"
                className="inline-flex items-center gap-1 rounded-full border border-[#cfd9d3] bg-white px-3 py-1.5 text-xs font-semibold text-[#2e4039] transition hover:border-[#29725a] hover:bg-[#edf6f1]"
              >
                <span aria-hidden="true">{copiedLink ? "✓" : "🔗"}</span>
                <span>{copiedLink ? "Skopiowano" : "Udostępnij"}</span>
              </button>
              <button
                type="button"
                aria-pressed={showMore}
                onClick={toggleShowMore}
                title="Pokaż więcej kombinacji oraz alternatywy z krótkim podejściem do sąsiedniej linii"
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  showMore
                    ? "border-[#29725a] bg-[#29725a] text-white"
                    : "border-[#cfd9d3] bg-white text-[#2e4039] hover:border-[#29725a] hover:bg-[#edf6f1]"
                }`}
              >
                <span aria-hidden="true">🧭</span>
                <span>{showMore ? "Więcej opcji: WŁ." : "Więcej opcji i dojść"}</span>
              </button>
            </div>
          </div>

          {/* Baner „Przyjazd na”: nie zdążysz na wybraną godzinę + najszybsze możliwe po czasie */}
          {data.arriveMissed && data.journeys.length > 0 && (
            <div className="rounded-2xl border border-[#f0c7a8] bg-[#fff6ee] px-4 py-3.5 text-xs text-[#7c3515]">
              <p className="text-sm font-bold text-[#6e2c0e]">
                ⏱ Nie zdążysz dotrzeć na {data.time}.
              </p>
              <p className="mt-1 leading-5">
                Najwcześniejsze możliwe dotarcie to{" "}
                <strong className="font-bold text-[#14211d]">{data.earliestPossibleArrivalTime}</strong>
                {typeof data.earliestLateByMinutes === "number" && data.earliestLateByMinutes > 0
                  ? ` (+${data.earliestLateByMinutes} min po czasie)`
                  : ""}
                . Poniżej pokazujemy kolejne dostępne połączenia od najszybszego.
              </p>
              {data.canMakeItInRush && data.mode !== "rush" && (
                <button
                  type="button"
                  onClick={() => selectStyle("rush")}
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl bg-[#c85c35] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#ad4b27]"
                >
                  <span>⚡ Zdążysz na czas w trybie „Spieszy mi się” — przełącz</span>
                  <span aria-hidden="true">→</span>
                </button>
              )}
            </div>
          )}

          {/* Pasek postępu podczas przeliczania trybu / godziny */}
          {planning && (
            <div className="h-1 w-full overflow-hidden rounded-full bg-[#e3ece7]">
              <div className="h-full w-1/2 animate-pulse rounded-full bg-[#29725a]" />
            </div>
          )}

          {/* Podpowiedź piesza, gdy cel jest blisko (< 1,65 km) */}
          {data.walkingOption && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#d6e7dd] bg-[#f1f8f4] px-4 py-3 text-xs text-[#20503f]">
              <span>
                <strong className="font-bold">🚶 Opcja pieszo:</strong> ok.{" "}
                <strong>{data.walkingOption.minutes} min</strong> ({data.walkingOption.meters} m) — bez czekania na
                przystanku.
              </span>
            </div>
          )}

          <div className={`space-y-3.5 transition-opacity duration-200 ${planning ? "pointer-events-none opacity-55" : "opacity-100"}`}>
            {data.journeys.length === 0 ? (
              <div className="rounded-3xl border border-[#dce3de] bg-white p-6 text-sm text-[#52615b]">
                <p>{data.message}</p>
                {data.mode === "relaxed" && (
                  <button
                    type="button"
                    onClick={() => toggleStyle("relaxed")}
                    className="mt-3 rounded-xl bg-[#29725a] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1f5d49]"
                  >
                    Przełącz na tryb optymalny →
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Przycisk na górze listy: w „Odjazd” -> wcześniejsze; w „Przyjazd na” (na czas) -> późniejsze po wybranej godzinie */}
                {!(data.timeType === "arrive" && data.arriveMissed) && (() => {
                  const isArriveDesc = data.timeType === "arrive" && !data.arriveMissed;
                  const topEdge: "earlier" | "later" = isArriveDesc ? "later" : "earlier";
                  const topDone = isArriveDesc ? noMoreLater : noMoreEarlier;
                  return (
                    <div className="flex justify-center">
                      {topDone ? (
                        <p className="py-1 text-xs font-medium text-[#75847d]">
                          {isArriveDesc
                            ? "Brak późniejszych połączeń w najbliższych godzinach"
                            : data.isToday && data.timeType === "depart"
                              ? "Brak wcześniejszych kursów (podgląd wstecz obejmuje maks. 2 godz.)"
                              : "Brak wcześniejszych możliwych połączeń"}
                        </p>
                      ) : (
                        <button
                          type="button"
                          disabled={planning || loadingMore !== null}
                          onClick={() => void loadMore(topEdge)}
                          className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-[#d6e0da] bg-white px-4 py-2.5 text-xs font-bold text-[#2b4038] shadow-2xs transition hover:border-[#29725a] hover:bg-[#f2f8f5] disabled:opacity-50 sm:w-auto sm:px-6"
                        >
                          <span aria-hidden="true">{loadingMore === topEdge ? "⏳" : "↑"}</span>
                          <span>
                            {loadingMore === topEdge
                              ? isArriveDesc
                                ? "Szukam późniejszych…"
                                : "Szukam wcześniejszych…"
                              : isArriveDesc
                                ? `Pokaż późniejsze przyjazdy (po ${data.time})`
                                : "Pokaż wcześniejsze odjazdy"}
                          </span>
                        </button>
                      )}
                    </div>
                  );
                })()}

                {data.journeys.map((journey, index) => {
                  const firstLeg = journey.legs[0];
                  const lastLeg = journey.legs[journey.legs.length - 1];
                  const hasLive = journey.legs.some((leg) => leg.realtimeApplied);
                  const isLookback = typeof journey.earlierByMinutes === "number";
                  const relBadge = formatJourneyRelative(journey, todayKey, nowSec);
                  const isDeparted = relBadge?.state === "past";
                  const showDepDate = Boolean(todayKey && journey.departureDate && journey.departureDate !== data.date);
                  const crossesMidnight = Boolean(
                    journey.departureDate && journey.arrivalDate && journey.arrivalDate !== journey.departureDate,
                  );
                  const journeyKey = `${journey.journeyKey}-${index}`;

                  return (
                    <article
                      key={journeyKey}
                      className={`overflow-hidden rounded-3xl border bg-white shadow-[0_8px_28px_rgba(20,33,29,0.05)] transition ${
                        isDeparted
                          ? "border-dashed border-[#d8cfd0] bg-[#fcfbfb] opacity-85"
                          : isLookback
                            ? "border-dashed border-[#c7d3cc] bg-[#fbfcfb]"
                            : "border-[#dce3de] hover:border-[#bdd3c7]"
                      }`}
                    >
                      {isLookback && (
                        <div className="border-b border-[#e8eeea] bg-[#f3f6f4] px-4 py-2 text-xs font-semibold text-[#4c5d56] sm:px-5">
                          🕒 {journey.earlierByMinutes} min wcześniej — opcja tuż przed wybraną godziną (szybszy dojazd)
                        </div>
                      )}

                      {journey.bunchingNote && (
                        <div className="border-b border-[#d5eadf] bg-[#edf8f2] px-4 py-2 text-xs font-semibold text-[#1c5742] sm:px-5">
                          💺 {journey.bunchingNote}
                        </div>
                      )}

                      {/* Nagłówek karty połączenia */}
                      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#edf1ee] bg-[#fafcfb] px-4 py-3.5 sm:gap-3 sm:px-5 sm:py-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="text-xl font-bold tracking-tight text-[#14211d] tabular-nums sm:text-2xl">
                            {toClock(journey.totalDepartureSeconds)}
                            <span className="mx-1 text-[#8a9992] sm:mx-1.5">→</span>
                            {toClock(journey.totalArrivalSeconds)}
                          </div>
                          {(showDepDate || crossesMidnight) && (
                            <span className="rounded-lg bg-[#eef2f0] px-2 py-0.5 text-[11px] font-semibold text-[#52625b]">
                              {crossesMidnight
                                ? `${formatDayPill(journey.departureDate, todayKey, tomorrowKey)} → ${formatDayPill(journey.arrivalDate, todayKey, tomorrowKey)}`
                                : formatDayPill(journey.departureDate, todayKey, tomorrowKey)}
                            </span>
                          )}
                          <span className="rounded-xl bg-[#edf3ef] px-2 py-0.5 text-xs font-bold text-[#1f5c48] sm:px-2.5 sm:py-1 sm:text-sm">
                            {journey.totalDurationMinutes} min
                          </span>
                          {relBadge && (
                            <span
                              className={`rounded-xl px-2 py-0.5 text-xs font-bold tabular-nums sm:py-1 ${
                                relBadge.state === "now"
                                  ? "bg-[#29725a] text-white"
                                  : relBadge.state === "past"
                                    ? "bg-[#f8e6e2] text-[#9c3e26]"
                                    : "bg-[#e3f3eb] text-[#1c5c46]"
                              }`}
                            >
                              {relBadge.label}
                            </span>
                          )}
                          {typeof journey.arriveLateByMinutes === "number" && journey.arriveLateByMinutes > 0 && (
                            <span className="rounded-xl bg-[#fff1e6] px-2 py-0.5 text-xs font-bold text-[#9c461f] sm:px-2.5 sm:py-1">
                              ⏱ +{journey.arriveLateByMinutes} min po czasie
                            </span>
                          )}
                          {typeof journey.arriveBeforeMinutes === "number" && (
                            <span className="rounded-xl bg-[#eef2f6] px-2 py-0.5 text-xs font-semibold text-[#2c4356] sm:px-2.5 sm:py-1">
                              {journey.arriveBeforeMinutes === 0
                                ? "🎯 Punktualnie"
                                : `🎯 ${journey.arriveBeforeMinutes} min zapasu`}
                            </span>
                          )}
                        </div>

                        {/* Łańcuch linii + etykiety */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {journey.legs.map((leg, legIndex) => (
                            <span key={`${leg.tripExternalId}-${legIndex}`} className="flex items-center gap-1.5">
                              {legIndex > 0 && <span className="text-xs text-[#8a9992]">›</span>}
                              <span
                                className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                                  leg.onDemand
                                    ? "bg-[#ede8fb] text-[#4b2f8c]"
                                    : leg.mode === "TRAM"
                                      ? "bg-[#e3ecf9] text-[#234a85]"
                                      : "bg-[#e2f0e9] text-[#1f604a]"
                                }`}
                              >
                                {leg.onDemand ? `📞 ${leg.line}` : leg.line}
                              </span>
                            </span>
                          ))}

                          {journey.isBestArriveMatch && (
                            <span className="ml-1 rounded-full bg-[#14211d] px-2.5 py-1 text-[11px] font-semibold text-white">
                              Najlepszy wyjazd
                            </span>
                          )}
                          {journey.isFastest && (
                            <span className="ml-1 rounded-full bg-[#14211d] px-2.5 py-1 text-[11px] font-semibold text-white">
                              Najszybsze
                            </span>
                          )}
                          {journey.isEarliestArrival && !journey.isFastest && (
                            <span className="rounded-full bg-[#244a3c] px-2.5 py-1 text-[11px] font-semibold text-white">
                              Najwcześniej na miejscu
                            </span>
                          )}
                          {journey.isDirect && (
                            <span className="rounded-full bg-[#e6f3ec] px-2.5 py-1 text-[11px] font-semibold text-[#1f5c48]">
                              Bezpośrednie
                            </span>
                          )}
                          {journey.hasTightTransfer && (
                            <span className="rounded-full bg-[#fce6dc] px-2.5 py-1 text-[11px] font-semibold text-[#9a3b1e]">
                              ⚡ Na styk
                            </span>
                          )}
                          {hasLive && (
                            <span className="rounded-full bg-[#e8f5ee] px-2 py-1 text-[11px] font-semibold text-[#206a4d]">
                              ● live
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Etapy podróży */}
                      <div className="space-y-3 px-4 py-3.5 sm:space-y-3.5 sm:px-5 sm:py-4">
                        {firstLeg && firstLeg.board.walkMinutes > 0 && (
                          <div className="rounded-xl border border-[#e3ece7] bg-[#f5f9f7] px-3 py-2 text-xs font-medium text-[#3c4e46]">
                            <span className="mr-1.5 font-bold text-[#14211d] tabular-nums">
                              {toClock(journey.totalDepartureSeconds)}
                            </span>
                            🚶 <strong>Wyjdź pieszo</strong> (ok. {firstLeg.board.walkMinutes} min
                            {firstLeg.board.walkMeters > 0 ? ` · ${firstLeg.board.walkMeters} m` : ""}) →{" "}
                            <span className="font-bold text-[#14211d] tabular-nums">
                              {toClock(firstLeg.departureSeconds)}
                            </span>{" "}
                            przystanek <span className="font-semibold text-[#14211d]">{firstLeg.board.name}</span>
                          </div>
                        )}

                        {journey.legs.map((leg, legIndex) => {
                          const delayBadge = formatDelayBadge(leg.delayMinutes);
                          const timeShifted = leg.departureSeconds !== leg.scheduledDepartureSeconds;
                          const legKey = `${journeyKey}-leg-${legIndex}`;
                          const isLegExpanded = Boolean(expandedLegKeys[legKey]);

                          return (
                            <div key={`${leg.tripExternalId}-${legIndex}`} className="space-y-3">
                              {legIndex > 0 && (
                                <div
                                  className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-xs font-medium ${
                                    leg.tightTransfer
                                      ? "border border-[#efc8b9] bg-[#fff4ee] text-[#8d371c]"
                                      : data.mode === "relaxed"
                                        ? "border border-[#d1e7db] bg-[#eef8f3] text-[#1e5742]"
                                        : "bg-[#f3f6f4] text-[#495952]"
                                  }`}
                                >
                                  <span>
                                    {leg.tightTransfer
                                      ? "⚡ Przesiadka na styk: "
                                      : data.mode === "relaxed"
                                        ? "☕ Spokojna przesiadka: "
                                        : "Przesiadka: "}
                                    <strong>{leg.transferWaitMinutes ?? 3} min</strong>
                                    {leg.transferWalkMinutes && leg.transferWalkMinutes > 0
                                      ? ` · przejście ok. ${leg.transferWalkMinutes} min (${leg.transferWalkMeters ?? 0} m) na ${leg.board.name} (stan. ${leg.board.externalId})`
                                      : " · z tego samego słupka"}
                                  </span>
                                </div>
                              )}

                              <div className="grid grid-cols-[62px_1fr] gap-3">
                                <div className="flex flex-col justify-between text-sm font-bold text-[#14211d] tabular-nums">
                                  <div>
                                    <span>{toClock(leg.departureSeconds)}</span>
                                    {timeShifted && (
                                      <span className="block text-[11px] font-normal text-[#7e8c85] line-through">
                                        {toClock(leg.scheduledDepartureSeconds)}
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[#5e6d66]">{toClock(leg.arrivalSeconds)}</span>
                                </div>

                                <div className="min-w-0 border-l-2 border-[#d4e3db] pl-3.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <Link
                                      href={`/linia/${encodeURIComponent(leg.line)}`}
                                      className={`rounded-lg px-2.5 py-0.5 text-sm font-bold transition ${
                                        leg.onDemand
                                          ? "bg-[#5b3ca8] text-white hover:bg-[#492e8a]"
                                          : leg.mode === "TRAM"
                                            ? "bg-[#2563eb] text-white hover:bg-[#1d4ed8]"
                                            : "bg-[#29725a] text-white hover:bg-[#1f5946]"
                                      }`}
                                    >
                                      {leg.line}
                                    </Link>
                                    <span className="font-semibold text-[#14211d]">
                                      {leg.direction ?? "kierunek w aktualizacji"}
                                    </span>
                                    {delayBadge && (
                                      <span
                                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                          delayBadge.tone === "delayed"
                                            ? "bg-[#fce6dc] text-[#9a3b1e]"
                                            : delayBadge.tone === "early"
                                              ? "bg-[#e3ecf9] text-[#234a85]"
                                              : "bg-[#e8f4ee] text-[#205a47]"
                                        }`}
                                      >
                                        {delayBadge.text}
                                      </span>
                                    )}
                                  </div>

                                  <VehicleAmenities info={leg.vehicleInfo} />

                                  {leg.onDemand && (
                                    <div
                                      className={`mt-2 rounded-xl px-3 py-2 text-xs ${
                                        leg.onDemand.tooLateToOrder
                                          ? "border border-[#ebc8b8] bg-[#fff5f0] text-[#8d371c]"
                                          : "border border-[#d8cef2] bg-[#f5f2fc] text-[#442a80]"
                                      }`}
                                    >
                                      {leg.onDemand.tooLateToOrder ? (
                                        <span>
                                          <strong>📞 Linia na żądanie:</strong> mniej niż {leg.onDemand.leadMinutes} min
                                          do odjazdu — zamówienie na ten kurs może być już niemożliwe.
                                        </span>
                                      ) : (
                                        <span>
                                          <strong>📞 Linia na żądanie:</strong> zamów telefonicznie najpóźniej do{" "}
                                          <strong>{leg.onDemand.orderByTime}</strong> (min. {leg.onDemand.leadMinutes}{" "}
                                          min wcześniej) ·{" "}
                                          <a
                                            href={`tel:+48${leg.onDemand.phone.replace(/\s+/g, "")}`}
                                            className="font-bold underline underline-offset-2"
                                          >
                                            tel. {leg.onDemand.phone}
                                          </a>
                                        </span>
                                      )}
                                    </div>
                                  )}

                                  <div className="mt-2 space-y-1 text-sm text-[#45554e]">
                                    <p>
                                      Wsiadasz:{" "}
                                      <Link
                                        href={`/przystanek/${encodeURIComponent(leg.board.externalId)}`}
                                        className="font-semibold text-[#14211d] underline decoration-[#b8cac1] underline-offset-4 hover:decoration-[#29725a]"
                                      >
                                        {leg.board.name}
                                      </Link>{" "}
                                      <span className="text-xs text-[#6e7d76]">(stan. {leg.board.externalId})</span>
                                    </p>
                                    <p>
                                      Wysiadasz:{" "}
                                      <Link
                                        href={`/przystanek/${encodeURIComponent(leg.alight.externalId)}`}
                                        className="font-semibold text-[#14211d] underline decoration-[#b8cac1] underline-offset-4 hover:decoration-[#29725a]"
                                      >
                                        {leg.alight.name}
                                      </Link>{" "}
                                      <button
                                        type="button"
                                        aria-expanded={isLegExpanded}
                                        onClick={() => toggleLegStops(legKey)}
                                        className="ml-1 inline-flex items-center gap-1 rounded-md bg-[#eef3f0] px-2 py-0.5 text-xs font-semibold text-[#2b5d4a] transition hover:bg-[#dfece5]"
                                      >
                                        <span>
                                          {leg.stopsCount}{" "}
                                          {leg.stopsCount === 1
                                            ? "przystanek"
                                            : leg.stopsCount < 5
                                              ? "przystanki"
                                              : "przystanków"}
                                        </span>
                                        <span aria-hidden="true">{isLegExpanded ? "▴" : "▾"}</span>
                                      </button>
                                    </p>
                                  </div>

                                  {/* Rozwinięta lista przystanków wyłącznie dla tego jednego klikniętego odcinka */}
                                  {isLegExpanded && leg.stops && leg.stops.length > 0 && (
                                    <ol className="mt-3 space-y-1.5 rounded-2xl border border-[#e6ede9] bg-[#f8faf9] p-3 text-xs">
                                      {leg.stops.map((stop, stopIdx) => {
                                        const isEdge = stopIdx === 0 || stopIdx === leg.stops!.length - 1;
                                        const dotColor = leg.onDemand
                                          ? isEdge
                                            ? "bg-[#5b3ca8]"
                                            : "border-[#9982d4] bg-white"
                                          : leg.mode === "TRAM"
                                            ? isEdge
                                              ? "bg-[#2563eb]"
                                              : "border-[#6091f2] bg-white"
                                            : isEdge
                                              ? "bg-[#29725a]"
                                              : "border-[#84bca3] bg-white";
                                        return (
                                          <li
                                            key={`${stop.externalId}-${stopIdx}`}
                                            className="flex items-center gap-2.5"
                                          >
                                            <span className="w-10 shrink-0 font-semibold text-[#5a6a63] tabular-nums">
                                              {stop.time}
                                            </span>
                                            <span
                                              className={`size-2 shrink-0 rounded-full ${
                                                isEdge ? dotColor : `border-2 ${dotColor}`
                                              }`}
                                              aria-hidden="true"
                                            />
                                            <Link
                                              href={`/przystanek/${encodeURIComponent(stop.externalId)}`}
                                              className={`min-w-0 truncate transition hover:text-[#29725a] ${
                                                isEdge ? "font-bold text-[#14211d]" : "text-[#46564f]"
                                              }`}
                                            >
                                              {stop.name}
                                            </Link>
                                            {isEdge && (
                                              <span className="shrink-0 text-[10px] text-[#7a8982]">
                                                stan. {stop.externalId}
                                              </span>
                                            )}
                                          </li>
                                        );
                                      })}
                                    </ol>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}

                        {lastLeg && lastLeg.alight.walkMinutes > 0 && (
                          <div className="rounded-xl border border-[#e3ece7] bg-[#f5f9f7] px-3 py-2 text-xs font-medium text-[#3c4e46]">
                            <span className="mr-1.5 font-bold text-[#14211d] tabular-nums">
                              {toClock(lastLeg.arrivalSeconds)}
                            </span>
                            🚶 <strong>Dojście do celu</strong> (ok. {lastLeg.alight.walkMinutes} min
                            {lastLeg.alight.walkMeters > 0 ? ` · ${lastLeg.alight.walkMeters} m` : ""}) z przystanku{" "}
                            <span className="font-semibold text-[#14211d]">{lastLeg.alight.name}</span> →{" "}
                            <span className="font-bold text-[#14211d] tabular-nums">
                              {toClock(journey.totalArrivalSeconds)}
                            </span>
                          </div>
                        )}

                        {journey.alerts.length > 0 && (
                          <div className="rounded-2xl border border-[#ebd0b8] bg-[#fff7f0] px-3.5 py-2.5 text-xs text-[#7c3b1c]">
                            {journey.alerts.map((alert) => (
                              <p key={alert.id}>
                                <strong>⚠️ {alert.effectLabel}:</strong> {alert.header}
                              </p>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#eef2ef] pt-3">
                          <span className="hidden text-[11px] text-[#75847d] sm:inline">
                            Kliknij liczbę przystanków przy odcinku albo otwórz pełny widok trasy i mapę
                          </span>
                          <div className="flex w-full items-center justify-end sm:w-auto">
                            <button
                              type="button"
                              onClick={() => setSelectedModal({ journey, tab: "stops" })}
                              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#edf6f1] px-4 py-2 text-xs font-bold text-[#1f5c48] transition hover:bg-[#dceee4] sm:w-auto"
                            >
                              <span>Szczegóły i mapa</span>
                              <span aria-hidden="true">→</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}

                {/* Przycisk na dole listy: w „Przyjazd na” (na czas) -> wcześniejsze z większym zapasem; w pozostałych -> późniejsze */}
                {(() => {
                  const isArriveDesc = data.timeType === "arrive" && !data.arriveMissed;
                  const bottomEdge: "earlier" | "later" = isArriveDesc ? "earlier" : "later";
                  const bottomDone = isArriveDesc ? noMoreEarlier : noMoreLater;
                  return (
                    <div className="flex justify-center pt-1">
                      {bottomDone ? (
                        <p className="py-2 text-xs font-medium text-[#75847d]">
                          {isArriveDesc
                            ? "Brak wcześniejszych możliwych połączeń"
                            : "Brak kolejnych połączeń w najbliższych godzinach"}
                        </p>
                      ) : (
                        <button
                          type="button"
                          disabled={planning || loadingMore !== null}
                          onClick={() => void loadMore(bottomEdge)}
                          className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#14211d] px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-[#29725a] disabled:opacity-50 sm:w-auto sm:px-8"
                        >
                          <span aria-hidden="true">{loadingMore === bottomEdge ? "⏳" : "↓"}</span>
                          <span>
                            {loadingMore === bottomEdge
                              ? isArriveDesc
                                ? "Szukam wcześniejszych…"
                                : "Szukam późniejszych…"
                              : isArriveDesc
                                ? "Pokaż wcześniejsze przyjazdy (większy zapas)"
                                : data.timeType === "arrive"
                                  ? "Pokaż późniejsze przyjazdy"
                                  : "Pokaż późniejsze odjazdy"}
                          </span>
                        </button>
                      )}
                    </div>
                  );
                })()}
              </>
            )}
          </div>
        </div>
      )}

      {selectedModal && data && (
        <JourneyDetailsModal
          journey={selectedModal.journey}
          originLabel={data.origin.label}
          destinationLabel={data.destination.label}
          originCoord={
            typeof data.origin.latitude === "number" && typeof data.origin.longitude === "number"
              ? [data.origin.latitude, data.origin.longitude]
              : null
          }
          destCoord={
            typeof data.destination.latitude === "number" && typeof data.destination.longitude === "number"
              ? [data.destination.latitude, data.destination.longitude]
              : null
          }
          initialTab={selectedModal.tab}
          mode={data.mode}
          onClose={() => setSelectedModal(null)}
        />
      )}
    </section>
  );
}
