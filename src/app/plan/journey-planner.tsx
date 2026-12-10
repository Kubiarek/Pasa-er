"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowRightLeft,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Compass,
  Footprints,
  Link2,
  Loader2,
  LocateFixed,
  MapPin,
  PhoneCall,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Star,
  TrainFront,
  TramFront,
  Users,
  X,
  Zap,
} from "lucide-react";

import { DateTimePicker, type TimeType } from "@/components/date-time-picker";
import { JourneyDetailsModal } from "@/components/journey-details-modal";
import { MapPointPickerModal } from "@/components/map-point-picker-modal";
import { AddPinnedPlaceModal, PinnedPlacesBar } from "@/components/pinned-places-bar";
import { updatePlannerTrail } from "@/components/smart-back";
import { VehicleAmenities, type VehicleInfoBadgeData } from "@/components/vehicle-amenities";
import {
  clearRecentPlaces,
  isRouteSaved,
  readFavoriteStops,
  readRecentPlaces,
  recordRecentPlace,
  subscribeFavoriteStops,
  subscribeSavedRoutes,
  toggleSavedRoute,
  type FavoriteStopItem,
  type PinnedPlaceItem,
  type RecentPlaceItem,
  type SavedRouteItem,
} from "@/lib/favorites";
import { currentWarsawSeconds, formatDepartureRelative, type RelativeDepartureBadge } from "@/lib/format";
import { lineColorHex, lineSoftBadgeClass, lineSolidBadgeClass } from "@/lib/line-style";
import { triggerHaptic } from "@/lib/native-bridge";
import { formatStopPlatformLabel } from "@/lib/rail/config";

type TravelStyle = "optimal" | "rush" | "relaxed";

type RouteFilters = {
  directOnly: boolean;
  tramsOnly: boolean;
  excludeFast: boolean;
  includeTrains: boolean;
};

type Place = {
  label: string;
  subtitle?: string;
  stopName?: string;
  stopId?: string;
  latitude?: number;
  longitude?: number;
  isRail?: boolean;
  kind: "stop" | "place" | "location";
};

type StopGroupSuggestion = {
  type: "stop-group";
  isRail?: boolean;
  label: string;
  subtitle?: string;
  stopName: string;
  stopCount: number;
  latitude?: number;
  longitude?: number;
};

type StopPoint = {
  id: string;
  externalId: string;
  name: string;
  walkMinutes: number;
  walkMeters: number;
  platformCode?: string | null;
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
  transferWalkDirection?: string;
  transferWaitMinutes?: number;
  scheduledTransferWaitMinutes?: number;
  transferRisk?: "ok" | "tight" | "threatened";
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
  hasTransferRisk?: boolean;
  lowArriveMargin?: boolean;
  earlierByMinutes?: number;
  arriveBeforeMinutes?: number;
  arriveLateByMinutes?: number;
  bunchingNote?: string;
  alerts: JourneyAlert[];
};

type PlanBAlternative = {
  journeyKey: string;
  departureTime: string;
  arrivalTime: string;
  durationMinutes: number;
  lines: { line: string; mode: string; onDemand: boolean }[];
  boardStopName: string;
  boardStopId: string;
  direction: string | null;
  delayMinutes: number | null;
  transfers: number;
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
  filters?: RouteFilters;
  trainsAutoEnabled?: boolean;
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

const DEFAULT_FILTERS: RouteFilters = {
  directOnly: false,
  tramsOnly: false,
  excludeFast: false,
  includeTrains: false,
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

function computeLeaveInMinutes(journey: Journey, todayKey: string, nowSec: number | null): number | null {
  if (!todayKey || nowSec === null) return null;
  const todayMs = Date.parse(`${todayKey}T00:00:00.000Z`);
  const depDateMs = Date.parse(`${journey.departureDate}T00:00:00.000Z`);
  if (Number.isNaN(todayMs) || Number.isNaN(depDateMs)) return null;
  const dayOffset = Math.round((depDateMs - todayMs) / 86_400_000);
  if (dayOffset < 0 || dayOffset > 1) return null;
  const depClockSec = ((Math.round(journey.totalDepartureSeconds) % 86_400) + 86_400) % 86_400;
  const diffSec = depClockSec + dayOffset * 86_400 - nowSec;
  if (diffSec < -30 || diffSec > 90 * 60) return null;
  return Math.max(0, Math.round(diffSec / 60));
}

function formatDelayBadge(delayMinutes: number | null) {
  if (delayMinutes === null) return null;
  if (delayMinutes >= 4) return { text: `+${delayMinutes} min`, tone: "severe" as const };
  if (delayMinutes > 0) return { text: `+${delayMinutes} min`, tone: "delayed" as const };
  if (delayMinutes < 0) return { text: `${Math.abs(delayMinutes)} min przed czasem`, tone: "early" as const };
  return { text: "na czas", tone: "ontime" as const };
}

function PlaceField({
  id,
  roleKind,
  placeholder,
  value,
  onChange,
  onPinPlace,
  onOpenMapPicker,
  favoriteStops,
  recentPlaces,
  onClearRecent,
}: {
  id: string;
  roleKind: "origin" | "destination";
  placeholder: string;
  value: Place | null;
  onChange: (place: Place | null) => void;
  onPinPlace: (place: Place) => void;
  onOpenMapPicker?: () => void;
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
    if (value.kind === "stop") return;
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

  const nearestForCurrent = coordKey && value?.kind !== "stop" && nearestCache?.key === coordKey ? nearestCache : null;

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  // Natychmiastowe lokalne przystanki ZDiTM (120 ms)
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
          if (!controller.signal.aborted) {
            setStopSuggestions(payload.results ?? []);
            setActiveIndex(0);
          }
        }
      } catch {
        // Ignoruj przerwane żądania
      }
    }, 120);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [trimmed]);

  // Zdebouncowany geokoder Photon dla całej aglomeracji ZDiTM (280 ms + AbortController!)
  useEffect(() => {
    if (trimmed.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearchingAddress(true);
      try {
        const response = await fetch(`/api/plan/geocode?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (response.ok && !controller.signal.aborted) {
          const payload = (await response.json()) as {
            results?: { label: string; subtitle: string; latitude: number; longitude: number }[];
          };
          setAddressSuggestions(
            (payload.results ?? []).map((item) => ({
              label: item.label,
              subtitle: item.subtitle,
              latitude: item.latitude,
              longitude: item.longitude,
              kind: "place" as const,
            })),
          );
        }
      } catch {
        // Ignoruj przerwane żądania
      } finally {
        if (!controller.signal.aborted) setSearchingAddress(false);
      }
    }, 280);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [trimmed]);

  const isQuickMode = trimmed.length < 2;

  const uniquePinned = Array.from(
    new Map(favoriteStops.map((fav) => [fav.name.trim().toLowerCase(), fav])).values(),
  );
  const pinnedKeys = new Set(uniquePinned.map((fav) => fav.name.trim().toLowerCase()));
  const filteredRecent = recentPlaces.filter((item) => !pinnedKeys.has(item.label.trim().toLowerCase()));

  type DropdownItem = {
    key: string;
    kind: "stop" | "rail" | "place" | "favorite" | "recent";
    label: string;
    subtitle: string;
    placeObj: Place;
    onPick: () => void;
  };

  const quickItems: DropdownItem[] = isQuickMode
    ? [
        ...uniquePinned.map((fav) => {
          const placeObj: Place = { label: fav.name, stopName: fav.name, kind: "stop" };
          return {
            key: `fav:${fav.stopId}`,
            kind: "favorite" as const,
            label: fav.name,
            subtitle: `Przypięty przystanek · stan. ${fav.stopId}`,
            placeObj,
            onPick: () => {
              onChange(placeObj);
              setQuery("");
              setOpen(false);
            },
          };
        }),
        ...filteredRecent.map((item, idx) => ({
          key: `recent:${item.label}:${idx}`,
          kind: "recent" as const,
          label: item.label,
          subtitle: item.subtitle ?? "Ostatnio wybierane",
          placeObj: item,
          onPick: () => {
            onChange(item);
            setQuery("");
            setOpen(false);
          },
        })),
      ]
    : [];

  // Zunifikowana dwuliniowa lista: przystanki ZDiTM + adresy aglomeracji Photon (z rozróżnieniem miast/dzielnic!)
  const searchItems: DropdownItem[] = !isQuickMode
    ? [
        ...stopSuggestions.map((item) => {
          const placeObj: Place = {
            label: item.label,
            subtitle: item.subtitle,
            stopName: item.stopName,
            latitude: item.latitude,
            longitude: item.longitude,
            isRail: Boolean(item.isRail),
            kind: "stop",
          };
          return {
            key: `stop:${item.isRail ? "rail" : "zditm"}:${item.stopName}`,
            kind: item.isRail ? ("rail" as const) : ("stop" as const),
            label: item.label,
            subtitle: item.subtitle ?? (item.isRail ? "Stacja kolejowa · Polregio / SKM / PKP IC" : "Szczecin · przystanek ZDiTM"),
            placeObj,
            onPick: () => {
              onChange(placeObj);
              setQuery("");
              setStopSuggestions([]);
              setAddressSuggestions([]);
              setStatusMessage("");
              setOpen(false);
            },
          };
        }),
        ...addressSuggestions.map((place, index) => ({
          key: `addr:${place.label}:${place.subtitle}:${index}`,
          kind: "place" as const,
          label: place.label,
          subtitle: place.subtitle ?? "Aglomeracja Szczecin",
          placeObj: place,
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
      () => setStatusMessage("Brak zgody na GPS. Wpisz przystanek lub adres."),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || combinedItems.length === 0) return;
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
      {value ? (
        <div
          title={value.subtitle ? `${value.label} (${value.subtitle})` : value.label}
          className="flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-xl border border-(--accent-border) bg-(--bg-elevated) px-3 py-1.5"
        >
          <span
            className={`size-2 shrink-0 rounded-full ${
              roleKind === "origin" ? "bg-(--accent)" : "border-2 border-(--accent) bg-transparent"
            }`}
            aria-hidden="true"
          />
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
            className="min-w-0 flex-1 overflow-hidden text-left"
          >
            <span className="block truncate text-sm font-semibold text-foreground">{value.label}</span>
            {nearestForCurrent ? (
              <span className="block truncate text-[11px] text-(--accent-text) tabular-nums">
                Dojście: {nearestForCurrent.walkMinutes} min ({nearestForCurrent.meters} m) → {nearestForCurrent.name}
              </span>
            ) : value.subtitle ? (
              <span className="block truncate text-[11px] text-(--text-secondary)">{value.subtitle}</span>
            ) : null}
          </button>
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
            aria-label="Wyczyść pole"
            className="shrink-0 rounded-lg p-1 text-(--text-muted) transition hover:bg-(--bg-hover) hover:text-foreground"
          >
            <X className="size-4" strokeWidth={2} />
          </button>
        </div>
      ) : (
        <div className="flex h-11 w-full min-w-0 items-center gap-2 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 transition focus-within:border-(--accent)">
          <span
            className={`size-2 shrink-0 rounded-full ${
              roleKind === "origin" ? "bg-(--accent)" : "border-2 border-(--text-muted) bg-transparent"
            }`}
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            id={id}
            name={id}
            aria-label={roleKind === "origin" ? "Skąd ruszasz" : "Dokąd jedziesz"}
            className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-(--text-muted) sm:text-sm"
            value={query}
            onFocus={() => setOpen(true)}
            onKeyDown={handleKeyDown}
            onChange={(event) => {
              const next = event.target.value;
              setQuery(next);
              setOpen(true);
              setStatusMessage("");
              if (next.trim().length < 2) {
                setStopSuggestions([]);
                setAddressSuggestions([]);
                setSearchingAddress(false);
              }
            }}
            placeholder={placeholder}
            autoComplete="off"
          />
          {query && (
            <button
              type="button"
              aria-label="Wyczyść wpis"
              onClick={() => {
                setQuery("");
                setStopSuggestions([]);
                setAddressSuggestions([]);
              }}
              className="shrink-0 rounded-lg p-1 text-(--text-muted) hover:text-foreground"
            >
              <X className="size-3.5" strokeWidth={2} />
            </button>
          )}
          {roleKind === "origin" ? (
            <button
              type="button"
              title="Użyj bieżącej lokalizacji GPS"
              onClick={useLocation}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2 text-[11px] font-semibold text-(--accent-text) transition hover:border-(--accent-border)"
            >
              <LocateFixed className="size-3.5" strokeWidth={2} />
              <span>GPS</span>
            </button>
          ) : (
            onOpenMapPicker && (
              <button
                type="button"
                title="Wskaż cel na mapie"
                aria-label="Wskaż cel na mapie"
                onClick={onOpenMapPicker}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2 text-[11px] font-semibold text-(--text-secondary) transition hover:border-(--border-strong) hover:text-foreground"
              >
                <MapPin className="size-3.5" strokeWidth={2} />
                <span className="hidden sm:inline">Mapa</span>
              </button>
            )
          )}
        </div>
      )}

      {statusMessage && !open && <p className="mt-1 text-[11px] text-(--danger-text)">{statusMessage}</p>}

      {!value && open && (combinedItems.length > 0 || trimmed.length >= 2 || statusMessage) && (
        <div className="absolute right-0 left-0 top-full z-30 mt-1.5 overflow-hidden rounded-xl border border-(--border-strong) bg-(--bg-card) shadow-2xl">
          {isQuickMode && combinedItems.length > 0 && (
            <div className="flex items-center justify-between border-b border-(--border-subtle) bg-(--bg-elevated) px-3 py-1.5 text-[11px] font-semibold text-(--text-secondary)">
              <span>Ostatnie i przypięte</span>
              {filteredRecent.length > 0 && (
                <button
                  type="button"
                  onClick={onClearRecent}
                  className="text-(--text-muted) transition hover:text-(--danger-text)"
                >
                  Wyczyść
                </button>
              )}
            </div>
          )}

          {combinedItems.length > 0 && (
            <ul className="max-h-64 divide-y divide-(--border-subtle) overflow-y-auto" role="listbox">
              {combinedItems.map((item, idx) => (
                <li key={item.key} className="flex items-center">
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={item.onPick}
                    className={`flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2.5 text-left transition ${
                      idx === activeIndex ? "bg-(--bg-elevated)" : "hover:bg-(--bg-hover)"
                    }`}
                  >
                    <span
                      className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${
                        item.kind === "rail"
                          ? "bg-[#EA580C]/16 text-[#FB923C] light:bg-[#FFEDD5] light:text-[#C2410C]"
                          : item.kind === "stop" || item.kind === "favorite"
                            ? "bg-(--accent-soft) text-(--accent-text)"
                            : "bg-(--bg-elevated) text-(--text-secondary)"
                      }`}
                    >
                      {item.kind === "favorite" ? (
                        <Star className="size-3.5" strokeWidth={2} />
                      ) : item.kind === "rail" ? (
                        <TrainFront className="size-3.5" strokeWidth={1.9} />
                      ) : item.kind === "stop" ? (
                        <TramFront className="size-3.5" strokeWidth={1.9} />
                      ) : item.kind === "recent" ? (
                        <Clock className="size-3.5" strokeWidth={1.9} />
                      ) : (
                        <MapPin className="size-3.5" strokeWidth={1.9} />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-foreground">
                        {item.label}
                      </span>
                      <span className="block truncate text-[11px] text-(--text-secondary)">
                        {item.subtitle}
                      </span>
                    </span>
                  </button>
                  {item.placeObj.kind !== "location" && (
                    <button
                      type="button"
                      title={`Przypnij „${item.label}” do szybkich miejsc`}
                      aria-label={`Przypnij ${item.label}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpen(false);
                        onPinPlace(item.placeObj);
                      }}
                      className="mr-1.5 shrink-0 rounded-lg p-1.5 text-(--text-muted) transition hover:bg-(--bg-hover) hover:text-(--accent-text)"
                    >
                      <BookmarkPlus className="size-3.5" strokeWidth={1.9} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {!isQuickMode && searchingAddress && (
            <div className="flex items-center gap-2 border-t border-(--border-subtle) bg-(--bg-elevated) px-3 py-2 text-[11px] text-(--text-secondary)">
              <Loader2 className="size-3 animate-spin" strokeWidth={2} />
              <span>Szukam adresów w aglomeracji Szczecina…</span>
            </div>
          )}

          {!isQuickMode && !searchingAddress && combinedItems.length === 0 && (
            <p className="px-3 py-3 text-xs text-(--text-secondary)">
              Brak przystanków ani adresów dla „{trimmed}”.
            </p>
          )}

          {statusMessage && <p className="px-3 py-2 text-xs text-(--danger-text)">{statusMessage}</p>}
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
  const [filters, setFilters] = useState<RouteFilters>(DEFAULT_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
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
  const [destMapPickerOpen, setDestMapPickerOpen] = useState(false);
  const [pinningPlace, setPinningPlace] = useState<Place | null>(null);
  const [activePinnedId, setActivePinnedId] = useState<string | null>(null);
  const [cardPlanB, setCardPlanB] = useState<
    Record<string, { loading: boolean; items: PlanBAlternative[]; error?: string }>
  >({});

  const activeRequestRef = useRef<AbortController | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const filtersRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<HistoryItem[]>([]);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    if (!filtersOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (filtersRef.current && !filtersRef.current.contains(e.target as Node)) {
        setFiltersOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFiltersOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [filtersOpen]);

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
      filters: RouteFilters;
    }) => {
      if (typeof window === "undefined") return;
      const search = new URLSearchParams();
      search.set("from", params.origin.label);
      if (
        !params.origin.stopName &&
        typeof params.origin.latitude === "number" &&
        typeof params.origin.longitude === "number"
      ) {
        search.set("fromLat", params.origin.latitude.toFixed(5));
        search.set("fromLon", params.origin.longitude.toFixed(5));
      }
      search.set("to", params.destination.label);
      if (
        !params.destination.stopName &&
        typeof params.destination.latitude === "number" &&
        typeof params.destination.longitude === "number"
      ) {
        search.set("toLat", params.destination.latitude.toFixed(5));
        search.set("toLon", params.destination.longitude.toFixed(5));
      }
      search.set("date", params.date);
      search.set("time", params.time);
      if (params.timeType !== "depart") search.set("timeType", params.timeType);
      if (params.mode !== "optimal") search.set("mode", params.mode);
      if (params.showMore) search.set("more", "1");
      if (params.origin.isRail) search.set("fromRail", "1");
      if (params.destination.isRail) search.set("toRail", "1");
      if (params.filters.directOnly) search.set("direct", "1");
      if (params.filters.tramsOnly) search.set("trams", "1");
      if (params.filters.excludeFast) search.set("noFast", "1");
      if (params.filters.includeTrains) search.set("trains", "1");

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
      filtersOverride?: RouteFilters;
      remember?: boolean;
      silent?: boolean;
      autoCollapse?: boolean;
    }) => {
      const start = options?.originOverride ?? origin;
      const end = options?.destinationOverride ?? destination;
      if (!start || !end) {
        setError("Wybierz początek i cel podróży.");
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
      const nextFilters = options?.filtersOverride ?? filters;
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
            filters: nextFilters,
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
          setCardPlanB({});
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
            filters: nextFilters,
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
    [date, destination, filters, isLiveNow, origin, showMore, syncUrlParams, time, timeType, travelStyle],
  );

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
            : { label: fromLabel, stopName: fromLabel, isRail: params.get("fromRail") === "1", kind: "stop" };

        const urlDest: Place =
          params.has("toLat") && params.has("toLon") && Number.isFinite(toLat) && Number.isFinite(toLon)
            ? {
                label: toLabel,
                latitude: toLat,
                longitude: toLon,
                kind: toLabel === "Moja lokalizacja" ? "location" : "place",
              }
            : { label: toLabel, stopName: toLabel, isRail: params.get("toRail") === "1", kind: "stop" };

        const rawDate = params.get("date");
        const urlDate = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : t0;
        const rawTime = params.get("time");
        const urlTime = rawTime && /^\d{2}:\d{2}$/.test(rawTime) ? rawTime : currentClock;
        const urlTimeType: TimeType = params.get("timeType") === "arrive" ? "arrive" : "depart";
        const rawMode = params.get("mode");
        const urlMode: TravelStyle = rawMode === "rush" || rawMode === "relaxed" ? rawMode : "optimal";
        const urlMore = params.get("more") === "1";
        const urlFilters: RouteFilters = {
          directOnly: params.get("direct") === "1",
          tramsOnly: params.get("trams") === "1",
          excludeFast: params.get("noFast") === "1",
          includeTrains: params.get("trains") === "1",
        };

        setOrigin(urlOrigin);
        setDestination(urlDest);
        setDate(urlDate);
        setTime(urlTime);
        setTimeType(urlTimeType);
        setTravelStyle(urlMode);
        setShowMore(urlMore);
        setFilters(urlFilters);
        setIsLiveNow(!rawTime && urlDate === t0 && urlTimeType === "depart");

        void initialPlanRef.current({
          originOverride: urlOrigin,
          destinationOverride: urlDest,
          requestedDate: urlDate,
          requestedTime: urlTime,
          timeTypeOverride: urlTimeType,
          modeOverride: urlMode,
          showMoreOverride: urlMore,
          filtersOverride: urlFilters,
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

  // Ciche odświeżanie co 30 s w trybie „Odjazd teraz”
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
    setActivePinnedId(null);
    if (place) setRecentPlaces(recordRecentPlace(place));
  };

  const handleSelectDestination = (place: Place | null) => {
    setDestination(place);
    setActivePinnedId(null);
    if (place) setRecentPlaces(recordRecentPlace(place));
  };

  const handleLaunchPinnedPlace = (item: PinnedPlaceItem) => {
    setActivePinnedId(item.id);
    setDestination(item.place);
    setError("");
    const nowDate = toDate(0);
    const nowTime = toTime(0);
    setDate(nowDate);
    setTime(nowTime);
    setTimeType("depart");
    setIsLiveNow(true);

    if (origin && origin.label !== item.place.label && origin.kind === "location") {
      void plan({
        originOverride: origin,
        destinationOverride: item.place,
        requestedDate: nowDate,
        requestedTime: nowTime,
        timeTypeOverride: "depart",
      });
      return;
    }

    if (typeof navigator !== "undefined" && navigator.geolocation) {
      setPlanning(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const gpsOrigin: Place = {
            label: "Moja lokalizacja",
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            kind: "location",
          };
          setOrigin(gpsOrigin);
          void plan({
            originOverride: gpsOrigin,
            destinationOverride: item.place,
            requestedDate: nowDate,
            requestedTime: nowTime,
            timeTypeOverride: "depart",
          });
        },
        () => {
          setPlanning(false);
          if (origin && origin.label !== item.place.label) {
            void plan({
              originOverride: origin,
              destinationOverride: item.place,
              requestedDate: nowDate,
              requestedTime: nowTime,
              timeTypeOverride: "depart",
            });
          } else {
            setError(`Ustawiono cel „${item.name}”. Wpisz przystanek startowy lub zezwól na GPS.`);
          }
        },
        { enableHighAccuracy: true, timeout: 7_000, maximumAge: 60_000 },
      );
    } else if (origin && origin.label !== item.place.label) {
      void plan({
        originOverride: origin,
        destinationOverride: item.place,
        requestedDate: nowDate,
        requestedTime: nowTime,
        timeTypeOverride: "depart",
      });
    }
  };

  const handleClearRecent = () => {
    clearRecentPlaces();
    setRecentPlaces([]);
  };

  const handleLaunchSavedRoute = (route: SavedRouteItem) => {
    setActivePinnedId(null);
    setOrigin(route.origin);
    setDestination(route.destination);
    setError("");
    const nowDate = toDate(0);
    const nowTime = toTime(0);
    setDate(nowDate);
    setTime(nowTime);
    setTimeType("depart");
    setIsLiveNow(true);
    void plan({
      originOverride: route.origin,
      destinationOverride: route.destination,
      requestedDate: nowDate,
      requestedTime: nowTime,
      timeTypeOverride: "depart",
    });
  };

  const [savedRouteTick, setSavedRouteTick] = useState(0);
  useEffect(() => subscribeSavedRoutes(() => setSavedRouteTick((t) => t + 1)), []);
  const canSaveCurrentRoute = Boolean(
    origin && destination && origin.kind !== "location" && destination.kind !== "location",
  );
  const currentRouteSaved =
    savedRouteTick >= 0 && canSaveCurrentRoute && origin && destination ? isRouteSaved(origin, destination) : false;

  const handleToggleSaveCurrentRoute = () => {
    if (!origin || !destination || !canSaveCurrentRoute) return;
    const res = toggleSavedRoute(origin, destination);
    triggerHaptic(res.saved ? "success" : "selection");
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
      // Ignoruj
    }
  };

  const selectStyle = (next: TravelStyle) => {
    setTravelStyle(next);
    if (origin && destination && data) {
      void plan({ modeOverride: next, remember: false, autoCollapse: false });
    }
  };

  const updateFilter = (key: keyof RouteFilters, value: boolean) => {
    const next = { ...filters, [key]: value };
    // „Tylko tramwaje” i „Pociągi” wykluczają się wzajemnie
    if (key === "includeTrains" && value) next.tramsOnly = false;
    if (key === "tramsOnly" && value) next.includeTrains = false;
    setFilters(next);
    if (origin && destination && data) {
      void plan({ filtersOverride: next, remember: false, autoCollapse: false });
    }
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

  const loadPlanBForCard = async (planBKey: string, journey: Journey, legIndex: number, leg: Leg) => {
    const prevLeg = journey.legs[legIndex - 1];
    if (!prevLeg || !data) return;
    setCardPlanB((prev) => ({ ...prev, [planBKey]: { loading: true, items: [] } }));
    try {
      const res = await fetch("/api/plan/plan-b", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transferStopName: leg.board.name,
          transferStopId: leg.board.externalId,
          destination: data.destination,
          date: journey.serviceDate,
          earliestDepartureSeconds: prevLeg.arrivalSeconds + Math.max(1, leg.transferWalkMinutes ?? 0) * 60 + 60,
          excludeTripId: leg.tripExternalId,
          mode: data.mode,
          filters: data.filters,
        }),
      });
      if (!res.ok) throw new Error("Plan B failed");
      const payload = (await res.json()) as { alternatives?: PlanBAlternative[] };
      setCardPlanB((prev) => ({
        ...prev,
        [planBKey]: { loading: false, items: payload.alternatives ?? [] },
      }));
    } catch {
      setCardPlanB((prev) => ({
        ...prev,
        [planBKey]: { loading: false, items: [], error: "Nie udało się obliczyć Planu B." },
      }));
    }
  };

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
          filters: data.filters,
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

  const activeFiltersCount =
    (travelStyle !== "optimal" ? 1 : 0) +
    (filters.directOnly ? 1 : 0) +
    (filters.tramsOnly ? 1 : 0) +
    (filters.excludeFast ? 1 : 0) +
    (filters.includeTrains ? 1 : 0);

  const fetchedClock = data?.realtimeFetchedAt
    ? new Intl.DateTimeFormat("pl-PL", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(
        new Date(data.realtimeFetchedAt),
      )
    : null;

  // Wyznacz indeks głównej rekomendowanej karty (dla licznika „Wyjdź za X min”)
  const primaryJourneyIdx = data?.journeys.length
    ? Math.max(
        0,
        data.journeys.findIndex((j) => j.isBestArriveMatch || j.earlierByMinutes === undefined),
      )
    : -1;

  return (
    <section className="min-w-0">
      {/* Pasek przypiętych miejsc i zapisanych tras („1 klik do celu”: Dom, Szkoła, Praca + Zapisane trasy) */}
      <PinnedPlacesBar
        onLaunchToPinned={handleLaunchPinnedPlace}
        onLaunchSavedRoute={handleLaunchSavedRoute}
        activePinnedId={activePinnedId}
      />

      {/* Zwarty 2-linijkowy pasek wybranej trasy na mobile po wyszukaniu */}
      {formCollapsedMobile && data && origin && destination && (
        <div className="mb-3 flex items-center justify-between gap-2.5 rounded-2xl border border-(--border-strong) bg-(--bg-card) px-3.5 py-2.5 md:hidden">
          <button
            type="button"
            onClick={() => setFormCollapsedMobile(false)}
            className="min-w-0 flex-1 space-y-0.5 text-left"
          >
            <p className="flex items-center gap-1.5 truncate text-[13px] font-bold leading-snug text-foreground">
              <span className="size-1.5 shrink-0 rounded-full bg-(--accent)" aria-hidden="true" />
              <span className="truncate">{origin.label}</span>
            </p>
            <p className="flex items-center gap-1.5 truncate text-[13px] font-bold leading-snug text-foreground">
              <ArrowRight className="size-3 shrink-0 text-(--text-muted)" strokeWidth={2.2} />
              <span className="truncate">{destination.label}</span>
            </p>
            <p className="truncate pt-0.5 text-[11px] font-medium text-(--text-secondary) tabular-nums">
              {timeType === "arrive" ? `Przyjazd na ${time}` : isLiveNow ? `Odjazd teraz (${time})` : `Odjazd ${time}`}
              {date && todayKey && date !== todayKey ? ` · ${date}` : ""}
            </p>
          </button>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={swapEndpoints}
              aria-label="Zamień kierunek"
              className="flex size-9 items-center justify-center rounded-xl border border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground"
            >
              <ArrowUpDown className="size-4" strokeWidth={2} />
            </button>
            <button
              type="button"
              onClick={() => setFormCollapsedMobile(false)}
              className="rounded-xl border border-(--accent-border) bg-(--accent-soft) px-3 py-2 text-xs font-bold text-(--accent-text)"
            >
              Zmień
            </button>
          </div>
        </div>
      )}

      {/* Główna, maksymalnie zwarta karta planera — całość + „Szukaj trasy” mieści się above-the-fold na 390×844! */}
      <div
        className={`rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-3 sm:p-4 ${
          formCollapsedMobile && data ? "hidden md:block" : "block"
        }`}
      >
        {/* Pola Skąd / Dokąd ze zintegrowanym przyciskiem zamiany */}
        <div className="relative grid gap-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-center md:gap-2.5">
          <PlaceField
            id="planner-origin"
            roleKind="origin"
            placeholder="Skąd? Przystanek lub adres (np. Genewska 36)…"
            value={origin}
            onChange={handleSelectOrigin}
            onPinPlace={(p) => setPinningPlace(p)}
            favoriteStops={favoriteStops}
            recentPlaces={recentPlaces}
            onClearRecent={handleClearRecent}
          />

          <button
            type="button"
            onClick={swapEndpoints}
            title="Zamień kierunek podróży"
            aria-label="Zamień początek z celem"
            className="mx-auto -my-3 z-10 flex size-8 items-center justify-center rounded-full border border-(--border-strong) bg-(--bg-card) text-(--text-secondary) transition hover:border-(--accent-border) hover:text-(--accent-text) md:my-0 md:size-9"
          >
            <ArrowUpDown className="size-3.5" strokeWidth={2} />
          </button>

          <PlaceField
            id="planner-destination"
            roleKind="destination"
            placeholder="Dokąd? Przystanek, ulica lub punkt…"
            value={destination}
            onChange={handleSelectDestination}
            onPinPlace={(p) => setPinningPlace(p)}
            onOpenMapPicker={() => setDestMapPickerOpen(true)}
            favoriteStops={favoriteStops}
            recentPlaces={recentPlaces}
            onClearRecent={handleClearRecent}
          />
        </div>

        {/* Jeden zwarty rząd pod polami: Pigułka czasu (`Odjazd: Teraz ▾`) + przycisk `Filtry` */}
        <div className="mt-2.5 flex items-center gap-2">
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

          <div ref={filtersRef} className="relative shrink-0">
            <button
              type="button"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((prev) => !prev)}
              className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                filtersOpen || activeFiltersCount > 0
                  ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                  : "border-(--border-subtle) bg-(--bg-elevated) text-foreground hover:border-(--border-strong)"
              }`}
            >
              <SlidersHorizontal className="size-3.5" strokeWidth={2} />
              <span>Filtry</span>
              {activeFiltersCount > 0 && (
                <span className="flex size-4.5 items-center justify-center rounded-full bg-(--accent) text-[10px] font-bold text-white tabular-nums">
                  {activeFiltersCount}
                </span>
              )}
            </button>

            {filtersOpen && (
              <>
                <div
                  className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs md:hidden"
                  onClick={() => setFiltersOpen(false)}
                />
                <div className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl border border-(--border-strong) bg-(--bg-card) p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl md:absolute md:inset-x-auto md:right-0 md:bottom-auto md:top-full md:mt-2 md:w-80 md:rounded-2xl">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-sm font-bold text-foreground">Tempo i filtry trasy</span>
                    <button
                      type="button"
                      onClick={() => setFiltersOpen(false)}
                      aria-label="Zamknij filtry"
                      className="rounded-lg p-1 text-(--text-secondary) hover:bg-(--bg-hover)"
                    >
                      <X className="size-4" strokeWidth={2} />
                    </button>
                  </div>

                  {/* Tempo przesiadek */}
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-(--text-secondary)">
                    Tempo przesiadek
                  </p>
                  <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) p-1 text-xs font-semibold">
                    {(
                      [
                        { id: "optimal", label: "Optymalny" },
                        { id: "rush", label: "Szybko" },
                        { id: "relaxed", label: "Spokojnie" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => selectStyle(opt.id)}
                        className={`rounded-lg py-1.5 transition ${
                          travelStyle === opt.id
                            ? opt.id === "rush"
                              ? "bg-[#D97706] text-white"
                              : "bg-(--accent) text-white"
                            : "text-(--text-secondary) hover:text-foreground"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <p className="mt-1.5 text-[11px] text-(--text-muted)">
                    {travelStyle === "rush"
                      ? "Najszybsze okazje, dopuszcza przesiadki na styk (1–2 min)."
                      : travelStyle === "relaxed"
                        ? "Bez pośpiechu: min. 6–7 min na przesiadkę i priorytet bezpośrednich."
                        : "Wygodne, logiczne przesiadki (min. 3–4 min zapasu)."}
                  </p>

                  {/* 3 praktyczne szczecińskie przełączniki */}
                  <div className="mt-4 space-y-2 border-t border-(--border-subtle) pt-3">
                    {(
                      [
                        {
                          key: "directOnly" as const,
                          label: "Bez przesiadek",
                          hint: "Tylko połączenia bezpośrednie",
                        },
                        {
                          key: "tramsOnly" as const,
                          label: "Tylko tramwaje",
                          hint: "Omija korki autobusowe",
                        },
                        {
                          key: "excludeFast" as const,
                          label: "Bez linii pospiesznych (A–G)",
                          hint: "Tańszy bilet na linie zwykłe",
                        },
                      ] as const
                    ).map((item) => {
                      const active = filters[item.key];
                      return (
                        <button
                          key={item.key}
                          type="button"
                          role="switch"
                          aria-checked={active}
                          onClick={() => updateFilter(item.key, !active)}
                          className="flex w-full items-center justify-between gap-3 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 py-2 text-left transition hover:border-(--border-strong)"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-foreground">{item.label}</p>
                            <p className="text-[11px] text-(--text-muted)">{item.hint}</p>
                          </div>
                          <span
                            className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition ${
                              active ? "bg-(--accent)" : "bg-(--bg-hover)"
                            }`}
                          >
                            <span
                              className={`size-4 rounded-full bg-white transition-transform ${
                                active ? "translate-x-4" : "translate-x-0"
                              }`}
                            />
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Przewoźnicy: domyślnie ZDiTM, opcjonalnie pociągi Polregio / SKM / PKP Intercity */}
                  <div className="mt-3 space-y-1.5 border-t border-(--border-subtle) pt-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-(--text-secondary)">
                      Przewoźnicy
                    </p>
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-(--accent-border) bg-(--accent-soft) px-3 py-2 text-xs">
                      <span className="flex items-center gap-2 font-semibold text-foreground">
                        <TramFront className="size-3.5 text-(--accent-text)" strokeWidth={2} />
                        <span>ZDiTM Szczecin</span>
                      </span>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-(--accent-text)">
                        Aktywne
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={filters.includeTrains}
                      onClick={() => updateFilter("includeTrains", !filters.includeTrains)}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition ${
                        filters.includeTrains
                          ? "border-[#EA580C]/45 bg-[#EA580C]/10"
                          : "border-(--border-subtle) bg-(--bg-elevated) hover:border-(--border-strong)"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                          <TrainFront className="size-3.5 shrink-0 text-[#EA580C]" strokeWidth={2} />
                          <span className="truncate">Pociągi (Polregio · SKM · IC / TLK)</span>
                        </p>
                        <p className="text-[10px] text-(--text-muted)">
                          Stargard, Goleniów, Nowogard, Gryfino, Świnoujście
                        </p>
                      </div>
                      <span
                        className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition ${
                          filters.includeTrains ? "bg-[#EA580C]" : "bg-(--bg-hover)"
                        }`}
                      >
                        <span
                          className={`size-4 rounded-full bg-white transition-transform ${
                            filters.includeTrains ? "translate-x-4" : "translate-x-0"
                          }`}
                        />
                      </span>
                    </button>
                  </div>

                  {activeFiltersCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setTravelStyle("optimal");
                        setFilters(DEFAULT_FILTERS);
                        if (origin && destination && data) {
                          void plan({
                            modeOverride: "optimal",
                            filtersOverride: DEFAULT_FILTERS,
                            remember: false,
                            autoCollapse: false,
                          });
                        }
                      }}
                      className="mt-3 w-full rounded-xl border border-(--border-subtle) py-1.5 text-xs font-semibold text-(--text-secondary) hover:text-foreground"
                    >
                      Wyczyść filtry
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Główny przycisk CTA */}
        <button
          type="button"
          disabled={planning}
          onClick={() => {
            triggerHaptic("medium");
            void plan();
          }}
          className="mt-2.5 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-(--accent) px-5 text-sm font-bold text-white transition hover:bg-(--accent-hover) disabled:cursor-wait disabled:opacity-70"
        >
          {planning ? (
            <>
              <Loader2 className="size-4 animate-spin" strokeWidth={2.2} />
              <span>Szukam połączeń…</span>
            </>
          ) : (
            <>
              <span>Szukaj trasy</span>
              <ArrowRight className="size-4" strokeWidth={2.2} />
            </>
          )}
        </button>
      </div>

      {/* Ostatnie trasy — kompaktowe pigułki (widoczne na desktopie lub gdy brak wyników) */}
      {history.length > 0 && (!data || !formCollapsedMobile) && (
        <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          <Clock className="size-3.5 shrink-0 text-(--text-muted)" strokeWidth={2} />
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
              className="max-w-xs shrink-0 truncate rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2.5 py-1 text-[11px] font-medium text-(--text-secondary) transition hover:border-(--border-strong) hover:text-foreground"
            >
              {item.origin.label} → {item.destination.label}
            </button>
          ))}
        </div>
      )}

      {error && (
        <p className="mt-3 flex items-center gap-2 rounded-xl border border-(--danger-border) bg-(--danger-soft) px-3.5 py-2.5 text-xs font-medium text-(--danger-text)">
          <AlertTriangle className="size-4 shrink-0" strokeWidth={2} />
          <span>{error}</span>
        </p>
      )}

      {/* Wyniki podróży */}
      {data && (
        <div ref={resultsRef} className="mt-4 scroll-mt-16 space-y-3">
          {/* Pasek statusu wyników i akcji */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div className="min-w-0">
              <div className="hidden flex-wrap items-center gap-2 md:flex">
                <h2 className="truncate text-base font-bold text-foreground">
                  {data.origin.label} → {data.destination.label}
                </h2>
                {data.mode !== "optimal" && (
                  <span className="rounded-md border border-(--accent-border) bg-(--accent-soft) px-2 py-0.5 text-[11px] font-semibold text-(--accent-text)">
                    {data.mode === "rush" ? "Tryb: Szybko" : "Tryb: Spokojnie"}
                  </span>
                )}
              </div>
              <p className="text-xs text-(--text-secondary) tabular-nums">
                {data.timeType === "arrive" ? (
                  <>
                    <strong className="text-foreground">Przyjazd na {data.time}</strong> ({data.date})
                    {data.isToday && data.realtimeAvailable && fetchedClock ? ` · live ${fetchedClock}` : ""}
                  </>
                ) : data.isToday ? (
                  data.realtimeAvailable ? (
                    `Live ZDiTM${fetchedClock ? ` · ${fetchedClock}` : ""}`
                  ) : (
                    "Planowy rozkład ZDiTM"
                  )
                ) : (
                  `Rozkład na ${data.date} od ${data.time}`
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {data.skippedCancelledCount > 0 && (
                <span className="rounded-lg border border-(--danger-border) bg-(--danger-soft) px-2 py-1 text-[11px] font-semibold text-(--danger-text)">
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
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2.5 text-xs font-semibold text-(--text-secondary) transition hover:border-(--border-strong) hover:text-foreground disabled:opacity-50"
              >
                <RefreshCw className={`size-3.5 ${planning ? "animate-spin" : ""}`} strokeWidth={2} />
                <span className="hidden sm:inline">Odśwież</span>
              </button>
              {canSaveCurrentRoute && (
                <button
                  type="button"
                  onClick={handleToggleSaveCurrentRoute}
                  title={currentRouteSaved ? "Usuń z zapisanych tras" : "Zapisz trasę na pasku szybkiego startu"}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${
                    currentRouteSaved
                      ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                      : "border-(--border-subtle) bg-(--bg-card) text-(--text-secondary) hover:border-(--border-strong) hover:text-foreground"
                  }`}
                >
                  {currentRouteSaved ? (
                    <BookmarkCheck className="size-3.5" strokeWidth={2} />
                  ) : (
                    <Bookmark className="size-3.5" strokeWidth={2} />
                  )}
                  <span>{currentRouteSaved ? "Zapisano" : "Zapisz trasę"}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic("selection");
                  setPinningPlace(data.destination);
                }}
                title="Przypnij cel podróży do szybkich miejsc"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2.5 text-xs font-semibold text-(--text-secondary) transition hover:border-(--border-strong) hover:text-foreground"
              >
                <BookmarkPlus className="size-3.5" strokeWidth={2} />
                <span>Przypnij</span>
              </button>
              <button
                type="button"
                onClick={() => void copyShareLink()}
                title="Kopiuj link do tej trasy"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2.5 text-xs font-semibold text-(--text-secondary) transition hover:border-(--border-strong) hover:text-foreground"
              >
                {copiedLink ? <Check className="size-3.5 text-(--accent)" strokeWidth={2.2} /> : <Link2 className="size-3.5" strokeWidth={2} />}
                <span>{copiedLink ? "Skopiowano" : "Link"}</span>
              </button>
              <button
                type="button"
                aria-pressed={showMore}
                onClick={toggleShowMore}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${
                  showMore
                    ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                    : "border-(--border-subtle) bg-(--bg-card) text-(--text-secondary) hover:border-(--border-strong) hover:text-foreground"
                }`}
              >
                <Compass className="size-3.5" strokeWidth={2} />
                <span>{showMore ? "Więcej: WŁ." : "Więcej opcji"}</span>
              </button>
            </div>
          </div>

          {/* Baner „Przyjazd na”: nie zdążysz + najszybsze możliwe po czasie */}
          {data.arriveMissed && data.journeys.length > 0 && (
            <div className="rounded-xl border border-(--warn-border) bg-(--warn-soft) px-4 py-3 text-xs text-(--warn-text)">
              <p className="flex items-center gap-1.5 text-sm font-bold">
                <Clock className="size-4 shrink-0" strokeWidth={2} />
                <span>Nie zdążysz dotrzeć na {data.time}.</span>
              </p>
              <p className="mt-1 leading-5 text-(--text-secondary)">
                Najwcześniejsze możliwe dotarcie (door-to-door) to{" "}
                <strong className="font-bold text-foreground tabular-nums">
                  {data.earliestPossibleArrivalTime}
                </strong>
                {typeof data.earliestLateByMinutes === "number" && data.earliestLateByMinutes > 0
                  ? ` (+${data.earliestLateByMinutes} min po czasie)`
                  : ""}
                .
              </p>
              {data.canMakeItInRush && data.mode !== "rush" && (
                <button
                  type="button"
                  onClick={() => selectStyle("rush")}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-[#D97706] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#B45309]"
                >
                  <Zap className="size-3.5" strokeWidth={2} />
                  <span>Zdążysz w trybie „Szybko” — przełącz</span>
                </button>
              )}
            </div>
          )}

          {planning && (
            <div className="h-0.5 w-full overflow-hidden rounded-full bg-(--bg-elevated)">
              <div className="h-full w-1/2 animate-pulse rounded-full bg-(--accent)" />
            </div>
          )}

          {/* Opcja pieszo */}
          {data.walkingOption && (
            <div className="flex items-center gap-2 rounded-xl border border-(--border-subtle) bg-(--bg-card) px-3.5 py-2.5 text-xs text-(--text-secondary)">
              <Footprints className="size-4 shrink-0 text-(--accent)" strokeWidth={2} />
              <span>
                <strong className="text-foreground">Pieszo:</strong> ok.{" "}
                <strong className="text-foreground tabular-nums">{data.walkingOption.minutes} min</strong> (
                <span className="tabular-nums">{data.walkingOption.meters} m</span>)
              </span>
            </div>
          )}

          <div
            className={`space-y-3 transition-opacity duration-150 ${
              planning ? "pointer-events-none opacity-55" : "opacity-100"
            }`}
          >
            {data.journeys.length === 0 ? (
              <div className="rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-5 text-sm text-(--text-secondary)">
                <p>{data.message}</p>
                {activeFiltersCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setTravelStyle("optimal");
                      setFilters(DEFAULT_FILTERS);
                      void plan({
                        modeOverride: "optimal",
                        filtersOverride: DEFAULT_FILTERS,
                        remember: false,
                        autoCollapse: false,
                      });
                    }}
                    className="mt-3 rounded-xl bg-(--accent) px-3.5 py-2 text-xs font-bold text-white"
                  >
                    Zresetuj filtry i szukaj ponownie
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Przycisk na górze listy */}
                {!(data.timeType === "arrive" && data.arriveMissed) &&
                  (() => {
                    const isArriveDesc = data.timeType === "arrive" && !data.arriveMissed;
                    const topEdge: "earlier" | "later" = isArriveDesc ? "later" : "earlier";
                    const topDone = isArriveDesc ? noMoreLater : noMoreEarlier;
                    return (
                      <div className="flex justify-center">
                        {topDone ? (
                          <p className="py-1 text-xs text-(--text-muted)">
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
                            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-(--border-subtle) bg-(--bg-card) px-4 text-xs font-semibold text-(--text-secondary) transition hover:border-(--border-strong) hover:text-foreground disabled:opacity-50 sm:w-auto"
                          >
                            {loadingMore === topEdge ? (
                              <Loader2 className="size-3.5 animate-spin" strokeWidth={2} />
                            ) : (
                              <ArrowUp className="size-3.5" strokeWidth={2} />
                            )}
                            <span>
                              {loadingMore === topEdge
                                ? "Szukam…"
                                : isArriveDesc
                                  ? `Późniejsze przyjazdy (po ${data.time})`
                                  : "Wcześniejsze odjazdy"}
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
                  const leaveInMin =
                    index === primaryJourneyIdx && !isDeparted
                      ? computeLeaveInMinutes(journey, todayKey, nowSec)
                      : null;
                  const showDepDate = Boolean(todayKey && journey.departureDate && journey.departureDate !== data.date);
                  const crossesMidnight = Boolean(
                    journey.departureDate && journey.arrivalDate && journey.arrivalDate !== journey.departureDate,
                  );
                  const journeyKey = `${journey.journeyKey}-${index}`;

                  return (
                    <article
                      key={journeyKey}
                      className={`overflow-hidden rounded-2xl border bg-(--bg-card) transition ${
                        journey.hasTransferRisk
                          ? "border-(--danger-border)"
                          : journey.isBestArriveMatch
                            ? "border-(--accent-border)"
                            : isDeparted || isLookback
                              ? "border-dashed border-(--border-strong) opacity-85"
                              : "border-(--border-subtle) hover:border-(--border-strong)"
                      }`}
                    >
                      {isLookback && (
                        <div className="flex items-center gap-1.5 border-b border-(--border-subtle) bg-(--bg-elevated) px-4 py-1.5 text-[11px] font-semibold text-(--text-secondary)">
                          <Clock className="size-3.5" strokeWidth={2} />
                          <span>{journey.earlierByMinutes} min wcześniej — opcja tuż przed wybraną godziną</span>
                        </div>
                      )}

                      {journey.bunchingNote && (
                        <div className="flex items-center gap-1.5 border-b border-(--accent-border) bg-(--accent-soft) px-4 py-1.5 text-[11px] font-semibold text-(--accent-text)">
                          <Users className="size-3.5 shrink-0" strokeWidth={2} />
                          <span>{journey.bunchingNote}</span>
                        </div>
                      )}

                      {/* Nagłówek karty połączenia — kliknięcie od razu otwiera mapę i szczegóły (jak w Jakdojade) */}
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          triggerHaptic("light");
                          setSelectedModal({ journey, tab: "stops" });
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            triggerHaptic("light");
                            setSelectedModal({ journey, tab: "stops" });
                          }
                        }}
                        title="Kliknij, aby otworzyć mapę trasy i szczegóły"
                        className="flex cursor-pointer flex-wrap items-center justify-between gap-1.5 border-b border-(--border-subtle) bg-(--bg-elevated) px-3.5 py-2.5 transition hover:bg-(--bg-hover)"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="inline-flex items-center gap-1 text-lg font-bold tracking-tight text-foreground tabular-nums sm:text-xl">
                            {firstLeg && firstLeg.board.walkMinutes > 0 && (
                              <span
                                title={`Wyjdź o ${toClock(journey.totalDepartureSeconds)} (dojście ${firstLeg.board.walkMinutes} min, odjazd ${firstLeg.line} o ${toClock(firstLeg.departureSeconds)})`}
                                className="mr-0.5 inline-flex text-(--accent-text)"
                              >
                                <Footprints className="size-4" strokeWidth={2.1} />
                              </span>
                            )}
                            <span>{toClock(journey.totalDepartureSeconds)}</span>
                            <span className="mx-0.5 text-(--text-muted)">→</span>
                            <span>{toClock(journey.totalArrivalSeconds)}</span>
                          </div>

                          {(showDepDate || crossesMidnight) && (
                            <span className="rounded-md border border-(--border-subtle) bg-(--bg-card) px-1.5 py-0.5 text-[10px] font-semibold text-(--text-secondary)">
                              {crossesMidnight
                                ? `${formatDayPill(journey.departureDate, todayKey, tomorrowKey)} → ${formatDayPill(journey.arrivalDate, todayKey, tomorrowKey)}`
                                : formatDayPill(journey.departureDate, todayKey, tomorrowKey)}
                            </span>
                          )}

                          <span className="rounded-md bg-(--bg-card) px-2 py-0.5 text-xs font-bold text-foreground tabular-nums">
                            {journey.totalDurationMinutes} min
                          </span>

                          {/* Licznik „Wyjdź za X min” (gdy idziesz pieszo z adresu/GPS) albo „Odjazd za X min” (gdy startujesz z konkretnego przystanku) */}
                          {leaveInMin !== null ? (
                            (() => {
                              const hasOriginWalk = Boolean(firstLeg && firstLeg.board.walkMinutes > 0);
                              return (
                                <span
                                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-bold tabular-nums ${
                                    leaveInMin <= 1
                                      ? "bg-(--accent) text-white"
                                      : "border border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                                  }`}
                                >
                                  {hasOriginWalk ? (
                                    <Footprints className="size-3" strokeWidth={2.2} />
                                  ) : (
                                    <Clock className="size-3" strokeWidth={2.2} />
                                  )}
                                  <span>
                                    {hasOriginWalk
                                      ? leaveInMin === 0
                                        ? "Wyjdź teraz"
                                        : `Wyjdź za ${leaveInMin} min`
                                      : leaveInMin === 0
                                        ? "Odjazd teraz"
                                        : `Odjazd za ${leaveInMin} min`}
                                  </span>
                                </span>
                              );
                            })()
                          ) : (
                            relBadge && (
                              <span
                                className={`rounded-md px-2 py-0.5 text-xs font-bold tabular-nums ${
                                  relBadge.state === "now"
                                    ? "bg-(--accent) text-white"
                                    : relBadge.state === "past"
                                      ? "bg-(--danger-soft) text-(--danger-text)"
                                      : "bg-(--accent-soft) text-(--accent-text)"
                                }`}
                              >
                                {relBadge.label}
                              </span>
                            )
                          )}

                          {typeof journey.arriveLateByMinutes === "number" && journey.arriveLateByMinutes > 0 && (
                            <span className="rounded-md border border-(--danger-border) bg-(--danger-soft) px-2 py-0.5 text-xs font-bold text-(--danger-text) tabular-nums">
                              +{journey.arriveLateByMinutes} min po czasie
                            </span>
                          )}

                          {typeof journey.arriveBeforeMinutes === "number" && (
                            <span
                              className={`rounded-md border px-2 py-0.5 text-xs font-semibold tabular-nums ${
                                journey.lowArriveMargin
                                  ? "border-(--warn-border) bg-(--warn-soft) text-(--warn-text)"
                                  : "border-(--border-subtle) bg-(--bg-card) text-(--text-secondary)"
                              }`}
                            >
                              {journey.arriveBeforeMinutes === 0
                                ? "Punktualnie"
                                : `${journey.arriveBeforeMinutes} min zapasu`}
                            </span>
                          )}
                        </div>

                        {/* Łańcuch linii + etykiety statusów */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {journey.legs.map((leg, legIndex) => (
                            <span key={`${leg.tripExternalId}-${legIndex}`} className="flex items-center gap-1">
                              {legIndex > 0 && <span className="text-xs text-(--text-muted)">›</span>}
                              <span
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-bold tabular-nums ${lineSoftBadgeClass(leg.line, leg.mode, Boolean(leg.onDemand))}`}
                              >
                                {leg.onDemand && <PhoneCall className="size-3" strokeWidth={2.2} />}
                                {leg.line}
                              </span>
                            </span>
                          ))}

                          {journey.isBestArriveMatch && (
                            <span className="rounded-md bg-(--accent) px-2 py-0.5 text-[11px] font-bold text-white">
                              Najlepszy wyjazd
                            </span>
                          )}
                          {journey.lowArriveMargin && !journey.isBestArriveMatch && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-(--warn-border) bg-(--warn-soft) px-2 py-0.5 text-[11px] font-bold text-(--warn-text)">
                              <AlertTriangle className="size-3" strokeWidth={2} />
                              <span>Mały zapas</span>
                            </span>
                          )}
                          {journey.hasTransferRisk && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-(--danger-border) bg-(--danger-soft) px-2 py-0.5 text-[11px] font-bold text-(--danger-text)">
                              <ShieldAlert className="size-3" strokeWidth={2} />
                              <span>Przesiadka zagrożona</span>
                            </span>
                          )}
                          {journey.isFastest && (
                            <span className="rounded-md border border-(--border-strong) bg-(--bg-card) px-2 py-0.5 text-[11px] font-bold text-foreground">
                              Najszybsze
                            </span>
                          )}
                          {journey.isDirect && (
                            <span className="rounded-md border border-(--accent-border) bg-(--accent-soft) px-2 py-0.5 text-[11px] font-semibold text-(--accent-text)">
                              Bezpośrednie
                            </span>
                          )}
                          {journey.hasTightTransfer && !journey.hasTransferRisk && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-(--warn-border) bg-(--warn-soft) px-2 py-0.5 text-[11px] font-semibold text-(--warn-text)">
                              <Zap className="size-3" strokeWidth={2} />
                              <span>Na styk</span>
                            </span>
                          )}
                          {hasLive && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-(--accent-soft) px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-(--accent-text)">
                              <span className="size-1.5 rounded-full bg-(--accent)" />
                              live
                            </span>
                          )}
                          <ChevronRight className="ml-0.5 size-4 text-(--text-muted)" strokeWidth={2} />
                        </div>
                      </div>

                      {/* Odchudzone, ultra-czytelne odcinki podróży (spójny układ dla ZDiTM i przyszłych pociągów) */}
                      <div className="space-y-2 px-3.5 py-2.5">
                        {firstLeg && firstLeg.board.walkMinutes > 0 && (
                          <div className="flex items-center gap-1.5 rounded-lg border border-(--border-subtle) bg-(--bg-elevated) px-2.5 py-1.5 text-[11px] text-(--text-secondary)">
                            <Footprints className="size-3.5 shrink-0 text-(--accent)" strokeWidth={2} />
                            <span className="min-w-0 truncate">
                              <strong className="text-foreground tabular-nums">
                                Wyjdź {toClock(journey.totalDepartureSeconds)}
                              </strong>{" "}
                              · {firstLeg.board.walkMinutes} min
                              {firstLeg.board.walkMeters > 0 ? ` (${firstLeg.board.walkMeters} m)` : ""} →{" "}
                              <strong className="text-foreground">{firstLeg.board.name}</strong>
                            </span>
                          </div>
                        )}

                        {journey.legs.map((leg, legIndex) => {
                          const delayBadge = formatDelayBadge(leg.delayMinutes);
                          const timeShifted = toClock(leg.departureSeconds) !== toClock(leg.scheduledDepartureSeconds);
                          const legKey = `${journeyKey}-leg-${legIndex}`;
                          const isLegExpanded = Boolean(expandedLegKeys[legKey]);
                          const accentHex = lineColorHex(leg.line, leg.mode, Boolean(leg.onDemand));
                          const isThreatened = leg.transferRisk === "threatened";
                          const isTight = leg.transferRisk === "tight" || leg.tightTransfer;
                          const planB = cardPlanB[legKey];

                          return (
                            <div key={`${leg.tripExternalId}-${legIndex}`} className="space-y-1.5">
                              {legIndex > 0 && (
                                <div
                                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                                    isThreatened
                                      ? "border-(--danger-border) bg-(--danger-soft) text-(--danger-text)"
                                      : isTight
                                        ? "border-(--warn-border) bg-(--warn-soft) text-(--warn-text)"
                                        : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary)"
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5">
                                        {isThreatened ? (
                                          <ShieldAlert className="size-3 shrink-0" strokeWidth={2} />
                                        ) : (
                                          <ArrowRightLeft className="size-3 shrink-0" strokeWidth={2} />
                                        )}
                                        <strong className="font-semibold">
                                          {isThreatened
                                            ? "Przesiadka zagrożona"
                                            : isTight
                                              ? "Przesiadka na styk"
                                              : "Przesiadka"}
                                          : <span className="tabular-nums">{leg.transferWaitMinutes ?? 0} min</span>
                                        </strong>
                                      </div>
                                      <p className="mt-0.5 text-[11px] opacity-90">
                                        {leg.transferWalkMinutes && leg.transferWalkMinutes > 0 ? (
                                          <>
                                            Przejście {leg.transferWalkMinutes} min ({leg.transferWalkMeters ?? 0} m
                                            {leg.transferWalkDirection ? `, ${leg.transferWalkDirection}` : ""})
                                            {formatStopPlatformLabel(leg.board.externalId, leg.board.platformCode) && (
                                              <>
                                                {" "}
                                                →{" "}
                                                <strong className="font-mono">
                                                  {formatStopPlatformLabel(leg.board.externalId, leg.board.platformCode)}
                                                </strong>
                                              </>
                                            )}
                                          </>
                                        ) : (
                                          <>
                                            {leg.mode === "TRAIN" ? "Przesiadka na stacji" : "Ten sam słupek"}
                                            {formatStopPlatformLabel(leg.board.externalId, leg.board.platformCode) && (
                                              <>
                                                {" "}
                                                ·{" "}
                                                <strong className="font-mono">
                                                  {formatStopPlatformLabel(leg.board.externalId, leg.board.platformCode)}
                                                </strong>
                                              </>
                                            )}
                                          </>
                                        )}
                                      </p>
                                    </div>

                                    {(isThreatened || isTight) && (
                                      <button
                                        type="button"
                                        disabled={planB?.loading}
                                        onClick={() => void loadPlanBForCard(legKey, journey, legIndex, leg)}
                                        className="inline-flex items-center gap-1 rounded-lg border border-current/30 bg-(--bg-card) px-2.5 py-1 text-[11px] font-bold text-foreground transition hover:border-(--accent-border)"
                                      >
                                        <RefreshCw
                                          className={`size-3 ${planB?.loading ? "animate-spin" : ""}`}
                                          strokeWidth={2}
                                        />
                                        <span>{planB?.loading ? "Szukam…" : "Pokaż Plan B"}</span>
                                      </button>
                                    )}
                                  </div>

                                  {planB && !planB.loading && (
                                    <div className="mt-2 space-y-1.5 border-t border-current/15 pt-2">
                                      <p className="text-[11px] font-bold text-foreground">
                                        Plan B z węzła {leg.board.name}:
                                      </p>
                                      {planB.error ? (
                                        <p className="text-[11px]">{planB.error}</p>
                                      ) : planB.items.length === 0 ? (
                                        <p className="text-[11px] text-(--text-secondary)">
                                          Brak kolejnych zapasowych odjazdów w najbliższych 90 min.
                                        </p>
                                      ) : (
                                        planB.items.map((alt) => (
                                          <div
                                            key={alt.journeyKey}
                                            className="flex items-center justify-between gap-2 rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2.5 py-1.5 text-xs text-foreground"
                                          >
                                            <div className="flex min-w-0 items-center gap-1.5">
                                              {alt.lines.map((l, i) => (
                                                <span
                                                  key={`${l.line}-${i}`}
                                                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${lineSolidBadgeClass(l.line, l.mode, l.onDemand)}`}
                                                >
                                                  {l.line}
                                                </span>
                                              ))}
                                              <span className="truncate text-[11px] text-(--text-secondary)">
                                                {formatStopPlatformLabel(alt.boardStopId)
                                                  ? `${formatStopPlatformLabel(alt.boardStopId)} · `
                                                  : ""}
                                                {alt.direction ?? "do celu"}
                                              </span>
                                            </div>
                                            <span className="shrink-0 font-bold tabular-nums">
                                              {alt.departureTime} → {alt.arrivalTime}
                                            </span>
                                          </div>
                                        ))
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}

                              <div className="grid grid-cols-[48px_1fr] gap-2.5">
                                <div className="flex flex-col justify-between text-xs font-bold text-foreground tabular-nums sm:text-sm">
                                  <div>
                                    <span>{toClock(leg.departureSeconds)}</span>
                                    {timeShifted && (
                                      <span className="block text-[10px] font-normal text-(--text-muted) line-through">
                                        {toClock(leg.scheduledDepartureSeconds)}
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-(--text-secondary)">{toClock(leg.arrivalSeconds)}</span>
                                </div>

                                <div
                                  className="min-w-0 border-l-2 pl-2.5"
                                  style={{ borderColor: `${accentHex}88` }}
                                >
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {leg.mode === "TRAIN" ? (
                                      <span
                                        className={`rounded-md px-1.5 py-0.5 text-xs font-bold tabular-nums ${lineSolidBadgeClass(leg.line, leg.mode, Boolean(leg.onDemand))}`}
                                      >
                                        {leg.line}
                                      </span>
                                    ) : (
                                      <Link
                                        href={`/linia/${encodeURIComponent(leg.line)}`}
                                        className={`rounded-md px-1.5 py-0.5 text-xs font-bold tabular-nums transition ${lineSolidBadgeClass(leg.line, leg.mode, Boolean(leg.onDemand))}`}
                                      >
                                        {leg.line}
                                      </Link>
                                    )}
                                    <span className="truncate text-xs font-semibold text-foreground sm:text-sm">
                                      {leg.direction ?? "kierunek w aktualizacji"}
                                    </span>
                                    {delayBadge && (
                                      <span
                                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                                          delayBadge.tone === "severe"
                                            ? "bg-(--danger-soft) text-(--danger-text)"
                                            : delayBadge.tone === "delayed"
                                              ? "bg-(--warn-soft) text-(--warn-text)"
                                              : delayBadge.tone === "early"
                                                ? "bg-(--info-soft) text-(--info-text)"
                                                : "bg-(--accent-soft) text-(--accent-text)"
                                        }`}
                                      >
                                        {delayBadge.text}
                                      </span>
                                    )}
                                  </div>

                                  <VehicleAmenities info={leg.vehicleInfo} compact />

                                  {leg.onDemand && (
                                    <div
                                      className={`mt-1.5 flex items-start gap-1.5 rounded-lg border px-2 py-1 text-[11px] ${
                                        leg.onDemand.tooLateToOrder
                                          ? "border-(--danger-border) bg-(--danger-soft) text-(--danger-text)"
                                          : "border-[#7C3AED]/35 bg-[#7C3AED]/12 text-[#C4B5FD] light:text-[#5B21B6]"
                                      }`}
                                    >
                                      <PhoneCall className="mt-0.5 size-3 shrink-0" strokeWidth={2} />
                                      {leg.onDemand.tooLateToOrder ? (
                                        <span>
                                          <strong>Na żądanie:</strong> mniej niż {leg.onDemand.leadMinutes} min do odjazdu.
                                        </span>
                                      ) : (
                                        <span>
                                          <strong>Na żądanie:</strong> zamów do{" "}
                                          <strong className="tabular-nums">{leg.onDemand.orderByTime}</strong> ·{" "}
                                          <a
                                            href={`tel:+48${leg.onDemand.phone.replace(/\s+/g, "")}`}
                                            className="font-bold underline tabular-nums"
                                          >
                                            {leg.onDemand.phone}
                                          </a>
                                        </span>
                                      )}
                                    </div>
                                  )}

                                  <div className="mt-1.5 flex items-end justify-between gap-2 text-xs text-(--text-secondary)">
                                    <div className="min-w-0 space-y-0.5 leading-snug">
                                      <p className="truncate">
                                        <Link
                                          href={`/przystanek/${encodeURIComponent(leg.board.externalId)}`}
                                          className="font-semibold text-foreground hover:text-(--accent-text) hover:underline"
                                        >
                                          {leg.board.name}
                                        </Link>{" "}
                                        {formatStopPlatformLabel(leg.board.externalId, leg.board.platformCode) && (
                                          <span className="font-mono text-[10px] text-(--text-muted)">
                                            ({formatStopPlatformLabel(leg.board.externalId, leg.board.platformCode)})
                                          </span>
                                        )}
                                      </p>
                                      <p className="truncate">
                                        <span className="mr-1 text-(--text-muted)">→</span>
                                        <Link
                                          href={`/przystanek/${encodeURIComponent(leg.alight.externalId)}`}
                                          className="font-medium text-foreground hover:text-(--accent-text) hover:underline"
                                        >
                                          {leg.alight.name}
                                        </Link>
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      aria-expanded={isLegExpanded}
                                      onClick={() => {
                                        triggerHaptic("selection");
                                        toggleLegStops(legKey);
                                      }}
                                      className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-(--border-subtle) bg-(--bg-elevated) px-1.5 py-0.5 text-[11px] font-semibold text-(--text-secondary) tabular-nums transition hover:border-(--border-strong) hover:text-foreground"
                                    >
                                      <span>
                                        {leg.stopsCount} {leg.mode === "TRAIN" ? "st." : "przyst."}
                                      </span>
                                      {isLegExpanded ? (
                                        <ChevronUp className="size-3" strokeWidth={2} />
                                      ) : (
                                        <ChevronDown className="size-3" strokeWidth={2} />
                                      )}
                                    </button>
                                  </div>

                                  {isLegExpanded && leg.stops && leg.stops.length > 0 && (
                                    <ol className="mt-2.5 space-y-1.5 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) p-2.5 text-xs">
                                      {leg.stops.map((stop, stopIdx) => {
                                        const isEdge = stopIdx === 0 || stopIdx === leg.stops!.length - 1;
                                        return (
                                          <li
                                            key={`${stop.externalId}-${stopIdx}`}
                                            className="flex items-center gap-2.5"
                                          >
                                            <span className="w-10 shrink-0 font-semibold text-(--text-secondary) tabular-nums">
                                              {stop.time}
                                            </span>
                                            <span
                                              className="size-2 shrink-0 rounded-full"
                                              style={
                                                isEdge
                                                  ? { backgroundColor: accentHex }
                                                  : {
                                                      backgroundColor: "var(--bg-elevated)",
                                                      border: `2px solid ${accentHex}`,
                                                    }
                                              }
                                              aria-hidden="true"
                                            />
                                            <Link
                                              href={`/przystanek/${encodeURIComponent(stop.externalId)}`}
                                              className={`min-w-0 truncate transition hover:text-(--accent-text) ${
                                                isEdge ? "font-bold text-foreground" : "text-(--text-secondary)"
                                              }`}
                                            >
                                              {stop.name}
                                            </Link>
                                            {isEdge && (
                                              <span className="shrink-0 font-mono text-[10px] text-(--text-muted)">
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
                          <div className="flex items-center gap-1.5 rounded-lg border border-(--border-subtle) bg-(--bg-elevated) px-2.5 py-1.5 text-[11px] text-(--text-secondary)">
                            <Footprints className="size-3.5 shrink-0 text-(--accent)" strokeWidth={2} />
                            <span className="truncate">
                              <strong className="text-foreground tabular-nums">
                                {toClock(lastLeg.arrivalSeconds)}
                              </strong>{" "}
                              Dojście {lastLeg.alight.walkMinutes} min
                              {lastLeg.alight.walkMeters > 0 ? ` (${lastLeg.alight.walkMeters} m)` : ""} →{" "}
                              <strong className="text-foreground tabular-nums">
                                {toClock(journey.totalArrivalSeconds)}
                              </strong>
                            </span>
                          </div>
                        )}

                        {/* Kontekstowe komunikaty ZDiTM wyłącznie dla linii/przystanków tej trasy */}
                        {journey.alerts.length > 0 && (
                          <div className="space-y-1 rounded-lg border border-(--warn-border) bg-(--warn-soft) px-2.5 py-1.5 text-[11px] text-(--warn-text)">
                            {journey.alerts.map((alert) => (
                              <p key={alert.id} className="flex items-start gap-1.5">
                                <AlertTriangle className="mt-0.5 size-3 shrink-0" strokeWidth={2} />
                                <span>
                                  <strong>{alert.effectLabel}:</strong> {alert.header}
                                </span>
                              </p>
                            ))}
                          </div>
                        )}

                        <div className="flex items-center justify-end border-t border-(--border-subtle) pt-2">
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic("light");
                              setSelectedModal({ journey, tab: "stops" });
                            }}
                            className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-(--accent-border) bg-(--accent-soft) px-3.5 text-xs font-bold text-(--accent-text) transition hover:bg-(--accent) hover:text-white sm:w-auto"
                          >
                            <span>Szczegóły i mapa</span>
                            <ArrowRight className="size-3.5" strokeWidth={2.2} />
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}

                {/* Przycisk na dole listy */}
                {(() => {
                  const isArriveDesc = data.timeType === "arrive" && !data.arriveMissed;
                  const bottomEdge: "earlier" | "later" = isArriveDesc ? "earlier" : "later";
                  const bottomDone = isArriveDesc ? noMoreEarlier : noMoreLater;
                  return (
                    <div className="flex justify-center pt-1">
                      {bottomDone ? (
                        <p className="py-1.5 text-xs text-(--text-muted)">
                          {isArriveDesc
                            ? "Brak wcześniejszych możliwych połączeń"
                            : "Brak kolejnych połączeń w najbliższych godzinach"}
                        </p>
                      ) : (
                        <button
                          type="button"
                          disabled={planning || loadingMore !== null}
                          onClick={() => void loadMore(bottomEdge)}
                          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-(--border-strong) bg-(--bg-card) px-6 text-xs font-bold text-foreground transition hover:border-(--accent-border) hover:text-(--accent-text) disabled:opacity-50 sm:w-auto"
                        >
                          {loadingMore === bottomEdge ? (
                            <Loader2 className="size-3.5 animate-spin" strokeWidth={2} />
                          ) : (
                            <ArrowDown className="size-3.5" strokeWidth={2} />
                          )}
                          <span>
                            {loadingMore === bottomEdge
                              ? "Szukam…"
                              : isArriveDesc
                                ? "Wcześniejsze przyjazdy (większy zapas)"
                                : data.timeType === "arrive"
                                  ? "Późniejsze przyjazdy"
                                  : "Późniejsze odjazdy"}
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
          destinationPoint={data.destination}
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

      {destMapPickerOpen && (
        <MapPointPickerModal
          title="Wskaż cel podróży na mapie"
          initialCoord={
            destination && typeof destination.latitude === "number" && typeof destination.longitude === "number"
              ? [destination.latitude, destination.longitude]
              : null
          }
          onClose={() => setDestMapPickerOpen(false)}
          onConfirm={(pt) => {
            handleSelectDestination({
              label: pt.label,
              subtitle: pt.subtitle,
              latitude: pt.latitude,
              longitude: pt.longitude,
              kind: "place",
            });
            setDestMapPickerOpen(false);
          }}
        />
      )}

      {pinningPlace && (
        <AddPinnedPlaceModal initialPlace={pinningPlace} onClose={() => setPinningPlace(null)} />
      )}
    </section>
  );
}
