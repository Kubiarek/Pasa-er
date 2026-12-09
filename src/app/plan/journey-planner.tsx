"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { DateTimePicker, type TimeType } from "@/components/date-time-picker";
import { JourneyDetailsModal } from "@/components/journey-details-modal";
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

function shiftDate(dateKey: string, deltaDays: number) {
  const base = new Date(`${dateKey}T00:00:00.000Z`);
  if (Number.isNaN(base.getTime())) return dateKey;
  base.setUTCDate(base.getUTCDate() + deltaDays);
  return base.toISOString().slice(0, 10);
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
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const trimmed = query.trim();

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
  const [selectedJourney, setSelectedJourney] = useState<Journey | null>(null);
  const activeRequestRef = useRef<AbortController | null>(null);

  const toggleLegStops = (legKey: string) => {
    setExpandedLegKeys((prev) => ({ ...prev, [legKey]: !prev[legKey] }));
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const t0 = toDate(0);
      setTodayKey(t0);
      setTomorrowKey(toDate(1));
      setDayAfterKey(toDate(2));
      setDate(t0);
      setTime(toTime(0));
      setFavoriteStops(readFavoriteStops());
      setRecentPlaces(readRecentPlaces());
      try {
        const raw = JSON.parse(localStorage.getItem("pasazer-journey-history") ?? "[]") as HistoryItem[];
        setHistory(Array.isArray(raw) ? raw.slice(0, 5) : []);
      } catch {
        setHistory([]);
      }
    }, 0);
    const unsub = subscribeFavoriteStops(() => setFavoriteStops(readFavoriteStops()));
    return () => {
      window.clearTimeout(timer);
      unsub();
    };
  }, []);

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

  const plan = async (options?: {
    originOverride?: Place;
    destinationOverride?: Place;
    direction?: "earlier" | "later";
    requestedDate?: string;
    requestedTime?: string;
    timeTypeOverride?: TimeType;
    modeOverride?: TravelStyle;
    showMoreOverride?: boolean;
    remember?: boolean;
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

    activeRequestRef.current?.abort();
    const controller = new AbortController();
    activeRequestRef.current = controller;

    setError("");
    setPlanning(true);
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
        setError(payload.error ?? "Nie udało się wyszukać trasy.");
        return;
      }
      setDate(payload.date);
      setTime(requestedTime);
      setData(payload);
      setExpandedLegKeys({});
      setSelectedJourney(null);

      if (remember) {
        const next: HistoryItem[] = [
          { origin: start, destination: end },
          ...history.filter((item) => item.origin.label !== start.label || item.destination.label !== end.label),
        ].slice(0, 5);
        setHistory(next);
        localStorage.setItem("pasazer-journey-history", JSON.stringify(next));
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setError("Nie udało się połączyć z planerem podróży.");
      }
    } finally {
      if (!controller.signal.aborted) setPlanning(false);
    }
  };

  const toggleStyle = (target: "rush" | "relaxed") => {
    const next: TravelStyle = travelStyle === target ? "optimal" : target;
    setTravelStyle(next);
    if (origin && destination && data) {
      void plan({ modeOverride: next, remember: false });
    }
  };

  const toggleShowMore = () => {
    const next = !showMore;
    setShowMore(next);
    if (origin && destination && data) {
      void plan({ showMoreOverride: next, remember: false });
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
      });
    }
  };

  const swapEndpoints = () => {
    const prevOrigin = origin;
    const prevDest = destination;
    setOrigin(prevDest);
    setDestination(prevOrigin);
    if (data && prevOrigin && prevDest) {
      void plan({ originOverride: prevDest, destinationOverride: prevOrigin, remember: false });
    }
  };

  const paginate = (direction: "earlier" | "later") => {
    if (!data || !data.journeys.length) return;

    if (data.timeType === "arrive") {
      const [h, m] = data.time.split(":").map(Number);
      const currentTargetSec = (Number.isInteger(h) ? h : 8) * 3600 + (Number.isInteger(m) ? m : 0) * 60;
      const earliestArr = Math.min(...data.journeys.map((j) => j.totalArrivalSeconds));
      const targetSeconds =
        direction === "earlier"
          ? Math.min(currentTargetSec - 15 * 60, earliestArr - 60)
          : currentTargetSec + 15 * 60;
      const targetDate =
        targetSeconds < 0 ? shiftDate(data.date, -1) : targetSeconds >= 86_400 ? shiftDate(data.date, 1) : data.date;
      setIsLiveNow(false);
      void plan({
        timeTypeOverride: "arrive",
        requestedDate: targetDate,
        requestedTime: toClock(targetSeconds),
        remember: false,
      });
      return;
    }

    const mainJourneys = data.journeys.filter((j) => j.earlierByMinutes === undefined);
    const pool = mainJourneys.length ? mainJourneys : data.journeys;

    if (direction === "earlier") {
      const firstDeparture = Math.min(
        ...pool.map((journey) => journey.legs[0]?.departureSeconds ?? Number.MAX_SAFE_INTEGER),
      );
      if (!Number.isFinite(firstDeparture)) return;
      const targetSeconds = firstDeparture - 60;
      const targetDate = targetSeconds < 0 ? shiftDate(data.date, -1) : data.date;
      setIsLiveNow(false);
      void plan({ direction: "earlier", requestedDate: targetDate, requestedTime: toClock(targetSeconds), remember: false });
    } else {
      const lastDeparture = Math.max(...pool.map((journey) => journey.legs[0]?.departureSeconds ?? -1));
      if (lastDeparture < 0) return;
      const targetSeconds = lastDeparture + 60;
      const targetDate = targetSeconds >= 86_400 ? shiftDate(data.date, 1) : data.date;
      setIsLiveNow(false);
      void plan({ direction: "later", requestedDate: targetDate, requestedTime: toClock(targetSeconds), remember: false });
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
      <div className="rounded-3xl border border-[#dce3de] bg-white p-5 shadow-[0_18px_50px_rgba(20,33,29,0.07)] sm:p-6">
        {/* Skąd ↔ Dokąd — minmax(0, 1fr) gwarantuje brak rozpychania przy długich adresach OSM */}
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-end">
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
            className="mx-auto flex h-10 w-10 items-center justify-center rounded-full border border-[#d6e0da] bg-[#f7f9f8] text-base font-bold text-[#29725a] transition hover:border-[#29725a] hover:bg-[#e8f4ee] md:mb-1.5"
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

        {/* Kafelki trybu podróży + przycisk szukania */}
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-stretch">
          <button
            type="button"
            aria-pressed={travelStyle === "rush"}
            onClick={() => toggleStyle("rush")}
            className={`flex items-start gap-3 rounded-2xl border p-3.5 text-left transition ${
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
            className={`flex items-start gap-3 rounded-2xl border p-3.5 text-left transition ${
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
            className="flex min-h-[56px] items-center justify-center gap-2.5 rounded-2xl bg-[#29725a] px-7 py-3.5 text-base font-semibold text-white shadow-[0_12px_28px_rgba(41,114,90,0.28)] transition hover:bg-[#1f5d49] disabled:cursor-wait disabled:opacity-70 sm:col-span-2 lg:col-span-1"
          >
            <span>{planning ? "Przeliczam…" : "Szukaj trasy"}</span>
            <span aria-hidden="true">→</span>
          </button>
        </div>

        <p className="mt-3 text-xs text-[#65736c]">
          <strong className="text-[#2e3e38]">{modeBadge.label}:</strong> {modeBadge.desc}
        </p>
      </div>

      {/* Ostatnie trasy — 1 klik i jedziesz */}
      {history.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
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
                setIsLiveNow(true);
                void plan({
                  originOverride: item.origin,
                  destinationOverride: item.destination,
                  requestedDate: nowDate,
                  requestedTime: nowTime,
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
        <div className="mt-6 space-y-4">
          {/* Pasek nagłówka wyników + przełącznik „Więcej wariantów” */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-1">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-lg font-bold text-[#14211d]">
                  {data.origin.label} → {data.destination.label}
                </h2>
                <span className="rounded-full bg-[#e8f2ec] px-2.5 py-0.5 text-[11px] font-bold text-[#205a47]">
                  {data.mode === "rush" ? "⚡ Spieszy mi się" : data.mode === "relaxed" ? "☕ Spokojna" : "✨ Optymalny"}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-[#5d6c65]">
                {data.timeType === "arrive" ? (
                  <>
                    <strong className="text-[#14211d]">Przyjazd do {data.time}</strong> ({data.date})
                    {data.isToday && data.realtimeAvailable && fetchedClock ? ` · dane na żywo (${fetchedClock})` : ""}
                  </>
                ) : data.isToday ? (
                  data.realtimeAvailable ? (
                    `Czasy na żywo ZDiTM${fetchedClock ? ` (${fetchedClock})` : ""} · uwzględnia opóźnienia, przyspieszenia i odwołania`
                  ) : (
                    "Planowy rozkład ZDiTM (dane na żywo chwilowo niedostępne)"
                  )
                ) : (
                  `Rozkład planowany na ${data.date} od ${data.time}`
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {data.skippedCancelledCount > 0 && (
                <span className="rounded-full bg-[#fce7e0] px-2.5 py-1 text-xs font-semibold text-[#8e361d]">
                  Pominięto odwołane kursy
                </span>
              )}
              <button
                type="button"
                aria-pressed={showMore}
                onClick={toggleShowMore}
                title="Pokaż więcej kombinacji oraz alternatywy z krótkim podejściem do sąsiedniej linii"
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                  showMore
                    ? "border-[#29725a] bg-[#29725a] text-white"
                    : "border-[#cfd9d3] bg-white text-[#2e4039] hover:border-[#29725a] hover:bg-[#edf6f1]"
                }`}
              >
                <span aria-hidden="true">🧭</span>
                <span>{showMore ? "Wszystkie warianty: WŁ." : "Więcej opcji i dojść"}</span>
              </button>
            </div>
          </div>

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
                {data.journeys.map((journey, index) => {
                  const firstLeg = journey.legs[0];
                  const lastLeg = journey.legs[journey.legs.length - 1];
                  const hasLive = journey.legs.some((leg) => leg.realtimeApplied);
                  const isLookback = typeof journey.earlierByMinutes === "number";
                  const journeyKey = `${journey.legs.map((l) => l.tripExternalId).join("-")}-${index}`;

                  return (
                    <article
                      key={journeyKey}
                      className={`overflow-hidden rounded-3xl border bg-white shadow-[0_8px_28px_rgba(20,33,29,0.05)] transition ${
                        isLookback
                          ? "border-dashed border-[#c7d3cc] bg-[#fbfcfb]"
                          : "border-[#dce3de] hover:border-[#bdd3c7]"
                      }`}
                    >
                      {isLookback && (
                        <div className="border-b border-[#e8eeea] bg-[#f3f6f4] px-5 py-2 text-xs font-semibold text-[#4c5d56]">
                          🕒 {journey.earlierByMinutes} min wcześniej — opcja tuż przed wybraną godziną (szybszy dojazd)
                        </div>
                      )}

                      {journey.bunchingNote && (
                        <div className="border-b border-[#d5eadf] bg-[#edf8f2] px-5 py-2 text-xs font-semibold text-[#1c5742]">
                          💺 {journey.bunchingNote}
                        </div>
                      )}

                      {/* Nagłówek karty połączenia */}
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf1ee] bg-[#fafcfb] px-5 py-4">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <div className="text-2xl font-bold tracking-tight text-[#14211d] tabular-nums">
                            {toClock(journey.totalDepartureSeconds)}
                            <span className="mx-1.5 text-[#8a9992]">→</span>
                            {toClock(journey.totalArrivalSeconds)}
                          </div>
                          <span className="rounded-xl bg-[#edf3ef] px-2.5 py-1 text-sm font-bold text-[#1f5c48]">
                            {journey.totalDurationMinutes} min
                          </span>
                          {typeof journey.arriveBeforeMinutes === "number" && (
                            <span className="rounded-xl bg-[#eef2f6] px-2.5 py-1 text-xs font-semibold text-[#2c4356]">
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
                      <div className="space-y-3.5 px-5 py-4">
                        {firstLeg && firstLeg.board.walkMinutes > 0 && (
                          <p className="text-xs font-medium text-[#54645d]">
                            🚶 Dojście pieszo ok. {firstLeg.board.walkMinutes} min
                            {firstLeg.board.walkMeters > 0 ? ` (${firstLeg.board.walkMeters} m)` : ""} na przystanek{" "}
                            <span className="font-semibold text-[#14211d]">{firstLeg.board.name}</span>
                          </p>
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
                                            ? "bg-[#315fa5] text-white hover:bg-[#264b84]"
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
                                              ? "bg-[#315fa5]"
                                              : "border-[#87a8d9] bg-white"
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
                          <p className="text-xs font-medium text-[#54645d]">
                            🚶 Dojście pieszo do celu ok. {lastLeg.alight.walkMinutes} min
                            {lastLeg.alight.walkMeters > 0 ? ` (${lastLeg.alight.walkMeters} m)` : ""} z przystanku{" "}
                            <span className="font-semibold text-[#14211d]">{lastLeg.alight.name}</span>
                          </p>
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

                        <div className="flex items-center justify-between gap-2 border-t border-[#eef2ef] pt-3">
                          <span className="text-[11px] text-[#75847d]">
                            Kliknij liczbę przystanków przy odcinku albo otwórz pełny widok trasy
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedJourney(journey)}
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#edf6f1] px-3.5 py-2 text-xs font-bold text-[#1f5c48] transition hover:bg-[#dceee4]"
                          >
                            <span>Szczegóły połączenia</span>
                            <span aria-hidden="true">→</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <button
                    type="button"
                    disabled={planning}
                    onClick={() => paginate("earlier")}
                    className="rounded-xl border border-[#cfd9d3] bg-white px-4 py-2.5 text-sm font-semibold text-[#14211d] transition hover:border-[#29725a] hover:bg-[#f2f8f5] disabled:opacity-50"
                  >
                    {data.timeType === "arrive" ? "← Dotrzyj wcześniej" : "← Pokaż wcześniejsze"}
                  </button>
                  <button
                    type="button"
                    disabled={planning}
                    onClick={() => paginate("later")}
                    className="rounded-xl bg-[#14211d] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#29725a] disabled:opacity-50"
                  >
                    {data.timeType === "arrive" ? "Dotrzyj później →" : "Pokaż późniejsze →"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {selectedJourney && data && (
        <JourneyDetailsModal
          journey={selectedJourney}
          originLabel={data.origin.label}
          destinationLabel={data.destination.label}
          mode={data.mode}
          onClose={() => setSelectedJourney(null)}
        />
      )}
    </section>
  );
}
