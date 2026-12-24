"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Building,
  ChevronRight,
  Clock,
  Loader2,
  Map as MapIcon,
  Search,
  TrainFront,
  X,
} from "lucide-react";

import { DateTimePicker, type TimeType } from "@/components/date-time-picker";
import { JourneyDetailsModal, type DetailJourney } from "@/components/journey-details-modal";
import { SegmentedPillControl } from "@/components/ui-craft";
import { currentWarsawSeconds, formatCountdownSeconds, normalizeSearchText } from "@/lib/format";
import { lineSolidBadgeClass } from "@/lib/line-style";
import { triggerHaptic } from "@/lib/native-bridge";
import { classifyRailTrain, formatStopPlatformLabel, parseRailHeadsign } from "@/lib/rail/config";
import { RailMap, type RailStationSummary } from "./rail-map";

type RailTab = "search" | "stations" | "map";

type CancelledRailTrip = {
  tripExternalId: string;
  line: string;
  mode: string;
  direction: string | null;
  stopName: string;
  departureTime: string;
  departureSeconds: number;
};

type StationDeparture = {
  platformId?: string;
  platformCode?: string | null;
  scheduledTime: string;
  actualTime: string | null;
  effectiveSeconds: number;
  isNextDay?: boolean;
  delayMinutes: number | null;
  cancelled: boolean;
  line: string;
  mode: string;
  headsign: string | null;
  tripId: string;
};

type StationBoardResponse = {
  stop: { name: string };
  platforms?: { externalId: string; platformCode?: string | null }[];
  departures: StationDeparture[];
  realtimeAvailable: boolean;
  realtimeFetchedAt: string | null;
};

const POPULAR_CORRIDORS = [
  { from: "Szczecin Główny", to: "Stargard", label: "Szczecin → Stargard" },
  { from: "Szczecin Główny", to: "Goleniów", label: "Szczecin → Goleniów" },
  { from: "Szczecin Główny", to: "Gryfino", label: "Szczecin → Gryfino" },
  { from: "Szczecin Główny", to: "Nowogard", label: "Szczecin → Nowogard" },
  { from: "Szczecin Główny", to: "Świnoujście", label: "Szczecin → Świnoujście" },
  { from: "Szczecin Główny", to: "Kołobrzeg", label: "Szczecin → Kołobrzeg" },
];

const QUICK_STATIONS = [
  "Szczecin Główny",
  "Szczecin Dąbie",
  "Stargard",
  "Goleniów",
  "Gryfino",
  "Nowogard",
  "Świnoujście",
];

const toDate = (offsetDays = 0) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const val = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  return new Date(Date.UTC(val("year"), val("month") - 1, val("day") + offsetDays)).toISOString().slice(0, 10);
};

const toTime = () =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Warsaw",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date());

const toClock = (seconds: number) => {
  const norm = ((Math.round(seconds) % 86_400) + 86_400) % 86_400;
  return `${String(Math.floor(norm / 3600)).padStart(2, "0")}:${String(Math.floor((norm % 3600) / 60)).padStart(2, "0")}`;
};

const formatShortDate = (dateKey: string): string => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat("pl-PL", {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(Date.UTC(y, m - 1, d, 12, 0, 0)));
};

const journeyFallbackKey = (j: DetailJourney): string =>
  j.journeyKey ??
  `${j.departureDate ?? j.serviceDate ?? ""}:${j.totalDepartureSeconds}:${j.legs.map((l) => l.tripExternalId).join("->")}`;

type RailSearchMeta = {
  from: string;
  to: string;
  date: string;
  time: string;
  timeType: TimeType;
  directOnly: boolean;
  arriveMissed: boolean;
};

function StationPickerInput({
  label,
  value,
  stations,
  disabled = false,
  onSelect,
}: {
  label: string;
  value: string;
  stations: RailStationSummary[];
  disabled?: boolean;
  onSelect: (stationName: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const committedRef = useRef(false);
  const blurTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
    };
  }, []);

  const isOpen = open && !disabled;
  const displayValue = isOpen ? query : value;

  const filtered = useMemo(() => {
    const q = normalizeSearchText(displayValue);
    if (!q) return stations.slice(0, 10);
    const tokens = q.split(/\s+/).filter(Boolean);
    return stations
      .filter((s) => {
        const norm = normalizeSearchText(s.name);
        return tokens.every((tok) => norm.includes(tok));
      })
      .sort((a, b) => {
        const na = normalizeSearchText(a.name);
        const nb = normalizeSearchText(b.name);
        const ra = na === q ? 0 : na.startsWith(q) ? 1 : 2;
        const rb = nb === q ? 0 : nb.startsWith(q) ? 1 : 2;
        return ra - rb;
      })
      .slice(0, 8);
  }, [displayValue, stations]);

  const commitTypedStation = () => {
    const q = normalizeSearchText(query);
    if (!q) {
      onSelect("");
      setQuery("");
      return;
    }
    const exact = stations.find((s) => normalizeSearchText(s.name) === q);
    const picked = exact ?? filtered[0];
    if (picked) {
      onSelect(picked.name);
      setQuery(picked.name);
    } else if (query.trim()) {
      onSelect(query.trim());
    }
  };

  return (
    <div className="relative">
      <div
        className={`flex items-center gap-2 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 py-2 focus-within:border-[#EA580C] ${
          disabled ? "opacity-60" : ""
        }`}
      >
        <TrainFront className="size-4 shrink-0 text-[#EA580C]" strokeWidth={2} />
        <input
          ref={inputRef}
          type="text"
          disabled={disabled}
          value={displayValue}
          placeholder={label}
          onFocus={() => {
            if (disabled) return;
            if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
            committedRef.current = false;
            setQuery(value);
            setOpen(true);
          }}
          onBlur={() => {
            if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
            blurTimerRef.current = window.setTimeout(() => {
              if (!committedRef.current) {
                commitTypedStation();
              }
              setOpen(false);
            }, 160);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              committedRef.current = true;
              commitTypedStation();
              setOpen(false);
            } else if (e.key === "Escape") {
              committedRef.current = true;
              setOpen(false);
            }
          }}
          onChange={(e) => {
            if (disabled) return;
            committedRef.current = false;
            setQuery(e.target.value);
            if (!e.target.value.trim()) onSelect("");
            setOpen(true);
          }}
          className="min-w-0 flex-1 bg-transparent text-sm font-medium text-foreground outline-none placeholder:text-(--text-muted) disabled:cursor-not-allowed"
        />
        {displayValue.trim().length > 0 && !disabled && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
              committedRef.current = true;
              setQuery("");
              onSelect("");
              setOpen(true);
              triggerHaptic("light");
              inputRef.current?.focus();
            }}
            aria-label={`Wyczyść pole: ${label}`}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-(--text-muted) transition hover:bg-(--bg-hover) hover:text-foreground"
          >
            <X className="size-3.5" strokeWidth={2.2} />
          </button>
        )}
      </div>
      {isOpen && filtered.length > 0 && (
        <ul className="absolute inset-x-0 top-full z-30 mt-1 max-h-56 divide-y divide-(--border-subtle) overflow-y-auto rounded-xl border border-(--border-strong) bg-(--bg-card) shadow-xl">
          {filtered.map((s) => (
            <li key={s.name}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  committedRef.current = true;
                  onSelect(s.name);
                  setQuery(s.name);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition hover:bg-(--bg-elevated)"
              >
                <span className="font-semibold text-foreground">{s.name}</span>
                <span className="text-[10px] text-(--text-muted)">Stacja PKP</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function RailHub() {
  const [tab, setTab] = useState<RailTab>("search");
  const [stations, setStations] = useState<RailStationSummary[]>([]);

  // Wyszukiwarka połączeń kolejowych (domyślnie puste pola — użytkownik wpisuje stację albo wybiera szybki korytarz)
  const [fromStation, setFromStation] = useState("");
  const [toStation, setToStation] = useState("");
  const [todayKey, setTodayKey] = useState("");
  const [tomorrowKey, setTomorrowKey] = useState("");
  const [dayAfterKey, setDayAfterKey] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [timeType, setTimeType] = useState<TimeType>("depart");
  const [isLiveNow, setIsLiveNow] = useState(true);
  const [directOnly, setDirectOnly] = useState(false);
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState<"earlier" | "later" | null>(null);
  const [noMoreEarlier, setNoMoreEarlier] = useState(false);
  const [noMoreLater, setNoMoreLater] = useState(false);
  const [searchMeta, setSearchMeta] = useState<RailSearchMeta | null>(null);
  const [journeys, setJourneys] = useState<DetailJourney[]>([]);
  const [cancelledTrains, setCancelledTrains] = useState<CancelledRailTrip[]>([]);
  const [showCancelledList, setShowCancelledList] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [hasSearched, setHasSearched] = useState(false);
  const [selectedJourney, setSelectedJourney] = useState<DetailJourney | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  // Tablica Dworców
  const [selectedStation, setSelectedStation] = useState<RailStationSummary | null>(null);
  const [stationSearch, setStationSearch] = useState("");
  const [stationPickerOpen, setStationPickerOpen] = useState(false);
  const stationPickerRef = useRef<HTMLDivElement>(null);
  const stationInputRef = useRef<HTMLInputElement>(null);
  const [board, setBoard] = useState<StationBoardResponse | null>(null);
  const [boardError, setBoardError] = useState("");
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [carrierFilter, setCarrierFilter] = useState<"all" | "pr" | "ic" | "de">("all");
  const [directionFilter, setDirectionFilter] = useState("");
  const [nowSec, setNowSec] = useState<number | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      const t0 = toDate(0);
      setTodayKey(t0);
      setTomorrowKey(toDate(1));
      setDayAfterKey(toDate(2));
      setDate(t0);
      setTime(toTime());
      setNowSec(currentWarsawSeconds());
    }, 0);
    const clock = window.setInterval(() => setNowSec(currentWarsawSeconds()), 15_000);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(clock);
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function loadStations() {
      try {
        const res = await fetch("/api/rail/stations");
        if (!res.ok) return;
        const json = (await res.json()) as { stations?: RailStationSummary[] };
        if (active && json.stations?.length) {
          setStations(json.stations);
          setSelectedStation((prev) => prev ?? json.stations![0]);
        }
      } catch {
        // Ignoruj
      }
    }
    void loadStations();
    return () => {
      active = false;
    };
  }, []);

  const searchRail = useCallback(
    async (
      overrideFrom?: string,
      overrideTo?: string,
      timeOverride?: { date: string; time: string; timeType: TimeType; isLiveNow: boolean },
      directOverride?: boolean,
    ) => {
      const orig = (overrideFrom ?? fromStation).trim();
      const dest = (overrideTo ?? toStation).trim();
      if (!orig || !dest) return;
      if (normalizeSearchText(orig) === normalizeSearchText(dest)) {
        setSearchError("Stacja początkowa i docelowa są takie same. Wybierz dwie różne stacje.");
        setJourneys([]);
        setCancelledTrains([]);
        setShowCancelledList(false);
        setSearchMeta(null);
        setHasSearched(true);
        return;
      }
      const reqDate = timeOverride?.date ?? (date || toDate(0));
      const reqTimeType = timeOverride?.timeType ?? timeType;
      const reqLiveNow = timeOverride?.isLiveNow ?? isLiveNow;
      const reqDirectOnly = directOverride ?? directOnly;
      const reqTime =
        timeOverride?.time ?? (reqLiveNow && reqTimeType === "depart" ? toTime() : time || toTime());
      const effectiveReqTime = reqLiveNow && reqTimeType === "depart" ? toTime() : reqTime;
      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;
      setSearching(true);
      setLoadingMore(null);
      setNoMoreEarlier(false);
      setNoMoreLater(false);
      setSearchError("");
      setShowCancelledList(false);
      setHasSearched(true);
      try {
        const res = await fetch("/api/plan/route", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            origin: { label: orig, stopName: orig, isRail: true },
            destination: { label: dest, stopName: dest, isRail: true },
            date: reqDate,
            time: effectiveReqTime,
            timeType: reqTimeType,
            mode: "optimal",
            showMore: false,
            filters: {
              directOnly: reqDirectOnly,
              tramsOnly: false,
              excludeFast: false,
              includeTrains: true,
              trainsOnly: true,
            },
          }),
        });
        const payload = (await res.json()) as {
          date?: string;
          time?: string;
          timeType?: TimeType;
          arriveMissed?: boolean;
          journeys?: DetailJourney[];
          cancelledTrips?: CancelledRailTrip[];
          error?: string;
        };
        if (controller.signal.aborted) return;
        if (!res.ok) {
          setSearchError(payload.error ?? "Nie udało się wyszukać pociągów.");
          setJourneys([]);
          setCancelledTrains([]);
          setSearchMeta(null);
          return;
        }
        const list = (payload.journeys ?? []).filter((j) => j.legs.some((l) => l.mode === "TRAIN"));
        setJourneys(list);
        setCancelledTrains(payload.cancelledTrips ?? []);
        setSearchMeta({
          from: orig,
          to: dest,
          date: payload.date ?? reqDate,
          time: payload.time ?? effectiveReqTime,
          timeType: payload.timeType ?? reqTimeType,
          directOnly: reqDirectOnly,
          arriveMissed: Boolean(payload.arriveMissed),
        });
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setSearchError("Brak połączenia z serwerem rozkładu kolei.");
        }
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    },
    [date, directOnly, fromStation, isLiveNow, time, timeType, toStation],
  );

  const loadMoreRail = useCallback(
    async (edge: "earlier" | "later") => {
      if (!searchMeta || journeys.length === 0 || loadingMore || searching) return;

      const isArriveDesc = searchMeta.timeType === "arrive" && !searchMeta.arriveMissed;
      const isTopEdge = isArriveDesc ? edge === "later" : edge === "earlier";
      const anchor = isTopEdge ? journeys[0] : journeys[journeys.length - 1];
      if (!anchor) return;

      const cursorKind =
        searchMeta.timeType === "arrive"
          ? edge === "earlier"
            ? ("before_arrival" as const)
            : ("after_arrival" as const)
          : edge === "earlier"
            ? ("before_departure" as const)
            : ("after_departure" as const);

      const cursorSeconds = searchMeta.timeType === "arrive" ? anchor.totalArrivalSeconds : anchor.totalDepartureSeconds;
      const anchorOtherSeconds =
        searchMeta.timeType === "arrive" ? anchor.totalDepartureSeconds : anchor.totalArrivalSeconds;
      const excludeKeys = journeys.map(journeyFallbackKey);

      setLoadingMore(edge);
      setSearchError("");
      try {
        const res = await fetch("/api/plan/route", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            origin: { label: searchMeta.from, stopName: searchMeta.from, isRail: true },
            destination: { label: searchMeta.to, stopName: searchMeta.to, isRail: true },
            date: searchMeta.date,
            time: searchMeta.time,
            timeType: searchMeta.timeType,
            mode: "optimal",
            showMore: false,
            filters: {
              directOnly: searchMeta.directOnly,
              tramsOnly: false,
              excludeFast: false,
              includeTrains: true,
              trainsOnly: true,
            },
            cursor: {
              kind: cursorKind,
              date: anchor.serviceDate ?? searchMeta.date,
              seconds: cursorSeconds,
              anchorOtherSeconds,
              excludeKeys,
            },
          }),
        });
        const payload = (await res.json()) as {
          journeys?: DetailJourney[];
          cancelledTrips?: CancelledRailTrip[];
          error?: string;
        };
        if (!res.ok) {
          setSearchError(payload.error ?? "Nie udało się załadować kolejnych pociągów.");
          return;
        }

        const existingKeys = new Set(journeys.map(journeyFallbackKey));
        const fresh = (payload.journeys ?? [])
          .filter((j) => j.legs.some((l) => l.mode === "TRAIN"))
          .filter((j) => !existingKeys.has(journeyFallbackKey(j)));

        if (fresh.length === 0) {
          if (edge === "earlier") setNoMoreEarlier(true);
          else setNoMoreLater(true);
          return;
        }

        const orderedFresh = isArriveDesc ? [...fresh].reverse() : fresh;
        setJourneys((prev) => {
          const prevKeys = new Set(prev.map(journeyFallbackKey));
          const uniqueFresh = orderedFresh.filter((j) => !prevKeys.has(journeyFallbackKey(j)));
          if (uniqueFresh.length === 0) return prev;
          return isTopEdge ? [...uniqueFresh, ...prev] : [...prev, ...uniqueFresh];
        });

        if (payload.cancelledTrips?.length) {
          setCancelledTrains((prev) => {
            const map = new Map<string, CancelledRailTrip>();
            for (const ct of [...prev, ...payload.cancelledTrips!]) {
              map.set(ct.tripExternalId, ct);
            }
            return [...map.values()].sort((a, b) => a.departureSeconds - b.departureSeconds);
          });
        }
        triggerHaptic("light");
      } catch {
        setSearchError("Brak połączenia z serwerem rozkładu kolei.");
      } finally {
        setLoadingMore(null);
      }
    },
    [journeys, loadingMore, searchMeta, searching],
  );

  const cancelSearchRail = () => {
    searchAbortRef.current?.abort();
    setSearching(false);
    triggerHaptic("light");
  };

  // Załaduj tablicę wybranego dworca (z AbortController i czyszczeniem nieaktualnych danych)
  useEffect(() => {
    if (tab !== "stations" || !selectedStation) return;
    let active = true;
    let currentController: AbortController | null = null;
    const stationId = selectedStation.primaryStopId;

    async function loadBoard(isInitial: boolean) {
      currentController?.abort();
      const controller = new AbortController();
      currentController = controller;
      if (isInitial) {
        setBoard(null);
        setBoardError("");
        setLoadingBoard(true);
      }
      try {
        const res = await fetch(
          `/api/zditm/stops/${encodeURIComponent(stationId)}/departures?scope=all`,
          { cache: "no-store", signal: controller.signal },
        );
        if (!active || controller.signal.aborted) return;
        if (!res.ok) {
          setBoardError("Nie udało się załadować tablicy odjazdów tego dworca.");
          return;
        }
        const json = (await res.json()) as StationBoardResponse;
        if (active && !controller.signal.aborted) {
          setBoard(json);
          setBoardError("");
        }
      } catch (err) {
        if (active && (err as Error).name !== "AbortError") {
          setBoardError("Brak połączenia z serwerem rozkładu kolei.");
        }
      } finally {
        if (active && !controller.signal.aborted) setLoadingBoard(false);
      }
    }
    void loadBoard(true);
    const timer = window.setInterval(() => void loadBoard(false), 30_000);
    return () => {
      active = false;
      currentController?.abort();
      window.clearInterval(timer);
    };
  }, [selectedStation, tab]);

  const uniquePlatforms = useMemo(() => {
    const map = new Map<string, string>();
    for (const dep of board?.departures ?? []) {
      const label = formatStopPlatformLabel(dep.platformId, dep.platformCode);
      if (label && dep.platformId) map.set(label, label);
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b, "pl", { numeric: true }));
  }, [board?.departures]);

  const filteredBoardDepartures = useMemo(() => {
    const dirQ = normalizeSearchText(directionFilter);
    const dirTokens = dirQ ? dirQ.split(/\s+/).filter(Boolean) : [];
    return (board?.departures ?? []).filter((d) => {
      if (platformFilter !== "all") {
        const lbl = formatStopPlatformLabel(d.platformId, d.platformCode);
        if (lbl !== platformFilter) return false;
      }
      if (carrierFilter !== "all") {
        const meta = classifyRailTrain(d.line, d.headsign);
        if (carrierFilter === "de" && !meta.isCrossBorderDe) return false;
        if (carrierFilter === "ic" && meta.category !== "ic") return false;
        if (carrierFilter === "pr" && (meta.category === "ic" || meta.isCrossBorderDe)) return false;
      }
      if (dirTokens.length > 0) {
        const hay = normalizeSearchText(`${d.line} ${d.headsign ?? ""}`);
        if (!dirTokens.every((tok) => hay.includes(tok))) return false;
      }
      return true;
    });
  }, [board?.departures, carrierFilter, directionFilter, platformFilter]);

  useEffect(() => {
    if (!stationPickerOpen) return;
    const onDown = (e: MouseEvent) => {
      if (stationPickerRef.current && !stationPickerRef.current.contains(e.target as Node)) {
        setStationPickerOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setStationPickerOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [stationPickerOpen]);

  const popularStations = useMemo(
    () =>
      QUICK_STATIONS.map((name) => stations.find((s) => s.name.toLowerCase() === name.toLowerCase())).filter(
        (s): s is RailStationSummary => Boolean(s),
      ),
    [stations],
  );

  const filteredStationsList = useMemo(() => {
    const q = normalizeSearchText(stationSearch);
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    return stations
      .filter((s) => {
        const norm = normalizeSearchText(s.name);
        return tokens.every((tok) => norm.includes(tok));
      })
      .sort((a, b) => {
        const na = normalizeSearchText(a.name);
        const nb = normalizeSearchText(b.name);
        const ra = na === q ? 0 : na.startsWith(q) ? 1 : 2;
        const rb = nb === q ? 0 : nb.startsWith(q) ? 1 : 2;
        return ra - rb;
      })
      .slice(0, 20);
  }, [stationSearch, stations]);

  const handleOpenStationFromMap = useCallback((station: RailStationSummary) => {
    setSelectedStation(station);
    setPlatformFilter("all");
    setCarrierFilter("all");
    setDirectionFilter("");
    setTab("stations");
  }, []);

  return (
    <section className="space-y-4">
      {/* Nagłówek i przełącznik 3 modułów kolejowych */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-xl bg-[#EA580C] text-white">
            <TrainFront className="size-5" strokeWidth={2} />
          </span>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-foreground sm:text-xl">
              Kolej · Zachodniopomorskie
            </h1>
            <p className="text-xs text-(--text-secondary)">
              Polregio · SKM Szczecin (S1–S3) · PKP Intercity (IC / TLK / EIC / EIP)
            </p>
          </div>
        </div>

        <SegmentedPillControl
          value={tab}
          onChange={setTab}
          className="w-full bg-(--bg-card) sm:w-auto sm:min-w-88"
          buttonClassName="py-2 text-xs"
          activeIndicatorColorHex="#EA580C"
          options={[
            {
              id: "search",
              label: (
                <>
                  <Search className="size-3.5" strokeWidth={2} />
                  <span>Połączenia</span>
                </>
              ),
            },
            {
              id: "stations",
              label: (
                <>
                  <Building className="size-3.5" strokeWidth={2} />
                  <span>Dworce</span>
                </>
              ),
            },
            {
              id: "map",
              label: (
                <>
                  <MapIcon className="size-3.5" strokeWidth={2} />
                  <span>Mapa pociągów</span>
                </>
              ),
            },
          ]}
        />
      </div>

      {/* TAB 1: WYSZUKIWARKA POŁĄCZEŃ KOLEJOWYCH */}
      {tab === "search" && (
        <div className="mx-auto max-w-3xl space-y-3.5">
          {/* Szybkie korytarze kolejowe — wstawiają stacje bez auto-wyszukiwania, żeby móc najpierw ustawić godzinę */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
            {POPULAR_CORRIDORS.map((c) => {
              const isSelected = fromStation === c.from && toStation === c.to;
              return (
                <button
                  key={c.label}
                  type="button"
                  disabled={searching}
                  onClick={() => {
                    if (searching) return;
                    triggerHaptic("light");
                    setFromStation(c.from);
                    setToStation(c.to);
                    setJourneys([]);
                    setCancelledTrains([]);
                    setSearchMeta(null);
                    setNoMoreEarlier(false);
                    setNoMoreLater(false);
                    setShowCancelledList(false);
                    setHasSearched(false);
                    setSearchError("");
                  }}
                  className={`shrink-0 rounded-xl border px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-55 ${
                    isSelected
                      ? "border-[#EA580C]/60 bg-[#EA580C]/14 text-[#FB923C] light:text-[#C2410C]"
                      : "border-(--border-subtle) bg-(--bg-card) text-(--text-secondary) hover:border-[#EA580C]/50 hover:text-foreground"
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>

          <div className="rounded-[22px] border border-(--border-subtle) bg-(--bg-card) p-2.5 sm:rounded-3xl sm:p-3.5">
            <div className="grid gap-2 md:grid-cols-[1fr_auto_1fr] md:items-center">
              <StationPickerInput
                label="Stacja początkowa (np. Szczecin Główny)"
                value={fromStation}
                stations={stations}
                disabled={searching}
                onSelect={setFromStation}
              />
              <button
                type="button"
                disabled={searching || (!fromStation.trim() && !toStation.trim())}
                onClick={() => {
                  if (searching) return;
                  const a = fromStation;
                  setFromStation(toStation);
                  setToStation(a);
                }}
                aria-label="Zamień stacje"
                className="mx-auto -my-2 z-10 flex size-8 items-center justify-center rounded-full border border-(--border-strong) bg-(--bg-card) text-(--text-secondary) hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 md:my-0"
              >
                <ArrowUpDown className="size-3.5" strokeWidth={2} />
              </button>
              <StationPickerInput
                label="Stacja docelowa (np. Stargard, Goleniów)"
                value={toStation}
                stations={stations}
                disabled={searching}
                onSelect={setToStation}
              />
            </div>

            <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <DateTimePicker
                  date={date}
                  time={time}
                  timeType={timeType}
                  isLiveNow={isLiveNow}
                  todayKey={todayKey}
                  tomorrowKey={tomorrowKey}
                  dayAfterKey={dayAfterKey}
                  disabled={searching}
                  onChange={(next) => {
                    setDate(next.date);
                    setTime(next.time);
                    setTimeType(next.timeType);
                    setIsLiveNow(next.isLiveNow);
                    if (hasSearched && fromStation.trim() && toStation.trim()) {
                      void searchRail(fromStation, toStation, next);
                    }
                  }}
                />
                <button
                  type="button"
                  disabled={searching}
                  aria-pressed={directOnly}
                  onClick={() => {
                    if (searching) return;
                    const nextDirect = !directOnly;
                    triggerHaptic("selection");
                    setDirectOnly(nextDirect);
                    if (hasSearched && fromStation.trim() && toStation.trim()) {
                      void searchRail(fromStation, toStation, undefined, nextDirect);
                    }
                  }}
                  className={`inline-flex h-10 shrink-0 items-center rounded-xl border px-3 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-55 ${
                    directOnly
                      ? "border-[#EA580C]/65 bg-[#EA580C]/14 text-[#FB923C] light:text-[#C2410C]"
                      : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary) hover:border-(--border-strong) hover:text-foreground"
                  }`}
                >
                  Bezpośrednie
                </button>
              </div>
              <div className="flex items-center gap-2 sm:shrink-0">
                <button
                  type="button"
                  disabled={searching || !fromStation.trim() || !toStation.trim()}
                  onClick={() => void searchRail()}
                  className={`inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-[#EA580C] px-4 text-xs font-bold text-white transition hover:bg-[#C2410C] disabled:opacity-50 sm:w-auto ${
                    searching ? "disabled:cursor-wait" : "disabled:cursor-not-allowed"
                  }`}
                >
                  {searching ? <Loader2 className="size-4 animate-spin" /> : <ArrowRight className="size-4" />}
                  <span>{searching ? "Szukam…" : "Szukaj pociągu"}</span>
                </button>
                {searching && (
                  <button
                    type="button"
                    onClick={cancelSearchRail}
                    className="inline-flex h-10 shrink-0 items-center gap-1 rounded-xl border border-(--border-strong) bg-(--bg-elevated) px-3 text-xs font-bold text-(--text-secondary) transition hover:border-(--danger-border) hover:text-(--danger-text)"
                  >
                    <X className="size-3.5" strokeWidth={2.2} />
                    <span>Anuluj</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {searchError && (
            <p className="rounded-xl border border-(--danger-border) bg-(--danger-soft) px-3.5 py-2.5 text-xs text-(--danger-text)">
              {searchError}
            </p>
          )}

          {hasSearched && !searching && !searchError && cancelledTrains.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic("selection");
                    setShowCancelledList((prev) => !prev);
                  }}
                  title="Kliknij, aby zobaczyć odwołane pociągi na tej trasie"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-(--danger-border) bg-(--danger-soft) px-2.5 py-1.5 text-[11px] font-bold text-(--danger-text) transition hover:brightness-110"
                >
                  <AlertTriangle className="size-3.5 shrink-0" strokeWidth={2.2} />
                  <span>Pominięto odwołane pociągi ({cancelledTrains.length})</span>
                </button>
              </div>

              {showCancelledList && (
                <div className="space-y-1.5 rounded-xl border border-(--danger-border) bg-(--danger-soft) px-3 py-2.5 text-xs text-(--danger-text)">
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 font-bold">
                      <AlertTriangle className="size-3.5 shrink-0" strokeWidth={2.2} />
                      <span>Odwołane pociągi na tej trasie (PKP PLK GTFS-RT):</span>
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowCancelledList(false)}
                      aria-label="Zamknij listę odwołanych pociągów"
                      className="rounded p-0.5 hover:bg-black/10"
                    >
                      <X className="size-3.5" strokeWidth={2} />
                    </button>
                  </div>
                  <ul className="space-y-1">
                    {cancelledTrains.map((ct) => {
                      const parsed = parseRailHeadsign(ct.direction);
                      const destLabel = parsed.destination ?? ct.direction;
                      return (
                        <li
                          key={ct.tripExternalId}
                          className="flex flex-wrap items-center gap-1.5 rounded-lg border border-(--danger-border)/50 bg-(--bg-card)/85 px-2.5 py-1.5 text-[11px] text-foreground"
                        >
                          <span className="rounded bg-zinc-500/80 px-1.5 py-px font-bold text-white line-through">
                            {ct.line}
                          </span>
                          {parsed.trainCode && (
                            <span className="rounded border border-(--border-strong) bg-(--bg-elevated) px-1 py-px font-mono text-[10px] font-bold text-(--text-secondary) line-through tabular-nums">
                              {parsed.trainCode}
                            </span>
                          )}
                          <span className="font-bold tabular-nums line-through opacity-75">{ct.departureTime}</span>
                          {ct.stopName && <span className="text-(--text-secondary)">z {ct.stopName}</span>}
                          {destLabel && <span className="truncate text-(--text-secondary)">→ {destLabel}</span>}
                          <span className="ml-auto rounded bg-[#DC2626] px-1.5 py-px text-[9px] font-extrabold uppercase text-white">
                            ODWOŁANY
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}

          {searching && (
            <div className="space-y-2">
              {[0, 1, 2, 3].map((k) => (
                <div
                  key={k}
                  className="rounded-2xl border border-(--border-subtle) bg-(--bg-card) px-4 py-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="pasazer-shimmer h-5 w-36 rounded-md" />
                    <div className="pasazer-shimmer h-4 w-14 rounded-md" />
                  </div>
                  <div className="mt-2.5 flex items-center gap-2">
                    <div className="pasazer-shimmer h-5 w-12 rounded-md" />
                    <div className="pasazer-shimmer h-4 w-40 rounded-md" />
                  </div>
                </div>
              ))}
            </div>
          )}

          {hasSearched && !searching && journeys.length === 0 && !searchError && (
            <p className="rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-4 text-xs text-(--text-secondary)">
              {directOnly
                ? "Brak bezpośrednich pociągów w tej dobie. Odznacz filtr „Bezpośrednie” albo zmień dzień podróży."
                : "Brak połączeń kolejowych w najbliższym oknie czasowym. Zmień godzinę lub dzień podróży."}
            </p>
          )}

          {!searching && journeys.length > 0 && (
            <div className="pasazer-fade-in space-y-2">
              {/* Przycisk na górze listy: wcześniejsze pociągi (lub późniejsze w trybie Przyjazd na) */}
              {searchMeta &&
                !(searchMeta.timeType === "arrive" && searchMeta.arriveMissed) &&
                (() => {
                  const isArriveDesc = searchMeta.timeType === "arrive" && !searchMeta.arriveMissed;
                  const topEdge: "earlier" | "later" = isArriveDesc ? "later" : "earlier";
                  const topDone = isArriveDesc ? noMoreLater : noMoreEarlier;
                  return (
                    <div className="flex justify-center">
                      {topDone ? (
                        <p className="py-1 text-[11px] text-(--text-muted)">
                          {isArriveDesc ? "Brak późniejszych pociągów" : "Brak wcześniejszych pociągów"}
                        </p>
                      ) : (
                        <button
                          type="button"
                          disabled={searching || loadingMore !== null}
                          onClick={() => void loadMoreRail(topEdge)}
                          className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-(--border-subtle) bg-(--bg-card) px-3.5 text-xs font-semibold text-(--text-secondary) transition hover:border-[#EA580C]/55 hover:text-foreground disabled:opacity-50"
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
                                ? `Późniejsze pociągi (po ${searchMeta.time})`
                                : "Wcześniejsze pociągi"}
                          </span>
                        </button>
                      )}
                    </div>
                  );
                })()}

              {journeys.map((j) => {
                const first = j.legs[0];
                const last = j.legs[j.legs.length - 1];
                if (!first || !last) return null;
                const firstTrain = j.legs.find((l) => l.mode === "TRAIN") ?? first;
                const plat = formatStopPlatformLabel(firstTrain.board.externalId, firstTrain.board.platformCode);
                const delay = firstTrain.realtimeApplied ? firstTrain.delayMinutes : null;
                const depDate = j.departureDate ?? j.serviceDate;
                const arrDate = j.arrivalDate ?? j.serviceDate;
                const crossesMidnight = Boolean(
                  (depDate && arrDate && arrDate !== depDate) ||
                    Math.floor(last.arrivalSeconds / 86_400) > Math.floor(first.departureSeconds / 86_400),
                );
                const showDateBadge = Boolean(depDate && searchMeta && depDate !== searchMeta.date);
                const transferStations = j.legs.slice(0, -1).map((l) => l.alight.name);
                return (
                  <article
                    key={journeyFallbackKey(j)}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      triggerHaptic("light");
                      setSelectedJourney(j);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedJourney(j);
                      }
                    }}
                    className="cursor-pointer rounded-2xl border border-(--border-subtle) bg-(--bg-card) px-4 py-3 transition hover:border-[#EA580C]/55 hover:bg-(--bg-elevated)/60 active:scale-[0.99]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-baseline gap-2 tabular-nums">
                        {showDateBadge && depDate && (
                          <span className="rounded-md bg-(--bg-elevated) px-1.5 py-0.5 text-[10px] font-bold text-(--text-secondary)">
                            {formatShortDate(depDate)}
                          </span>
                        )}
                        <span className="text-lg font-bold text-foreground">
                          {toClock(first.departureSeconds)} → {toClock(last.arrivalSeconds)}
                          {crossesMidnight && (
                            <span className="ml-1 align-top text-[10px] font-bold text-(--accent-text)">+1d</span>
                          )}
                        </span>
                        <span className="text-xs font-semibold text-(--text-secondary)">
                          {j.totalDurationMinutes} min
                        </span>
                        {transferStations.length > 0 && (
                          <span className="text-[11px] text-(--text-muted)">
                            · {transferStations.length === 1 ? "1 przesiadka" : `${transferStations.length} przesiadki`} (
                            {transferStations.join(", ")})
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {delay !== null && (
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                              delay >= 4
                                ? "bg-(--danger-soft) text-(--danger-text)"
                                : delay > 0
                                  ? "bg-(--warn-soft) text-(--warn-text)"
                                  : "bg-(--accent-soft) text-(--accent-text)"
                            }`}
                          >
                            {delay > 0 ? `+${delay} min` : delay < 0 ? `${delay} min` : "na czas"}
                          </span>
                        )}
                        <ChevronRight className="size-4 text-(--text-muted)" strokeWidth={2} />
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                      {j.legs.map((leg, i) => {
                        const isTrainLeg = leg.mode === "TRAIN";
                        const parsed = isTrainLeg ? parseRailHeadsign(leg.direction) : null;
                        const meta = isTrainLeg
                          ? classifyRailTrain(
                              leg.line,
                              leg.direction,
                              leg.stops?.map((s) => s.name),
                            )
                          : null;
                        return (
                          <span key={`${leg.tripExternalId}-${i}`} className="inline-flex min-w-0 items-center gap-1.5">
                            {i > 0 && <span className="text-(--text-muted)">›</span>}
                            <span
                              style={meta ? { backgroundColor: meta.colorHex } : undefined}
                              className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-bold ${
                                meta ? "text-white" : lineSolidBadgeClass(leg.line, leg.mode, Boolean(leg.onDemand))
                              }`}
                            >
                              {leg.line}
                            </span>
                            {parsed?.trainCode && (
                              <span className="shrink-0 rounded border border-(--border-strong) bg-(--bg-elevated) px-1.5 py-px font-mono text-[10px] font-bold text-foreground tabular-nums">
                                {parsed.trainCode}
                              </span>
                            )}
                            {j.legs.length === 1 && (parsed?.destination || leg.direction) && (
                              <span className="truncate font-medium text-(--text-secondary)">
                                {parsed ? parsed.destination : leg.direction}
                                {parsed?.trainName ? ` · „${parsed.trainName}”` : ""}
                              </span>
                            )}
                          </span>
                        );
                      })}
                      {plat && (
                        <span className="ml-auto rounded-md border border-(--border-subtle) bg-(--bg-elevated) px-2 py-0.5 font-mono text-[11px] text-(--text-secondary)">
                          {plat}
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}

              {/* Przycisk na dole listy: późniejsze pociągi (lub wcześniejsze przyjazdy w trybie Przyjazd na) */}
              {searchMeta &&
                (() => {
                  const isArriveDesc = searchMeta.timeType === "arrive" && !searchMeta.arriveMissed;
                  const bottomEdge: "earlier" | "later" = isArriveDesc ? "earlier" : "later";
                  const bottomDone = isArriveDesc ? noMoreEarlier : noMoreLater;
                  return (
                    <div className="flex justify-center pt-0.5">
                      {bottomDone ? (
                        <p className="py-1 text-[11px] text-(--text-muted)">
                          {isArriveDesc ? "Brak wcześniejszych przyjazdów" : "Brak kolejnych pociągów"}
                        </p>
                      ) : (
                        <button
                          type="button"
                          disabled={searching || loadingMore !== null}
                          onClick={() => void loadMoreRail(bottomEdge)}
                          className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-(--border-subtle) bg-(--bg-card) px-3.5 text-xs font-semibold text-(--text-secondary) transition hover:border-[#EA580C]/55 hover:text-foreground disabled:opacity-50"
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
                                : "Późniejsze pociągi"}
                          </span>
                        </button>
                      )}
                    </div>
                  );
                })()}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: TABLICA DWORCÓW (cały dworzec, filtr peronów/torów, przewoźnik, kierunek) */}
      {tab === "stations" && (
        <div className="space-y-3">
          {/* Wyszukiwarka dworców — popularne stacje pokazują się dopiero po kliknięciu w lupkę / pole */}
          <div ref={stationPickerRef} className="relative">
            <div className="flex items-center gap-2 rounded-2xl border border-(--border-subtle) bg-(--bg-card) px-3.5 py-2.5 focus-within:border-[#EA580C]">
              <button
                type="button"
                onClick={() => {
                  setStationPickerOpen(true);
                  stationInputRef.current?.focus();
                }}
                aria-label="Szukaj dworca"
                className="text-(--text-secondary) hover:text-foreground"
              >
                <Search className="size-4" strokeWidth={2} />
              </button>
              <input
                ref={stationInputRef}
                type="text"
                value={stationSearch}
                onFocus={() => setStationPickerOpen(true)}
                onChange={(e) => {
                  setStationSearch(e.target.value);
                  setStationPickerOpen(true);
                }}
                placeholder={
                  stations.length > 0
                    ? `Szukaj dworca lub przystanku (${stations.length} stacji w regionie)…`
                    : "Szukaj dworca lub przystanku kolejowego…"
                }
                className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-(--text-muted)"
              />
              {stationSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setStationSearch("");
                    stationInputRef.current?.focus();
                  }}
                  aria-label="Wyczyść"
                  className="rounded-lg p-1 text-(--text-muted) hover:bg-(--bg-elevated) hover:text-foreground"
                >
                  <X className="size-3.5" strokeWidth={2} />
                </button>
              )}
            </div>

            {stationPickerOpen && (
              <div className="absolute inset-x-0 top-full z-40 mt-1.5 overflow-hidden rounded-2xl border border-(--border-strong) bg-(--bg-card) shadow-2xl">
                {stationSearch.trim().length === 0 ? (
                  <div className="p-3">
                    <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-(--text-muted)">
                      Popularne dworce · wpisz nazwę, aby wybrać spośród wszystkich {stations.length} stacji
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {popularStations.map((st) => {
                        const active = selectedStation?.name === st.name;
                        return (
                          <button
                            key={st.name}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              triggerHaptic("selection");
                              setSelectedStation(st);
                              setPlatformFilter("all");
                              setDirectionFilter("");
                              setStationPickerOpen(false);
                            }}
                            className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                              active
                                ? "border-[#EA580C] bg-[#EA580C] text-white"
                                : "border-(--border-subtle) bg-(--bg-elevated) text-foreground hover:border-[#EA580C]/50"
                            }`}
                          >
                            {st.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : filteredStationsList.length === 0 ? (
                  <p className="px-4 py-3 text-xs text-(--text-secondary)">
                    Nie znaleziono stacji „{stationSearch}” w bazie regionu.
                  </p>
                ) : (
                  <ul className="max-h-72 divide-y divide-(--border-subtle) overflow-y-auto">
                    {filteredStationsList.map((st) => {
                      const active = selectedStation?.name === st.name;
                      return (
                        <li key={st.name}>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              triggerHaptic("selection");
                              setSelectedStation(st);
                              setPlatformFilter("all");
                              setDirectionFilter("");
                              setStationSearch("");
                              setStationPickerOpen(false);
                            }}
                            className={`flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs transition ${
                              active
                                ? "bg-[#EA580C]/14 font-bold text-[#FB923C] light:text-[#C2410C]"
                                : "text-foreground hover:bg-(--bg-elevated)"
                            }`}
                          >
                            <span className="truncate font-semibold">{st.name}</span>
                            <span className="shrink-0 text-[10px] text-(--text-muted)">Stacja kolejowa</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Tablica odjazdów wybranego dworca */}
          <div className="space-y-3">
              <div className="rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-foreground">
                      {selectedStation?.name ?? "Wybierz dworzec"}
                    </h2>
                    <p className="text-[11px] text-(--text-secondary)">
                      {board?.realtimeAvailable ? "Opóźnienia PKP PLK na żywo" : "Rozkład jazdy PKP PLK"} · najbliższe
                      odjazdy
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: "all", label: "Wszystkie", activeClass: "border-[#EA580C] bg-[#EA580C] text-white" },
                        { id: "pr", label: "Polregio / SKM", activeClass: "border-[#EA580C] bg-[#EA580C] text-white" },
                        { id: "ic", label: "PKP IC", activeClass: "border-[#2563EB] bg-[#2563EB] text-white" },
                        { id: "de", label: "PL ↔ DE", activeClass: "border-[#E11D48] bg-[#E11D48] text-white" },
                      ] as const
                    ).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setCarrierFilter(c.id)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                          carrierFilter === c.id
                            ? c.activeClass
                            : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground"
                        }`}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Filtry peronów / torów + kierunek */}
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-(--border-subtle) pt-2.5">
                  <input
                    type="text"
                    value={directionFilter}
                    onChange={(e) => setDirectionFilter(e.target.value)}
                    placeholder="Filtruj kierunek, linię lub kod pociągu (np. Poznań, IC, 81104)…"
                    className="h-8 min-w-44 flex-1 rounded-lg border border-(--border-subtle) bg-(--bg-elevated) px-2.5 text-xs text-foreground outline-none focus:border-[#EA580C]"
                  />
                  {uniquePlatforms.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setPlatformFilter("all")}
                        className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${
                          platformFilter === "all"
                            ? "bg-foreground text-background"
                            : "bg-(--bg-elevated) text-(--text-secondary)"
                        }`}
                      >
                        Wszystkie perony
                      </button>
                      {uniquePlatforms.map((plat) => (
                        <button
                          key={plat}
                          type="button"
                          onClick={() => setPlatformFilter(plat)}
                          className={`rounded-lg px-2 py-1 font-mono text-[11px] font-semibold ${
                            platformFilter === plat
                              ? "bg-[#EA580C] text-white"
                              : "bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground"
                          }`}
                        >
                          {plat}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="divide-y divide-(--border-subtle) overflow-hidden rounded-2xl border border-(--border-subtle) bg-(--bg-card)">
                {loadingBoard && !board ? (
                  <p className="flex items-center gap-2 p-5 text-xs text-(--text-secondary)">
                    <Loader2 className="size-4 animate-spin" />
                    <span>Ładowanie tablicy odjazdów…</span>
                  </p>
                ) : boardError && !board ? (
                  <p className="p-5 text-xs text-(--danger-text)">{boardError}</p>
                ) : filteredBoardDepartures.length === 0 ? (
                  <p className="p-5 text-xs text-(--text-secondary)">
                    Brak pociągów spełniających wybrane filtry w najbliższych 24 godzinach.
                  </p>
                ) : (
                  filteredBoardDepartures.map((dep, idx) => {
                    const plat = formatStopPlatformLabel(dep.platformId, dep.platformCode);
                    const countdown = !dep.cancelled ? formatCountdownSeconds(dep.effectiveSeconds, nowSec, true) : null;
                    const parsed = parseRailHeadsign(dep.headsign);
                    const meta = classifyRailTrain(dep.line, dep.headsign);
                    return (
                      <div
                        key={`${dep.tripId}-${dep.scheduledTime}-${idx}`}
                        className={`grid grid-cols-[60px_auto_1fr_auto] items-center gap-2.5 px-3.5 py-2.5 text-xs sm:grid-cols-[64px_auto_1fr_auto] sm:gap-3 sm:px-4 sm:py-3 ${
                          dep.cancelled ? "bg-(--danger-soft)/35 opacity-80" : ""
                        }`}
                      >
                        <div className="tabular-nums">
                          <span
                            className={`block text-base font-bold ${
                              dep.cancelled ? "text-(--danger-text) line-through" : "text-foreground"
                            }`}
                          >
                            {dep.actualTime ?? dep.scheduledTime}
                          </span>
                          {dep.cancelled ? (
                            <span className="inline-block rounded bg-[#DC2626] px-1.5 py-px text-[9px] font-extrabold uppercase text-white">
                              ODWOŁANY
                            </span>
                          ) : countdown ? (
                            <span className="inline-block rounded bg-(--accent-soft) px-1.5 py-px text-[10px] font-bold text-(--accent-text)">
                              {countdown}
                            </span>
                          ) : dep.isNextDay ? (
                            <span className="inline-block rounded bg-(--bg-elevated) px-1.5 py-px text-[10px] font-semibold text-(--text-secondary)">
                              jutro
                            </span>
                          ) : null}
                        </div>

                        <span
                          style={dep.cancelled ? undefined : { backgroundColor: meta.colorHex }}
                          className={`flex h-8 min-w-11 items-center justify-center rounded-lg px-2 text-xs font-bold text-white ${
                            dep.cancelled ? "bg-zinc-500/80 line-through" : ""
                          }`}
                        >
                          {dep.line}
                        </span>

                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p
                              className={`truncate text-sm font-semibold ${
                                dep.cancelled ? "text-(--text-secondary) line-through" : "text-foreground"
                              }`}
                            >
                              {parsed.destination ?? "Pociąg pasażerski"}
                            </p>
                            {parsed.trainCode && (
                              <span
                                className={`shrink-0 rounded border border-(--border-strong) bg-(--bg-elevated) px-1.5 py-px font-mono text-[10px] font-bold tabular-nums ${
                                  dep.cancelled ? "text-(--text-secondary) line-through" : "text-foreground"
                                }`}
                              >
                                {parsed.trainCode}
                              </span>
                            )}
                            {meta.isCrossBorderDe && (
                              <span className="shrink-0 rounded bg-[#E11D48]/14 px-1.5 py-px text-[9px] font-bold text-[#FB7185] light:text-[#BE123C]">
                                PL ↔ DE
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-(--text-secondary)">
                            <Clock className="size-3 shrink-0" />
                            <span className={dep.cancelled ? "font-bold text-(--danger-text)" : ""}>
                              {dep.cancelled
                                ? "kurs odwołany (PKP PLK)"
                                : dep.delayMinutes === null
                                  ? "rozkładowo"
                                  : dep.delayMinutes > 0
                                    ? `+${dep.delayMinutes} min opóźnienia`
                                    : dep.delayMinutes < 0
                                      ? `${Math.abs(dep.delayMinutes)} min przed czasem`
                                      : "na czas"}
                            </span>
                            {parsed.trainName && (
                              <span className="truncate text-(--text-muted)">· „{parsed.trainName}”</span>
                            )}
                          </p>
                        </div>

                        {plat && (
                          <span className="shrink-0 rounded-lg border border-(--border-subtle) bg-(--bg-elevated) px-2 py-1 font-mono text-[11px] font-semibold text-foreground">
                            {plat}
                          </span>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
        </div>
      )}

      {/* TAB 3: MAPA POCIĄGÓW ZACHODNIOPOMORSKIEGO */}
      {tab === "map" && <RailMap stations={stations} onSelectStation={handleOpenStationFromMap} />}

      {selectedJourney && (
        <JourneyDetailsModal
          journey={selectedJourney}
          originLabel={fromStation}
          destinationLabel={toStation}
          originPoint={{ label: fromStation, stopName: fromStation, isRail: true }}
          destinationPoint={{ label: toStation, stopName: toStation, isRail: true }}
          mode="optimal"
          onClose={() => setSelectedJourney(null)}
        />
      )}
    </section>
  );
}
