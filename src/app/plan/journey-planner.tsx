"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  BookmarkCheck,
  Building2,
  CalendarCheck,
  CalendarClock,
  Check,
  ChevronRight,
  Clock,
  Footprints,
  Link2,
  List,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  PhoneCall,
  ShieldAlert,
  SlidersHorizontal,
  Star,
  Ticket,
  TrainFront,
  TramFront,
  Users,
  X,
  Zap,
} from "lucide-react";

import { DateTimePicker, type TimeType } from "@/components/date-time-picker";
import { JourneyDetailsModal } from "@/components/journey-details-modal";
import { JourneyRouteMap } from "@/components/journey-route-map";
import { MapPointPickerModal } from "@/components/map-point-picker-modal";
import {
  AddPinnedPlaceModal,
  PinnedPlacesBar,
  SaveCustomRouteModal,
} from "@/components/pinned-places-bar";
import { PlaceIconGlyph } from "@/components/route-style-pickers";
import { updatePlannerTrail } from "@/components/smart-back";
import { TicketAssistantModal } from "@/components/ticket-assistant-modal";
import { type VehicleInfoBadgeData } from "@/components/vehicle-amenities";
import {
  clearRecentPlaces,
  isRouteSaved,
  readFavoriteStops,
  readPinnedPlaces,
  readRecentPlaces,
  recordRecentPlace,
  subscribeFavoriteStops,
  subscribePinnedPlaces,
  subscribeSavedRoutes,
  type FavoriteStopItem,
  type PinnedPlaceItem,
  type RecentPlaceItem,
  type SavedRouteItem,
} from "@/lib/favorites";
import { currentWarsawSeconds, formatDepartureRelative, type RelativeDepartureBadge } from "@/lib/format";
import { lineSoftBadgeClass, lineSolidBadgeClass } from "@/lib/line-style";
import { triggerHaptic } from "@/lib/native-bridge";
import { classifyRailTrain, formatStopPlatformLabel, isRailStopId, parseRailHeadsign } from "@/lib/rail/config";
import {
  canStartActiveTripNow,
  isJourneyPlanned,
  journeyIdentityKey,
  readActiveTrip,
  removePlannedTrip,
  savePlannedTrip,
  startActiveTrip,
  subscribeActiveTrip,
  subscribePlannedTrips,
} from "@/lib/trip-tracker";
import { searchSzczecinPois } from "@/lib/zditm/szczecin-poi";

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
  isPoi?: boolean;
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

type CancelledTripInfo = {
  tripExternalId: string;
  line: string;
  mode: string;
  direction: string | null;
  stopName: string;
  departureTime: string;
  departureSeconds: number;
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
  cancelledTrips?: CancelledTripInfo[];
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
  if (delayMinutes >= 4) return { text: `+${delayMinutes} min`, tone: "severe" as const };
  if (delayMinutes > 0) return { text: `+${delayMinutes} min`, tone: "delayed" as const };
  if (delayMinutes < 0) return { text: `${delayMinutes} min`, tone: "early" as const };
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
  pinnedPlaces,
  favoriteStops,
  recentPlaces,
  onClearRecent,
  biasCoord,
  disabled = false,
}: {
  id: string;
  roleKind: "origin" | "destination";
  placeholder: string;
  value: Place | null;
  onChange: (place: Place | null) => void;
  onPinPlace: (place: Place) => void;
  onOpenMapPicker?: () => void;
  pinnedPlaces: PinnedPlaceItem[];
  favoriteStops: FavoriteStopItem[];
  recentPlaces: RecentPlaceItem[];
  onClearRecent: () => void;
  biasCoord?: [number, number] | null;
  disabled?: boolean;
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
  const biasLat = biasCoord?.[0] ?? null;
  const biasLon = biasCoord?.[1] ?? null;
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

  // Zdebouncowany geokoder miejsc (firmy/POI + adresy) dla całej aglomeracji ZDiTM (280 ms + AbortController!)
  useEffect(() => {
    if (trimmed.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearchingAddress(true);
      try {
        const biasQs =
          biasLat !== null && biasLon !== null
            ? `&lat=${biasLat.toFixed(5)}&lon=${biasLon.toFixed(5)}`
            : "";
        const response = await fetch(`/api/plan/geocode?q=${encodeURIComponent(trimmed)}${biasQs}`, {
          signal: controller.signal,
        });
        if (response.ok && !controller.signal.aborted) {
          const payload = (await response.json()) as {
            results?: { label: string; subtitle: string; latitude: number; longitude: number; isPoi?: boolean }[];
          };
          setAddressSuggestions(
            (payload.results ?? []).map((item) => ({
              label: item.label,
              subtitle: item.subtitle,
              latitude: item.latitude,
              longitude: item.longitude,
              isPoi: Boolean(item.isPoi) || undefined,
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
  }, [biasLat, biasLon, trimmed]);

  const isQuickMode = trimmed.length < 2;

  const uniquePinned = Array.from(
    new Map(favoriteStops.map((fav) => [fav.name.trim().toLowerCase(), fav])).values(),
  );
  const pinnedKeys = new Set(uniquePinned.map((fav) => fav.name.trim().toLowerCase()));
  const filteredRecent = recentPlaces.filter((item) => !pinnedKeys.has(item.label.trim().toLowerCase()));

  type DropdownItem = {
    key: string;
    kind: "poi" | "stop" | "rail" | "place" | "favorite" | "recent";
    label: string;
    subtitle: string;
    placeObj: Place;
    onPick: () => void;
  };

  const quickItems: DropdownItem[] = isQuickMode
    ? [
        ...uniquePinned.map((fav) => {
          const isRailFav = isRailStopId(fav.stopId);
          const platformLabel = formatStopPlatformLabel(fav.stopId);
          const placeObj: Place = {
            label: fav.name,
            stopName: fav.name,
            stopId: fav.stopId,
            kind: "stop",
            isRail: isRailFav,
          };
          return {
            key: `fav:${fav.stopId}`,
            kind: "favorite" as const,
            label: fav.name,
            subtitle: isRailFav
              ? platformLabel
                ? `Przypięta stacja PKP · ${platformLabel}`
                : "Przypięta stacja kolejowa"
              : platformLabel
                ? `Przypięty przystanek · ${platformLabel}`
                : "Przypięty przystanek",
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

  // Natychmiastowe (0 ms) popularne miejsca Szczecina (SCI, CH Galaxy, Kaskada, ZUT, US, TME, Arena, szpitale)
  const instantPois = !isQuickMode ? searchSzczecinPois(trimmed) : [];
  const poiLabelSet = new Set(instantPois.map((p) => p.label.toLowerCase()));

  // Zunifikowana dwuliniowa lista: przystanki ZDiTM/PKP zawsze na górze, potem popularne miejsca Szczecina i firmy/adresy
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
        ...instantPois.map((poi) => {
          const placeObj: Place = {
            label: poi.label,
            subtitle: poi.subtitle,
            latitude: poi.latitude,
            longitude: poi.longitude,
            kind: "place",
          };
          return {
            key: `poi:${poi.id}`,
            kind: "poi" as const,
            label: poi.label,
            subtitle: poi.subtitle,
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
        ...addressSuggestions
          .filter((place) => !poiLabelSet.has(place.label.toLowerCase()))
          .map((place, index) => ({
            key: `addr:${place.label}:${place.subtitle}:${index}`,
            kind: place.isPoi ? ("poi" as const) : ("place" as const),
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
  const dropdownOpen = open && !disabled;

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
          className={`flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-xl border border-(--accent-border) bg-(--bg-elevated) px-3 py-1.5 transition ${
            disabled ? "opacity-60" : ""
          }`}
        >
          <span
            className={`size-2 shrink-0 rounded-full ${
              roleKind === "origin" ? "bg-(--accent)" : "border-2 border-(--accent) bg-transparent"
            }`}
            aria-hidden="true"
          />
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              if (disabled) return;
              onChange(null);
              setQuery("");
              setStopSuggestions([]);
              setAddressSuggestions([]);
              setOpen(true);
              window.setTimeout(() => inputRef.current?.focus(), 0);
            }}
            className="min-w-0 flex-1 overflow-hidden text-left disabled:cursor-not-allowed"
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
            disabled={disabled}
            onClick={() => {
              if (disabled) return;
              onChange(null);
              setQuery("");
              setStopSuggestions([]);
              setAddressSuggestions([]);
              setOpen(true);
              window.setTimeout(() => inputRef.current?.focus(), 0);
            }}
            aria-label="Wyczyść pole"
            className="shrink-0 rounded-lg p-1 text-(--text-muted) transition hover:bg-(--bg-hover) hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
          >
            <X className="size-4" strokeWidth={2} />
          </button>
        </div>
      ) : (
        <div
          className={`flex h-11 w-full min-w-0 items-center gap-2 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 transition focus-within:border-(--accent) ${
            disabled ? "opacity-60" : ""
          }`}
        >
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
            disabled={disabled}
            aria-label={roleKind === "origin" ? "Skąd ruszasz" : "Dokąd jedziesz"}
            className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-(--text-muted) disabled:cursor-not-allowed sm:text-sm"
            value={query}
            onFocus={() => {
              if (!disabled) setOpen(true);
            }}
            onKeyDown={handleKeyDown}
            onChange={(event) => {
              if (disabled) return;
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
          {query && !disabled && (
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
              disabled={disabled}
              title="Użyj bieżącej lokalizacji GPS"
              onClick={useLocation}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2 text-[11px] font-semibold text-(--accent-text) transition hover:border-(--accent-border) disabled:cursor-not-allowed disabled:opacity-50"
            >
              <LocateFixed className="size-3.5" strokeWidth={2} />
              <span>GPS</span>
            </button>
          ) : (
            onOpenMapPicker && (
              <button
                type="button"
                disabled={disabled}
                title="Wskaż cel na mapie"
                aria-label="Wskaż cel na mapie"
                onClick={onOpenMapPicker}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2 text-[11px] font-semibold text-(--text-secondary) transition hover:border-(--border-strong) hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
              >
                <MapPin className="size-3.5" strokeWidth={2} />
                <span className="hidden sm:inline">Mapa</span>
              </button>
            )
          )}
        </div>
      )}

      {statusMessage && !dropdownOpen && <p className="mt-1 text-[11px] text-(--danger-text)">{statusMessage}</p>}

      {!value && dropdownOpen && (combinedItems.length > 0 || (isQuickMode && pinnedPlaces.length > 0) || trimmed.length >= 2 || statusMessage) && (
        <div className="absolute right-0 left-0 top-full z-30 mt-1.5 overflow-hidden rounded-xl border border-(--border-strong) bg-(--bg-card) shadow-2xl">
          {/* Spójne „Moje miejsca” (Dom, Szkoła, Siłka) jako kompaktowy rząd pigułek bez natłoku */}
          {isQuickMode && pinnedPlaces.length > 0 && (
            <div className="border-b border-(--border-subtle) bg-(--bg-elevated)/60 px-2.5 py-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {pinnedPlaces.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onChange(p.place);
                      setQuery("");
                      setOpen(false);
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2 py-1 text-[11px] font-semibold text-foreground transition hover:border-(--accent-border) hover:text-(--accent-text)"
                  >
                    <PlaceIconGlyph icon={p.icon} className="size-3 text-(--accent-text)" />
                    <span>{p.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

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
                        item.kind === "poi"
                          ? "bg-[#3B82F6]/16 text-[#60A5FA] light:bg-[#DBEAFE] light:text-[#1D4ED8]"
                          : item.kind === "rail"
                            ? "bg-[#EA580C]/16 text-[#FB923C] light:bg-[#FFEDD5] light:text-[#C2410C]"
                            : item.kind === "stop" || item.kind === "favorite"
                              ? "bg-(--accent-soft) text-(--accent-text)"
                              : "bg-(--bg-elevated) text-(--text-secondary)"
                      }`}
                    >
                      {item.kind === "favorite" ? (
                        <Star className="size-3.5" strokeWidth={2} />
                      ) : item.kind === "poi" ? (
                        <Building2 className="size-3.5" strokeWidth={1.9} />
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
                      <Bookmark className="size-3.5" strokeWidth={1.9} />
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
  const [draftStyle, setDraftStyle] = useState<TravelStyle>("optimal");
  const [draftFilters, setDraftFilters] = useState<RouteFilters>(DEFAULT_FILTERS);
  const [showMore, setShowMore] = useState(false);

  const [data, setData] = useState<PlanResponse | null>(null);
  const [error, setError] = useState("");
  const [planning, setPlanning] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [pinnedPlaces, setPinnedPlaces] = useState<PinnedPlaceItem[]>([]);
  const [favoriteStops, setFavoriteStops] = useState<FavoriteStopItem[]>([]);
  const [recentPlaces, setRecentPlaces] = useState<RecentPlaceItem[]>([]);
  const [selectedModal, setSelectedModal] = useState<{ journey: Journey; tab: "stops" | "map" } | null>(null);
  const [selectedDesktopIdx, setSelectedDesktopIdx] = useState(0);
  const [desktopTicketOpen, setDesktopTicketOpen] = useState(false);
  const [saveRouteModalOpen, setSaveRouteModalOpen] = useState(false);
  const [formCollapsedMobile, setFormCollapsedMobile] = useState(false);
  const [loadingMore, setLoadingMore] = useState<"earlier" | "later" | null>(null);
  const [noMoreEarlier, setNoMoreEarlier] = useState(false);
  const [noMoreLater, setNoMoreLater] = useState(false);
  const [listExpanded, setListExpanded] = useState(false);
  const [showCancelledList, setShowCancelledList] = useState(false);
  const [nowSec, setNowSec] = useState<number | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [destMapPickerOpen, setDestMapPickerOpen] = useState(false);
  const [pinningPlace, setPinningPlace] = useState<Place | null>(null);
  const [activePinnedId, setActivePinnedId] = useState<string | null>(null);
  const [cardPlanB, setCardPlanB] = useState<
    Record<string, { loading: boolean; items: PlanBAlternative[]; error?: string }>
  >({});

  const activeRequestRef = useRef<AbortController | null>(null);
  const userEditingMobileRef = useRef(false);
  const resultsRef = useRef<HTMLDivElement>(null);
  const filtersRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<HistoryItem[]>([]);
  const pendingTopAnchorRef = useRef<{ journeyKey: string; prevTop: number } | null>(null);

  // Po dopisaniu „Wcześniejszych odjazdów” nad aktualną listą zachowujemy kotwicę widoku:
  // nie przeskakujemy o godzinę na samą górę, tylko delikatnie odsłaniamy 1–2 najbliższe wcześniejsze kursy.
  useLayoutEffect(() => {
    const anchor = pendingTopAnchorRef.current;
    if (!anchor) return;
    pendingTopAnchorRef.current = null;
    const container = resultsRef.current;
    if (!container) return;
    const cards = container.querySelectorAll<HTMLElement>("[data-journey-key]");
    let matched: HTMLElement | null = null;
    for (const el of cards) {
      if (el.dataset.journeyKey === anchor.journeyKey) {
        matched = el;
        break;
      }
    }
    if (!matched) return;
    const newTop = matched.getBoundingClientRect().top;
    const delta = newTop - anchor.prevTop;
    if (delta > 16) {
      // Odsłoń ok. 1–2 karty bezpośrednio nad poprzednio pierwszą kartą (bez cofania do samego szczytu listy)
      const revealOffset = Math.min(delta, 185);
      const scrollAdjust = Math.max(0, delta - revealOffset);
      if (scrollAdjust > 0) {
        window.scrollBy({ top: scrollAdjust, left: 0, behavior: "instant" });
      }
    }
  }, [data?.journeys]);

  // Kliknięcie w logo „pasażer.” z dowolnego miejsca natychmiast czyści trasę i pokazuje czysty ekran startowy!
  useEffect(() => {
    const onReset = () => {
      activeRequestRef.current?.abort();
      setOrigin(null);
      setDestination(null);
      setData(null);
      setError("");
      setPlanning(false);
      setSelectedModal(null);
      setSelectedDesktopIdx(0);
      setFormCollapsedMobile(false);
      setActivePinnedId(null);
      setTravelStyle("optimal");
      setFilters(DEFAULT_FILTERS);
      setDate(toDate(0));
      setTime(toTime(0));
      setTimeType("depart");
      setIsLiveNow(true);
    };
    window.addEventListener("pasazer:reset-planner", onReset);
    return () => window.removeEventListener("pasazer:reset-planner", onReset);
  }, []);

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
        userEditingMobileRef.current = false;
        setFiltersOpen(false);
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
          setCardPlanB({});
          setSelectedModal(null);
          setSelectedDesktopIdx(0);
          setLoadingMore(null);
          setNoMoreEarlier(false);
          setNoMoreLater(false);
          setListExpanded(false);
          setShowCancelledList(false);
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
          if (autoCollapse && !userEditingMobileRef.current) {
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
      setPinnedPlaces(readPinnedPlaces());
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

        // Przy wejściu z zakładki Zapisane (`prefill=1`) tylko wstawiamy trasę do formularza,
        // żeby użytkownik mógł zmienić dzień/godzinę (np. Przyjazd na jutro) przed kliknięciem „Szukaj trasy”.
        if (params.get("prefill") !== "1") {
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
        }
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
    const unsubFav = subscribeFavoriteStops(() => setFavoriteStops(readFavoriteStops()));
    const unsubPin = subscribePinnedPlaces(() => setPinnedPlaces(readPinnedPlaces()));
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(clockInterval);
      unsubFav();
      unsubPin();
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
    if (place) {
      setRecentPlaces(recordRecentPlace(place));
      if (!destination) {
        // Automatycznie przenieś fokus na pole „Dokąd?” (bez przedwczesnego uruchamiania wyszukiwania!)
        requestAnimationFrame(() => {
          document.getElementById("planner-destination")?.focus();
        });
      }
    }
  };

  const handleSelectDestination = (place: Place | null) => {
    setDestination(place);
    setActivePinnedId(null);
    if (place) {
      setRecentPlaces(recordRecentPlace(place));
      if (!origin) {
        requestAnimationFrame(() => {
          document.getElementById("planner-origin")?.focus();
        });
      }
    }
  };

  const handleLaunchPinnedPlace = (item: PinnedPlaceItem) => {
    if (planning) return;
    setActivePinnedId(item.id);
    setDestination(item.place);
    setData(null);
    setFormCollapsedMobile(false);
    setError("");

    // Jeśli pole „Skąd” jest już sensownie wypełnione (inne niż cel), nie nadpisuj go ani nie uruchamiaj auto-szukania.
    if (origin && origin.label !== item.place.label) {
      return;
    }

    // Jeśli „Skąd” jest puste (lub takie samo jak cel), delikatnie podstaw GPS w tle — użytkownik sam wybierze godzinę i kliknie „Szukaj trasy”.
    if (origin && origin.label === item.place.label) {
      setOrigin(null);
    }
    if (typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setOrigin((prev) =>
            prev
              ? prev
              : {
                  label: "Moja lokalizacja",
                  latitude: pos.coords.latitude,
                  longitude: pos.coords.longitude,
                  kind: "location",
                },
          );
        },
        () => {
          // Brak GPS — użytkownik może wpisać przystanek startowy ręcznie
        },
        { enableHighAccuracy: true, timeout: 7_000, maximumAge: 60_000 },
      );
    }
  };

  const handleClearRecent = () => {
    clearRecentPlaces();
    setRecentPlaces([]);
  };

  const handleLaunchSavedRoute = (route: SavedRouteItem) => {
    if (planning) return;
    setActivePinnedId(null);
    setOrigin(route.origin);
    setDestination(route.destination);
    setData(null);
    setFormCollapsedMobile(false);
    setError("");
  };

  const [savedRouteTick, setSavedRouteTick] = useState(0);
  const [plannedTick, setPlannedTick] = useState(0);
  const [activeTripKey, setActiveTripKey] = useState<string | null>(null);
  useEffect(() => {
    const syncActive = () => {
      const active = readActiveTrip();
      setActiveTripKey(active ? journeyIdentityKey(active.journey) : null);
    };
    const t = window.setTimeout(syncActive, 0);
    const u1 = subscribeSavedRoutes(() => setSavedRouteTick((n) => n + 1));
    const u2 = subscribePlannedTrips(() => setPlannedTick((n) => n + 1));
    const u3 = subscribeActiveTrip(syncActive);
    return () => {
      window.clearTimeout(t);
      u1();
      u2();
      u3();
    };
  }, []);
  const canSaveCurrentRoute = Boolean(
    origin && destination && origin.kind !== "location" && destination.kind !== "location",
  );
  const currentRouteSaved =
    savedRouteTick >= 0 && canSaveCurrentRoute && origin && destination ? isRouteSaved(origin, destination) : false;

  const handleToggleSaveCurrentRoute = () => {
    if (!origin || !destination || !canSaveCurrentRoute) return;
    triggerHaptic("selection");
    setSaveRouteModalOpen(true);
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

  const openFiltersPopover = () => {
    if (planning) return;
    setDraftStyle(travelStyle);
    setDraftFilters(filters);
    setFiltersOpen(true);
  };

  const selectStyle = (next: TravelStyle, immediate = false) => {
    if (immediate) {
      setTravelStyle(next);
      const nextMore = next === "relaxed";
      setShowMore(nextMore);
      if (origin && destination && data) {
        void plan({ modeOverride: next, showMoreOverride: nextMore, remember: false, autoCollapse: false });
      }
      return;
    }
    setDraftStyle(next);
  };

  const updateDraftFilter = (key: keyof RouteFilters, value: boolean) => {
    setDraftFilters((prev) => {
      const next = { ...prev, [key]: value };
      // „Tylko tramwaje” i „Pociągi” wykluczają się wzajemnie
      if (key === "includeTrains" && value) next.tramsOnly = false;
      if (key === "tramsOnly" && value) next.includeTrains = false;
      return next;
    });
  };

  const applyFiltersAndClose = () => {
    setFiltersOpen(false);
    triggerHaptic("light");
    const nextMore = draftStyle === "relaxed";
    const changed =
      draftStyle !== travelStyle ||
      draftFilters.directOnly !== filters.directOnly ||
      draftFilters.tramsOnly !== filters.tramsOnly ||
      draftFilters.excludeFast !== filters.excludeFast ||
      draftFilters.includeTrains !== filters.includeTrains;
    setTravelStyle(draftStyle);
    setShowMore(nextMore);
    setFilters(draftFilters);
    if (changed && origin && destination && data) {
      void plan({
        modeOverride: draftStyle,
        showMoreOverride: nextMore,
        filtersOverride: draftFilters,
        remember: false,
        autoCollapse: false,
      });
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

      if (isTopEdge && resultsRef.current) {
        const cards = resultsRef.current.querySelectorAll<HTMLElement>("[data-journey-key]");
        for (const el of cards) {
          if (el.dataset.journeyKey === anchor.journeyKey) {
            pendingTopAnchorRef.current = {
              journeyKey: anchor.journeyKey,
              prevTop: el.getBoundingClientRect().top,
            };
            break;
          }
        }
      }

      setListExpanded(true);
      if (isTopEdge) {
        setSelectedDesktopIdx((idx) => idx + fresh.length);
      }
      setData((prev) => {
        if (!prev) return prev;
        const prevKeys = new Set(prev.journeys.map((j) => j.journeyKey));
        const uniqueFresh = fresh.filter((j) => !prevKeys.has(j.journeyKey));
        if (uniqueFresh.length === 0) return prev;
        const orderedFresh = isArriveDesc ? [...uniqueFresh].reverse() : uniqueFresh;
        const mergedCancelledMap = new Map<string, CancelledTripInfo>();
        for (const ct of [...(prev.cancelledTrips ?? []), ...(payload.cancelledTrips ?? [])]) {
          mergedCancelledMap.set(ct.tripExternalId, ct);
        }
        const mergedCancelled = [...mergedCancelledMap.values()].sort(
          (a, b) => a.departureSeconds - b.departureSeconds,
        );
        return {
          ...prev,
          realtimeFetchedAt: payload.realtimeFetchedAt ?? prev.realtimeFetchedAt,
          skippedCancelledCount: Math.max(prev.skippedCancelledCount, mergedCancelled.length),
          cancelledTrips: mergedCancelled,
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

  const desktopSelectedJourney =
    data && data.journeys.length > 0 ? (data.journeys[selectedDesktopIdx] ?? data.journeys[0]) : null;
  const hasDesktopSplit = Boolean(desktopSelectedJourney);
  // Gwarancja wyłączności: na mobile ZAWSZE widoczny jest ALBO zwarty pasek „Zmień”, ALBO pełny formularz (nigdy oba znikające naraz!)
  const isMobileFormCollapsed = Boolean(formCollapsedMobile && data && origin && destination);

  const cancelPlanning = () => {
    activeRequestRef.current?.abort();
    setPlanning(false);
    triggerHaptic("light");
  };

  const openMobileFormEditor = () => {
    userEditingMobileRef.current = true;
    // Jeśli w tle leciało wyszukiwanie, natychmiast je przerywamy, żeby spóźniona odpowiedź nie zamknęła formularza!
    if (planning) {
      activeRequestRef.current?.abort();
      setPlanning(false);
    }
    setFormCollapsedMobile(false);
  };

  const originCoordTuple: [number, number] | null =
    data && typeof data.origin.latitude === "number" && typeof data.origin.longitude === "number"
      ? [data.origin.latitude, data.origin.longitude]
      : null;
  const destCoordTuple: [number, number] | null =
    data && typeof data.destination.latitude === "number" && typeof data.destination.longitude === "number"
      ? [data.destination.latitude, data.destination.longitude]
      : null;

  return (
    <section
      className={
        hasDesktopSplit
          ? "min-w-0 lg:grid lg:grid-cols-[430px_minmax(0,1fr)] lg:items-start lg:gap-5"
          : "mx-auto min-w-0 max-w-2xl"
      }
    >
      <div className="min-w-0">
      {/* Pasek skrótów tras (z nazwą, ikoną i kolorem) + przypiętych miejsc */}
      <PinnedPlacesBar
        onLaunchToPinned={handleLaunchPinnedPlace}
        onLaunchSavedRoute={handleLaunchSavedRoute}
        activePinnedId={activePinnedId}
        disabled={planning}
      />

      {/* Zwarty 2-linijkowy pasek wybranej trasy na mobile po wyszukaniu */}
      {isMobileFormCollapsed && origin && destination && (
        <div className="mb-3 flex items-center justify-between gap-2.5 rounded-2xl border border-(--border-strong) bg-(--bg-card) px-3.5 py-2.5 md:hidden">
          <button
            type="button"
            onClick={openMobileFormEditor}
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
              disabled={planning}
              onClick={swapEndpoints}
              aria-label="Zamień kierunek"
              className="flex size-9 items-center justify-center rounded-xl border border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ArrowUpDown className="size-4" strokeWidth={2} />
            </button>
            <button
              type="button"
              onClick={openMobileFormEditor}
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
          isMobileFormCollapsed ? "hidden md:block" : "block"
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
            pinnedPlaces={pinnedPlaces}
            favoriteStops={favoriteStops}
            recentPlaces={recentPlaces}
            onClearRecent={handleClearRecent}
            disabled={planning}
          />

          <button
            type="button"
            disabled={planning}
            onClick={swapEndpoints}
            title="Zamień kierunek podróży"
            aria-label="Zamień początek z celem"
            className="mx-auto -my-3 z-10 flex size-8 items-center justify-center rounded-full border border-(--border-strong) bg-(--bg-card) text-(--text-secondary) transition hover:border-(--accent-border) hover:text-(--accent-text) disabled:cursor-not-allowed disabled:opacity-50 md:my-0 md:size-9"
          >
            <ArrowUpDown className="size-3.5" strokeWidth={2} />
          </button>

          <PlaceField
            id="planner-destination"
            roleKind="destination"
            placeholder="Dokąd? Przystanek, adres, firma lub miejsce…"
            value={destination}
            onChange={handleSelectDestination}
            onPinPlace={(p) => setPinningPlace(p)}
            onOpenMapPicker={() => setDestMapPickerOpen(true)}
            pinnedPlaces={pinnedPlaces}
            favoriteStops={favoriteStops}
            recentPlaces={recentPlaces}
            onClearRecent={handleClearRecent}
            biasCoord={
              origin && typeof origin.latitude === "number" && typeof origin.longitude === "number"
                ? [origin.latitude, origin.longitude]
                : null
            }
            disabled={planning}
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
            disabled={planning}
            onChange={handleDateTimeChange}
          />

          <div ref={filtersRef} className="relative shrink-0">
            <button
              type="button"
              disabled={planning}
              aria-expanded={filtersOpen && !planning}
              onClick={() => {
                if (planning) return;
                if (filtersOpen) setFiltersOpen(false);
                else openFiltersPopover();
              }}
              className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-55 ${
                (filtersOpen && !planning) || activeFiltersCount > 0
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

            {filtersOpen && !planning && (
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
                          draftStyle === opt.id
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
                    {draftStyle === "rush"
                      ? "Najszybsze okazje, dopuszcza przesiadki na styk (1–2 min)."
                      : draftStyle === "relaxed"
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
                      const active = draftFilters[item.key];
                      return (
                        <button
                          key={item.key}
                          type="button"
                          role="switch"
                          aria-checked={active}
                          onClick={() => updateDraftFilter(item.key, !active)}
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
                      aria-checked={draftFilters.includeTrains}
                      onClick={() => updateDraftFilter("includeTrains", !draftFilters.includeTrains)}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition ${
                        draftFilters.includeTrains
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
                          draftFilters.includeTrains ? "bg-[#EA580C]" : "bg-(--bg-hover)"
                        }`}
                      >
                        <span
                          className={`size-4 rounded-full bg-white transition-transform ${
                            draftFilters.includeTrains ? "translate-x-4" : "translate-x-0"
                          }`}
                        />
                      </span>
                    </button>
                  </div>

                  <div className="mt-3 flex items-center gap-2">
                    {(draftStyle !== "optimal" ||
                      draftFilters.directOnly ||
                      draftFilters.tramsOnly ||
                      draftFilters.excludeFast ||
                      draftFilters.includeTrains) && (
                      <button
                        type="button"
                        onClick={() => {
                          setDraftStyle("optimal");
                          setDraftFilters(DEFAULT_FILTERS);
                        }}
                        className="h-9 rounded-xl border border-(--border-subtle) px-3 text-xs font-semibold text-(--text-secondary) hover:text-foreground"
                      >
                        Wyczyść
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={applyFiltersAndClose}
                      className="flex h-9 flex-1 items-center justify-center rounded-xl bg-(--accent) text-xs font-bold text-white transition hover:bg-(--accent-hover)"
                    >
                      Zastosuj filtry
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Główny przycisk CTA + Anuluj podczas wyszukiwania */}
        <div className="mt-2.5 flex items-center gap-2">
          <button
            type="button"
            disabled={planning}
            onClick={() => {
              triggerHaptic("medium");
              void plan();
            }}
            className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-(--accent) px-5 text-sm font-bold text-white transition hover:bg-(--accent-hover) disabled:cursor-wait disabled:opacity-75"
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
          {planning && (
            <button
              type="button"
              onClick={cancelPlanning}
              className="inline-flex h-11 shrink-0 items-center gap-1 rounded-xl border border-(--border-strong) bg-(--bg-elevated) px-3.5 text-xs font-bold text-(--text-secondary) transition hover:border-(--danger-border) hover:text-(--danger-text)"
            >
              <X className="size-3.5" strokeWidth={2.2} />
              <span>Anuluj</span>
            </button>
          )}
        </div>
      </div>

      {/* Ostatnie trasy — kompaktowe pigułki (widoczne na desktopie lub gdy brak wyników) */}
      {history.length > 0 && (!data || !formCollapsedMobile) && (
        <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          <Clock className="size-3.5 shrink-0 text-(--text-muted)" strokeWidth={2} />
          {history.map((item, index) => (
            <button
              type="button"
              disabled={planning}
              key={`${item.origin.label}-${item.destination.label}-${index}`}
              onClick={() => {
                if (planning) return;
                triggerHaptic("light");
                setActivePinnedId(null);
                setOrigin(item.origin);
                setDestination(item.destination);
                setData(null);
                setFormCollapsedMobile(false);
                setError("");
              }}
              className="max-w-xs shrink-0 truncate rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2.5 py-1 text-[11px] font-medium text-(--text-secondary) transition hover:border-(--border-strong) hover:text-foreground"
            >
              {item.origin.label} → {item.destination.label}
            </button>
          ))}
        </div>
      )}

      {/* Wyróżniony baner nowej zakładki Pociągi na pustym ekranie startowym */}
      {!data && !planning && (
        <Link
          href="/pociagi"
          className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-[#EA580C]/30 bg-[#EA580C]/8 px-3.5 py-2.5 transition hover:border-[#EA580C]/55 hover:bg-[#EA580C]/12"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-[#EA580C] text-white">
              <TrainFront className="size-4" strokeWidth={2} />
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-foreground">
                Pociągi · Polregio · SKM · PKP Intercity
              </p>
              <p className="truncate text-[11px] text-(--text-secondary)">
                Dworce, perony i tory, mapa pociągów oraz trasy do Stargardu, Goleniowa i Gryfina
              </p>
            </div>
          </div>
          <ChevronRight className="size-4 shrink-0 text-[#FB923C]" strokeWidth={2.2} />
        </Link>
      )}

      {/* Natychmiastowe szkielety ładowania (zero wrażenia lagu przy kliknięciu) */}
      {planning && !data && (
        <div className="mt-4 space-y-2.5">
          {[0, 1, 2].map((s) => (
            <div
              key={s}
              className="animate-pulse rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="h-5 w-36 rounded-md bg-(--bg-elevated)" />
                <div className="h-4 w-20 rounded-md bg-(--bg-elevated)" />
              </div>
              <div className="mt-2.5 flex items-center gap-2">
                <div className="h-6 w-10 rounded-md bg-(--bg-elevated)" />
                <div className="h-4 w-32 rounded-md bg-(--bg-elevated)" />
              </div>
            </div>
          ))}
        </div>
      )}

      {error && (
        <p className="mt-3 flex items-center gap-2 rounded-xl border border-(--danger-border) bg-(--danger-soft) px-3.5 py-2.5 text-xs font-medium text-(--danger-text)">
          <AlertTriangle className="size-4 shrink-0" strokeWidth={2} />
          <span>{error}</span>
        </p>
      )}

      {/* Wyniki podróży — odchudzone, klikalne kafelki (poziomy przebieg przesiadek, zero natłoku!) */}
      {data && (
        <div ref={resultsRef} className="mt-3.5 scroll-mt-16 space-y-2.5">
          {/* Zwarty pasek statusu + subtelne akcje w rogu (Zapisz trasę, Alarm, Link) */}
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div className="min-w-0">
              <p className="truncate text-xs text-(--text-secondary) tabular-nums">
                {data.timeType === "arrive" ? (
                  <>
                    <strong className="text-foreground">Przyjazd na {data.time}</strong>
                    {data.date !== todayKey ? ` · ${data.date}` : ""}
                  </>
                ) : data.isToday ? (
                  data.realtimeAvailable ? (
                    `Live${fetchedClock ? ` · ${fetchedClock}` : ""}`
                  ) : (
                    "Rozkład jazdy"
                  )
                ) : (
                  `Rozkład · ${data.date} od ${data.time}`
                )}
                {data.mode !== "optimal" && (
                  <span className="ml-1.5 font-semibold text-(--accent-text)">
                    · {data.mode === "rush" ? "Szybko" : "Spokojnie"}
                  </span>
                )}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {data.skippedCancelledCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic("selection");
                    setShowCancelledList((prev) => !prev);
                  }}
                  title="Kliknij, aby zobaczyć, które kursy zostały odwołane"
                  className="inline-flex items-center gap-1 rounded-lg border border-(--danger-border) bg-(--danger-soft) px-2 py-1 text-[10px] font-bold text-(--danger-text) transition hover:brightness-110"
                >
                  <AlertTriangle className="size-3 shrink-0" strokeWidth={2.2} />
                  <span>
                    Pominięto odwołane ({data.cancelledTrips?.length || data.skippedCancelledCount})
                  </span>
                </button>
              )}
              {canSaveCurrentRoute && (
                <button
                  type="button"
                  onClick={handleToggleSaveCurrentRoute}
                  title="Zapisz trasę jako nazwany skrót z ikoną i kolorem"
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-semibold transition ${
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
                  <span className="hidden sm:inline">{currentRouteSaved ? "Zapisano" : "Zapisz"}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void copyShareLink()}
                title="Kopiuj link do tej trasy"
                aria-label="Kopiuj link do tej trasy"
                className="inline-flex size-8 items-center justify-center rounded-lg border border-(--border-subtle) bg-(--bg-card) text-(--text-secondary) transition hover:border-(--border-strong) hover:text-foreground"
              >
                {copiedLink ? (
                  <Check className="size-3.5 text-(--accent)" strokeWidth={2.2} />
                ) : (
                  <Link2 className="size-3.5" strokeWidth={2} />
                )}
              </button>
            </div>
          </div>

          {/* Rozwijana lista konkretnych odwołanych kursów pominiętych w wynikach */}
          {showCancelledList && data.skippedCancelledCount > 0 && (
            <div className="space-y-1.5 rounded-xl border border-(--danger-border) bg-(--danger-soft) px-3 py-2.5 text-xs text-(--danger-text)">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle className="size-3.5 shrink-0" strokeWidth={2.2} />
                  <span>Odwołane kursy pominięte w tym oknie (GTFS-RT):</span>
                </p>
                <button
                  type="button"
                  onClick={() => setShowCancelledList(false)}
                  aria-label="Zamknij listę odwołanych kursów"
                  className="rounded p-0.5 hover:bg-black/10"
                >
                  <X className="size-3.5" strokeWidth={2} />
                </button>
              </div>
              {data.cancelledTrips && data.cancelledTrips.length > 0 ? (
                <ul className="space-y-1">
                  {data.cancelledTrips.map((ct) => (
                    <li
                      key={ct.tripExternalId}
                      className="flex flex-wrap items-center gap-1.5 rounded-lg border border-(--danger-border)/50 bg-(--bg-card)/85 px-2.5 py-1.5 text-[11px] text-foreground"
                    >
                      <span className="rounded bg-zinc-500/80 px-1.5 py-px font-bold text-white line-through">
                        {ct.line}
                      </span>
                      <span className="font-bold tabular-nums line-through opacity-75">{ct.departureTime}</span>
                      {ct.stopName && (
                        <span className="text-(--text-secondary)">z {ct.stopName}</span>
                      )}
                      {ct.direction && (
                        <span className="truncate text-(--text-secondary)">→ {ct.direction}</span>
                      )}
                      <span className="ml-auto rounded bg-[#DC2626] px-1.5 py-px text-[9px] font-extrabold uppercase text-white">
                        ODWOŁANY
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11px] opacity-90">
                  Pominięto {data.skippedCancelledCount} odwołany kurs z komunikatu na żywo ZDiTM / PKP PLK.
                </p>
              )}
            </div>
          )}

          {/* Baner „Przyjazd na”: nie zdążysz + najszybsze możliwe po czasie */}
          {data.arriveMissed && data.journeys.length > 0 && (
            <div className="rounded-xl border border-(--warn-border) bg-(--warn-soft) px-3.5 py-2.5 text-xs text-(--warn-text)">
              <p className="flex items-center gap-1.5 font-bold">
                <Clock className="size-3.5 shrink-0" strokeWidth={2} />
                <span>
                  Nie zdążysz na {data.time} — najszybciej dotrzesz o{" "}
                  <span className="tabular-nums">{data.earliestPossibleArrivalTime}</span>
                  {typeof data.earliestLateByMinutes === "number" && data.earliestLateByMinutes > 0
                    ? ` (+${data.earliestLateByMinutes} min)`
                    : ""}
                </span>
              </p>
              {data.canMakeItInRush && data.mode !== "rush" && (
                <button
                  type="button"
                  onClick={() => selectStyle("rush", true)}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-[#D97706] px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-[#B45309]"
                >
                  <Zap className="size-3" strokeWidth={2} />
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

          {data.walkingOption && (
            <div className="flex items-center gap-2 rounded-xl border border-(--border-subtle) bg-(--bg-card) px-3 py-2 text-xs text-(--text-secondary)">
              <Footprints className="size-3.5 shrink-0 text-(--accent)" strokeWidth={2} />
              <span>
                <strong className="text-foreground">Pieszo:</strong> ok.{" "}
                <strong className="text-foreground tabular-nums">{data.walkingOption.minutes} min</strong> (
                <span className="tabular-nums">{data.walkingOption.meters} m</span>)
              </span>
            </div>
          )}

          <div
            className={`space-y-2 transition-opacity duration-150 ${
              planning ? "pointer-events-none opacity-55" : "opacity-100"
            }`}
          >
            {data.journeys.length === 0 ? (
              <div className="rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-4 text-xs text-(--text-secondary)">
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
                          <p className="py-0.5 text-[11px] text-(--text-muted)">
                            {isArriveDesc ? "Brak późniejszych połączeń" : "Brak wcześniejszych kursów"}
                          </p>
                        ) : (
                          <button
                            type="button"
                            disabled={planning || loadingMore !== null}
                            onClick={() => void loadMore(topEdge)}
                            className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-xl border border-(--border-subtle) bg-(--bg-card) px-3.5 text-xs font-semibold text-(--text-secondary) transition hover:border-(--border-strong) hover:text-foreground disabled:opacity-50"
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
                                  ? `Późniejsze (po ${data.time})`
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
                  const isLookback = typeof journey.earlierByMinutes === "number";
                  const relBadge = formatJourneyRelative(journey, todayKey, nowSec);
                  const isDeparted = relBadge?.state === "past";
                  const isSelectedOnDesktop = index === selectedDesktopIdx;
                  const isActiveCard = activeTripKey === journeyIdentityKey(journey);
                  const crossesMidnight = Boolean(
                    journey.departureDate && journey.arrivalDate && journey.arrivalDate !== journey.departureDate,
                  );
                  const journeyKey = `${journey.journeyKey}-${index}`;

                  // Rzeczywisty status punktualności na podstawie live GPS / PKP PLK (TYLKO dziś!)
                  const liveLeg = data.isToday
                    ? journey.legs.find((l) => l.realtimeApplied && l.delayMinutes !== null)
                    : undefined;
                  const punctuality = liveLeg ? formatDelayBadge(liveLeg.delayMinutes) : null;

                  // Czas odjazdu pojazdu -> przyjazdu pojazdu (klarownie, bez mylącego wyjścia z domu!)
                  const depClockSec = firstLeg ? firstLeg.departureSeconds : journey.totalDepartureSeconds;
                  const arrClockSec = lastLeg ? lastLeg.arrivalSeconds : journey.totalArrivalSeconds;
                  const rideMinutes = Math.max(1, Math.round((arrClockSec - depClockSec) / 60));

                  // Odliczanie „za X min” do odjazdu pierwszego pojazdu (gdy dziś w oknie <= 90 min)
                  const firstDepRelMin = (() => {
                    if (!data.isToday || nowSec === null || !todayKey || !firstLeg || isDeparted) return null;
                    const todayMs = Date.parse(`${todayKey}T00:00:00.000Z`);
                    const depDateMs = Date.parse(`${journey.departureDate}T00:00:00.000Z`);
                    if (Number.isNaN(todayMs) || Number.isNaN(depDateMs)) return null;
                    const dayOffset = Math.round((depDateMs - todayMs) / 86_400_000);
                    if (dayOffset < 0 || dayOffset > 1) return null;
                    const normDep = ((Math.round(firstLeg.departureSeconds) % 86_400) + 86_400) % 86_400;
                    const diffSec = normDep + dayOffset * 86_400 - nowSec;
                    if (diffSec < -30 || diffSec > 90 * 60) return null;
                    return Math.max(0, Math.round(diffSec / 60));
                  })();

                  const threatenedLegIdx = journey.legs.findIndex((l) => l.transferRisk === "threatened");
                  const threatenedKey = threatenedLegIdx > 0 ? `${journeyKey}-leg-${threatenedLegIdx}` : null;
                  const planB = threatenedKey ? cardPlanB[threatenedKey] : undefined;

                  return (
                    <article
                      key={journeyKey}
                      data-journey-key={journey.journeyKey}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        triggerHaptic("selection");
                        setSelectedDesktopIdx(index);
                        if (typeof window !== "undefined" && window.innerWidth < 1024) {
                          setSelectedModal({ journey, tab: "stops" });
                        }
                      }}
                      onDoubleClick={() => {
                        triggerHaptic("light");
                        setSelectedDesktopIdx(index);
                        setSelectedModal({ journey, tab: "stops" });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedDesktopIdx(index);
                          if (typeof window !== "undefined" && window.innerWidth < 1024) {
                            setSelectedModal({ journey, tab: "stops" });
                          }
                        }
                      }}
                      className={`cursor-pointer overflow-hidden rounded-2xl border px-3.5 py-3 transition active:scale-[0.99] ${
                        isSelectedOnDesktop
                          ? "border-(--accent) bg-(--bg-card) ring-1 ring-(--accent)/35 lg:bg-(--bg-elevated)"
                          : journey.hasTransferRisk
                            ? "border-(--danger-border) bg-(--bg-card) hover:bg-(--bg-elevated)"
                            : isDeparted || isLookback
                              ? "border-dashed border-(--border-strong) bg-(--bg-card) opacity-80 hover:opacity-100"
                              : "border-(--border-subtle) bg-(--bg-card) hover:border-(--border-strong) hover:bg-(--bg-elevated)/60"
                      }`}
                    >
                      {/* Wiersz 1: Godzina odjazdu -> przyjazdu + czas jazdy + punktualność live */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-baseline gap-2 tabular-nums">
                          <span className="text-lg font-bold tracking-tight text-foreground">
                            {toClock(depClockSec)}
                            <span className="mx-1 text-sm font-normal text-(--text-muted)">→</span>
                            {toClock(arrClockSec)}
                            {crossesMidnight && (
                              <span className="ml-0.5 align-top text-[10px] font-semibold text-(--text-muted)">+1</span>
                            )}
                          </span>
                          <span className="text-xs font-semibold text-(--text-secondary)">{rideMinutes} min</span>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {isActiveCard && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-(--accent) px-2 py-0.5 text-[11px] font-bold text-white">
                              <span className="size-1.5 rounded-full bg-white animate-pulse" />
                              <span>Jedziesz</span>
                            </span>
                          )}
                          {punctuality && (
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                                punctuality.tone === "severe"
                                  ? "bg-(--danger-soft) text-(--danger-text)"
                                  : punctuality.tone === "delayed"
                                    ? "bg-(--warn-soft) text-(--warn-text)"
                                    : punctuality.tone === "early"
                                      ? "bg-[#3B82F6]/16 text-[#60A5FA] light:bg-[#DBEAFE] light:text-[#1D4ED8]"
                                      : "bg-(--accent-soft) text-(--accent-text)"
                              }`}
                            >
                              {punctuality.text}
                            </span>
                          )}
                          {firstDepRelMin !== null && (
                            <span className="text-[11px] font-semibold text-(--accent-text) tabular-nums">
                              {firstDepRelMin === 0 ? "teraz" : `za ${firstDepRelMin} min`}
                            </span>
                          )}
                          {isDeparted && relBadge && (
                            <span className="text-[11px] font-medium text-(--text-muted) tabular-nums">
                              {relBadge.label}
                            </span>
                          )}
                          <ChevronRight className="size-4 text-(--text-muted) lg:hidden" strokeWidth={2} />
                        </div>
                      </div>

                      {/* Wiersz 2: Poziomy łańcuch linii i przesiadek (każda linia podana RAZ!) */}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                        {firstLeg && firstLeg.board.walkMinutes > 0 && (
                          <>
                            <span
                              title={`Dojście na przystanek ${firstLeg.board.name}: ${firstLeg.board.walkMinutes} min`}
                              className="inline-flex items-center gap-0.5 rounded-md bg-(--bg-elevated) px-1.5 py-0.5 text-[11px] font-semibold text-(--text-secondary) tabular-nums"
                            >
                              <Footprints className="size-3 text-(--text-muted)" strokeWidth={2} />
                              <span>{firstLeg.board.walkMinutes}m</span>
                            </span>
                            <span className="text-(--text-muted)">›</span>
                          </>
                        )}

                        {journey.legs.map((leg, legIndex) => (
                          <span
                            key={`${leg.tripExternalId}-${legIndex}`}
                            className="inline-flex max-w-full items-center gap-1.5"
                          >
                            {legIndex > 0 && (
                              <span
                                title={`Przesiadka ${leg.transferWaitMinutes ?? 0} min${leg.transferWalkMinutes ? ` (przejście ${leg.transferWalkMinutes} min)` : ""}`}
                                className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                                  leg.transferRisk === "threatened"
                                    ? "bg-(--danger-soft) text-(--danger-text)"
                                    : leg.tightTransfer
                                      ? "bg-(--warn-soft) text-(--warn-text)"
                                      : "bg-(--bg-elevated) text-(--text-muted)"
                                }`}
                              >
                                {leg.transferWalkMinutes ? (
                                  <>
                                    <Footprints className="size-2.5" strokeWidth={2} />
                                    <span>{leg.transferWalkMinutes}m</span>
                                  </>
                                ) : (
                                  <span>›</span>
                                )}
                                <span className="opacity-75">· {leg.transferWaitMinutes ?? 0}m</span>
                              </span>
                            )}

                            {(() => {
                              const isTrainLeg = leg.mode === "TRAIN";
                              const parsedTrain = isTrainLeg ? parseRailHeadsign(leg.direction) : null;
                              const trainMeta = isTrainLeg
                                ? classifyRailTrain(
                                    leg.line,
                                    leg.direction,
                                    leg.stops?.map((s) => s.name),
                                  )
                                : null;
                              return (
                                <>
                                  <span
                                    style={trainMeta ? { backgroundColor: trainMeta.colorHex } : undefined}
                                    className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-xs font-bold tabular-nums ${
                                      trainMeta
                                        ? "text-white"
                                        : lineSolidBadgeClass(leg.line, leg.mode, Boolean(leg.onDemand))
                                    }`}
                                  >
                                    {leg.onDemand && <PhoneCall className="size-3" strokeWidth={2.2} />}
                                    {leg.line}
                                  </span>
                                  {parsedTrain?.trainCode && (
                                    <span className="shrink-0 rounded border border-(--border-strong) bg-(--bg-elevated) px-1 py-px font-mono text-[10px] font-bold text-foreground tabular-nums">
                                      {parsedTrain.trainCode}
                                    </span>
                                  )}
                                  {journey.legs.length === 1 && (parsedTrain?.destination || leg.direction) && (
                                    <span className="truncate text-xs font-medium text-(--text-secondary)">
                                      {parsedTrain?.destination ?? leg.direction}
                                    </span>
                                  )}
                                </>
                              );
                            })()}
                          </span>
                        ))}

                        {lastLeg && lastLeg.alight.walkMinutes > 0 && (
                          <>
                            <span className="text-(--text-muted)">›</span>
                            <span
                              title={`Dojście do celu: ${lastLeg.alight.walkMinutes} min`}
                              className="inline-flex items-center gap-0.5 rounded-md bg-(--bg-elevated) px-1.5 py-0.5 text-[11px] font-semibold text-(--text-secondary) tabular-nums"
                            >
                              <Footprints className="size-3 text-(--text-muted)" strokeWidth={2} />
                              <span>{lastLeg.alight.walkMinutes}m</span>
                            </span>
                          </>
                        )}
                      </div>

                      {/* Wiersz 3: tylko istotne szczegóły (gdzie przesiadka / alert / Plan B / zatłoczenie) */}
                      {(journey.hasTransferRisk ||
                        journey.alerts.length > 0 ||
                        journey.bunchingNote ||
                        journey.legs.length > 1) && (
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-(--text-secondary)">
                          <span className="truncate">
                            {journey.legs.length > 1
                              ? `Przesiadka: ${journey.legs
                                  .slice(1)
                                  .map((l) => l.board.name)
                                  .join(" · ")}`
                              : null}
                          </span>
                          <div className="flex flex-wrap items-center gap-1">
                            {journey.hasTransferRisk && threatenedKey && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void loadPlanBForCard(
                                    threatenedKey,
                                    journey,
                                    threatenedLegIdx,
                                    journey.legs[threatenedLegIdx],
                                  );
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-(--danger-border) bg-(--danger-soft) px-2 py-0.5 text-[10px] font-bold text-(--danger-text)"
                              >
                                <ShieldAlert className="size-3" strokeWidth={2} />
                                <span>{planB?.loading ? "Szukam Plan B…" : "Przesiadka zagrożona · Plan B"}</span>
                              </button>
                            )}
                            {journey.alerts.length > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-(--warn-soft) px-1.5 py-0.5 text-[10px] font-semibold text-(--warn-text)">
                                <AlertTriangle className="size-3" strokeWidth={2} />
                                <span>Utrudnienie</span>
                              </span>
                            )}
                            {journey.bunchingNote && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-(--accent-soft) px-1.5 py-0.5 text-[10px] font-semibold text-(--accent-text)">
                                <Users className="size-3" strokeWidth={2} />
                                <span>Mniej tłoczny za chwilę</span>
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {planB && !planB.loading && planB.items.length > 0 && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="mt-2 space-y-1 border-t border-(--border-subtle) pt-2 text-[11px]"
                        >
                          <p className="font-bold text-foreground">Alternatywa (Plan B):</p>
                          {planB.items.map((alt) => {
                            const hasTrainAlt = alt.lines.some((l) => l.mode === "TRAIN");
                            const parsedAlt = hasTrainAlt ? parseRailHeadsign(alt.direction) : null;
                            return (
                              <div
                                key={alt.journeyKey}
                                className="flex items-center justify-between gap-2 rounded-lg bg-(--bg-elevated) px-2 py-1"
                              >
                                <span className="flex items-center gap-1 truncate">
                                  {alt.lines.map((l, i) => {
                                    const trainMeta =
                                      l.mode === "TRAIN" ? classifyRailTrain(l.line, alt.direction) : null;
                                    return (
                                      <span
                                        key={`${l.line}-${i}`}
                                        style={trainMeta ? { backgroundColor: trainMeta.colorHex } : undefined}
                                        className={`rounded px-1.5 py-px text-[10px] font-bold ${
                                          trainMeta ? "text-white" : lineSoftBadgeClass(l.line, l.mode, l.onDemand)
                                        }`}
                                      >
                                        {l.line}
                                      </span>
                                    );
                                  })}
                                  <span className="truncate text-(--text-secondary)">
                                    {parsedAlt ? parsedAlt.destination : (alt.direction ?? "do celu")}
                                  </span>
                                </span>
                                <span className="shrink-0 font-bold text-foreground tabular-nums">
                                  {alt.departureTime} → {alt.arrivalTime}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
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
                        <p className="py-1 text-[11px] text-(--text-muted)">
                          {isArriveDesc ? "Brak wcześniejszych połączeń" : "Brak kolejnych połączeń"}
                        </p>
                      ) : (
                        <button
                          type="button"
                          disabled={planning || loadingMore !== null}
                          onClick={() => void loadMore(bottomEdge)}
                          className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-(--border-strong) bg-(--bg-card) px-5 text-xs font-bold text-foreground transition hover:border-(--accent-border) hover:text-(--accent-text) disabled:opacity-50"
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
                                ? "Wcześniejsze przyjazdy"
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
      </div>

      {/* PRAWA KOLUMNA NA DESKTOPIE (lg+): stała interaktywna mapa wybranej trasy jak w Jakdojade! */}
      {hasDesktopSplit && desktopSelectedJourney && data && (
        <aside className="sticky top-18 hidden h-[calc(100vh-5.5rem)] min-h-120 flex-col overflow-hidden rounded-2xl border border-(--border-strong) bg-(--bg-card) lg:flex">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--border-subtle) bg-(--bg-elevated) px-3.5 py-2.5">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-bold text-foreground tabular-nums">
                <span>
                  {toClock(desktopSelectedJourney.legs[0]?.departureSeconds ?? desktopSelectedJourney.totalDepartureSeconds)}{" "}
                  →{" "}
                  {toClock(
                    desktopSelectedJourney.legs[desktopSelectedJourney.legs.length - 1]?.arrivalSeconds ??
                      desktopSelectedJourney.totalArrivalSeconds,
                  )}
                </span>
                <span className="rounded-md bg-(--bg-card) px-1.5 py-0.5 text-xs font-semibold text-(--text-secondary)">
                  {desktopSelectedJourney.totalDurationMinutes} min
                </span>
              </p>
              <p className="truncate text-[11px] text-(--text-secondary)">
                {data.origin.label} → {data.destination.label}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {(() => {
                const deskKey = journeyIdentityKey(desktopSelectedJourney);
                const isActiveDesk = activeTripKey === deskKey;
                const elig = canStartActiveTripNow(desktopSelectedJourney);
                const planned = plannedTick >= 0 && isJourneyPlanned(desktopSelectedJourney);
                if (isActiveDesk) {
                  return (
                    <button
                      type="button"
                      onClick={() => setSelectedModal({ journey: desktopSelectedJourney, tab: "stops" })}
                      title="Ta trasa jest aktywnie śledzona (kliknij, aby zobaczyć szczegóły lub zakończyć)"
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-(--accent) bg-(--accent) px-2.5 text-xs font-bold text-white transition hover:bg-(--accent-hover)"
                    >
                      <span className="size-2 rounded-full bg-white animate-pulse" />
                      <span>Jedziesz</span>
                    </button>
                  );
                }
                if (elig.allowed) {
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        const res = startActiveTrip({
                          originLabel: data.origin.label,
                          destinationLabel: data.destination.label,
                          originPoint: data.origin,
                          destinationPoint: data.destination,
                          mode: data.mode,
                          journey: desktopSelectedJourney,
                        });
                        triggerHaptic(res.ok ? "success" : "warning");
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-(--accent-border) bg-(--accent-soft) px-2.5 text-xs font-bold text-(--accent-text) transition hover:bg-(--accent) hover:text-white"
                    >
                      <Navigation className="size-3.5" strokeWidth={2.2} />
                      <span>{elig.inProgress ? "Śledź" : "Jedź"}</span>
                    </button>
                  );
                }
                if (elig.reason === "too-early") {
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        if (planned) {
                          removePlannedTrip(deskKey);
                          triggerHaptic("light");
                        } else {
                          savePlannedTrip({
                            originLabel: data.origin.label,
                            destinationLabel: data.destination.label,
                            originPoint: data.origin,
                            destinationPoint: data.destination,
                            mode: data.mode,
                            journey: desktopSelectedJourney,
                          });
                          triggerHaptic("success");
                        }
                      }}
                      className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-bold transition ${
                        planned
                          ? "border-(--accent) bg-(--accent) text-white"
                          : "border-(--accent-border) bg-(--accent-soft) text-(--accent-text) hover:bg-(--accent) hover:text-white"
                      }`}
                    >
                      {planned ? (
                        <CalendarCheck className="size-3.5" strokeWidth={2.2} />
                      ) : (
                        <CalendarClock className="size-3.5" strokeWidth={2.2} />
                      )}
                      <span>{planned ? "Zaplanowano" : "Zaplanuj"}</span>
                    </button>
                  );
                }
                return null;
              })()}
              <button
                type="button"
                onClick={() => setDesktopTicketOpen(true)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-(--border-strong) bg-(--bg-card) px-2.5 text-xs font-semibold text-foreground transition hover:border-(--accent-border)"
              >
                <Ticket className="size-3.5 text-(--accent)" strokeWidth={2} />
                <span>Bilet</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedModal({ journey: desktopSelectedJourney, tab: "stops" })}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-(--border-strong) bg-(--bg-card) px-2.5 text-xs font-semibold text-foreground transition hover:border-(--accent-border)"
              >
                <List className="size-3.5" strokeWidth={2} />
                <span>Przystanki</span>
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1 p-2.5">
            <JourneyRouteMap
              journey={desktopSelectedJourney}
              originCoord={originCoordTuple}
              destCoord={destCoordTuple}
              originLabel={data.origin.label}
              destinationLabel={data.destination.label}
              fillHeight
            />
          </div>
        </aside>
      )}

      {selectedModal && data && (
        <JourneyDetailsModal
          journey={selectedModal.journey}
          originLabel={data.origin.label}
          destinationLabel={data.destination.label}
          originPoint={data.origin}
          destinationPoint={data.destination}
          originCoord={originCoordTuple}
          destCoord={destCoordTuple}
          initialTab={selectedModal.tab}
          mode={data.mode}
          onClose={() => setSelectedModal(null)}
        />
      )}

      {desktopTicketOpen && desktopSelectedJourney && (
        <TicketAssistantModal
          legs={desktopSelectedJourney.legs}
          onClose={() => setDesktopTicketOpen(false)}
        />
      )}

      {saveRouteModalOpen && origin && destination && (
        <SaveCustomRouteModal
          origin={origin}
          destination={destination}
          onClose={() => setSaveRouteModalOpen(false)}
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
