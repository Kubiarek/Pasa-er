"use client";

import { useEffect, useState } from "react";
import {
  AlarmClock,
  Briefcase,
  Dumbbell,
  GraduationCap,
  Heart,
  Home,
  MapPin,
  Plus,
  Search,
  TrainFront,
  TramFront,
  X,
} from "lucide-react";

import {
  readPinnedPlaces,
  readSavedRoutes,
  saveCustomRoute,
  savePinnedPlace,
  saveTripAlarm,
  SAVED_ROUTE_COLORS,
  subscribePinnedPlaces,
  subscribeSavedRoutes,
  type PinnedPlaceIcon,
  type PinnedPlaceItem,
  type RecentPlaceItem,
  type SavedRouteColor,
  type SavedRouteItem,
} from "@/lib/favorites";
import { triggerHaptic } from "@/lib/native-bridge";
import { searchSzczecinPois } from "@/lib/zditm/szczecin-poi";
import { MapPointPickerModal } from "./map-point-picker-modal";

export function PinnedIcon({
  icon,
  className = "size-3.5",
}: {
  icon: PinnedPlaceIcon;
  className?: string;
}) {
  switch (icon) {
    case "home":
      return <Home className={className} strokeWidth={1.9} />;
    case "school":
      return <GraduationCap className={className} strokeWidth={1.9} />;
    case "work":
      return <Briefcase className={className} strokeWidth={1.9} />;
    case "gym":
      return <Dumbbell className={className} strokeWidth={1.9} />;
    case "heart":
      return <Heart className={className} strokeWidth={1.9} />;
    default:
      return <MapPin className={className} strokeWidth={1.9} />;
  }
}

export const ICON_OPTIONS: { id: PinnedPlaceIcon; label: string }[] = [
  { id: "home", label: "Dom" },
  { id: "school", label: "Szkoła" },
  { id: "work", label: "Praca" },
  { id: "gym", label: "Siłka" },
  { id: "pin", label: "Punkt" },
  { id: "heart", label: "Ulubione" },
];

const ROUTE_PRESETS: { name: string; icon: PinnedPlaceIcon; color: SavedRouteColor }[] = [
  { name: "Szkoła", icon: "school", color: "blue" },
  { name: "Dom", icon: "home", color: "emerald" },
  { name: "Praca", icon: "work", color: "amber" },
  { name: "Siłka", icon: "gym", color: "rose" },
];

const WEEKDAY_BTNS = [
  { id: 1, label: "Pn" },
  { id: 2, label: "Wt" },
  { id: 3, label: "Śr" },
  { id: 4, label: "Cz" },
  { id: 5, label: "Pt" },
  { id: 6, label: "Sb" },
  { id: 7, label: "Nd" },
];

type SuggestionItem = {
  key: string;
  kind: "stop" | "rail" | "place";
  label: string;
  subtitle: string;
  place: RecentPlaceItem;
};

export function AddPinnedPlaceModal({
  initialPlace,
  onClose,
}: {
  initialPlace?: RecentPlaceItem | null;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialPlace ? "" : "Dom");
  const [icon, setIcon] = useState<PinnedPlaceIcon>(initialPlace ? "pin" : "home");
  const [chosenPlace, setChosenPlace] = useState<RecentPlaceItem | null>(initialPlace ?? null);
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [mapPickerOpen, setMapPickerOpen] = useState(false);

  const trimmed = query.trim();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !mapPickerOpen) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mapPickerOpen, onClose]);

  useEffect(() => {
    if (trimmed.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const localPois: SuggestionItem[] = searchSzczecinPois(trimmed).map((p) => ({
          key: `poi:${p.id}`,
          kind: "place",
          label: p.label,
          subtitle: p.subtitle,
          place: { label: p.label, subtitle: p.subtitle, latitude: p.latitude, longitude: p.longitude, kind: "place" },
        }));

        const [stopsRes, geoRes] = await Promise.all([
          fetch(`/api/zditm/search?mode=planner&q=${encodeURIComponent(trimmed)}`, { signal: controller.signal }).catch(
            () => null,
          ),
          fetch(`/api/plan/geocode?q=${encodeURIComponent(trimmed)}`, { signal: controller.signal }).catch(() => null),
        ]);
        if (controller.signal.aborted) return;

        const next: SuggestionItem[] = [...localPois];
        const seen = new Set(localPois.map((p) => p.label.toLowerCase()));
        if (stopsRes?.ok) {
          const sp = (await stopsRes.json()) as {
            results?: { label: string; subtitle?: string; stopName: string; isRail?: boolean; latitude?: number; longitude?: number }[];
          };
          for (const s of sp.results ?? []) {
            next.push({
              key: `stop:${s.isRail ? "rail" : "zditm"}:${s.stopName}`,
              kind: s.isRail ? "rail" : "stop",
              label: s.label,
              subtitle: s.subtitle ?? "Przystanek ZDiTM",
              place: {
                label: s.label,
                subtitle: s.subtitle,
                stopName: s.stopName,
                isRail: Boolean(s.isRail),
                latitude: s.latitude,
                longitude: s.longitude,
                kind: "stop",
              },
            });
          }
        }
        if (geoRes?.ok) {
          const gp = (await geoRes.json()) as {
            results?: { label: string; subtitle: string; latitude: number; longitude: number }[];
          };
          for (const g of gp.results ?? []) {
            if (seen.has(g.label.toLowerCase())) continue;
            seen.add(g.label.toLowerCase());
            next.push({
              key: `geo:${g.label}:${g.subtitle}`,
              kind: "place",
              label: g.label,
              subtitle: g.subtitle,
              place: {
                label: g.label,
                subtitle: g.subtitle,
                latitude: g.latitude,
                longitude: g.longitude,
                kind: "place",
              },
            });
          }
        }
        setSuggestions(next.slice(0, 8));
      } catch {
        // Ignoruj anulowane zapytania
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 200);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [trimmed]);

  const handleSave = () => {
    if (!chosenPlace) return;
    savePinnedPlace({
      name: name.trim() || chosenPlace.label.slice(0, 20),
      icon,
      place: chosenPlace,
    });
    triggerHaptic("success");
    onClose();
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Dodaj przypięte miejsce"
        className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs sm:items-center sm:p-4"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-(--border-strong) bg-(--bg-card) shadow-2xl sm:rounded-2xl">
          <div className="flex items-center justify-between gap-3 border-b border-(--border-subtle) px-4 py-3.5">
            <h2 className="text-sm font-bold text-foreground">Dodaj miejsce (1 klik z GPS)</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Zamknij"
              className="rounded-lg p-1 text-(--text-secondary) hover:bg-(--bg-hover) hover:text-foreground"
            >
              <X className="size-4" strokeWidth={2} />
            </button>
          </div>

          <div className="space-y-4 overflow-y-auto p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-(--text-secondary)">
                Nazwa skrótu
              </p>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {ROUTE_PRESETS.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => {
                      setName(preset.name);
                      setIcon(preset.icon);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                      name === preset.name && icon === preset.icon
                        ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                        : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground"
                    }`}
                  >
                    <PinnedIcon icon={preset.icon} className="size-3.5" />
                    <span>{preset.name}</span>
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={28}
                placeholder="Własna nazwa (np. Dom, SCI, Trening)"
                className="w-full rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 py-2 text-sm text-foreground outline-none focus:border-(--accent)"
              />
            </div>

            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-(--text-secondary)">Ikona</p>
              <div className="grid grid-cols-6 gap-1.5">
                {ICON_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setIcon(opt.id)}
                    title={opt.label}
                    aria-label={opt.label}
                    className={`flex h-9 items-center justify-center rounded-xl border transition ${
                      icon === opt.id
                        ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                        : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground"
                    }`}
                  >
                    <PinnedIcon icon={opt.id} className="size-4" />
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-(--text-secondary)">
                  Miejsce, adres lub przystanek
                </p>
                <button
                  type="button"
                  onClick={() => setMapPickerOpen(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-(--accent-text) hover:underline"
                >
                  <MapPin className="size-3" strokeWidth={2} />
                  <span>Wskaż na mapie</span>
                </button>
              </div>

              {chosenPlace ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-(--accent-border) bg-(--accent-soft) px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">{chosenPlace.label}</p>
                    {chosenPlace.subtitle && (
                      <p className="truncate text-[11px] text-(--text-secondary)">{chosenPlace.subtitle}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setChosenPlace(null)}
                    className="rounded-lg p-1 text-(--text-secondary) hover:bg-(--bg-card) hover:text-foreground"
                    aria-label="Zmień adres"
                  >
                    <X className="size-4" strokeWidth={2} />
                  </button>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 py-2 focus-within:border-(--accent)">
                    <Search className="size-4 shrink-0 text-(--text-muted)" strokeWidth={2} />
                    <input
                      type="text"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        if (e.target.value.trim().length < 2) setSuggestions([]);
                      }}
                      placeholder="np. SCI, Galaxy, Genewska 36, Plac Rodła…"
                      className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-(--text-muted)"
                    />
                  </div>
                  {searching && <p className="px-1 text-[11px] text-(--text-secondary)">Szukam…</p>}
                  {suggestions.length > 0 && (
                    <ul className="max-h-44 divide-y divide-(--border-subtle) overflow-y-auto rounded-xl border border-(--border-subtle) bg-(--bg-elevated)">
                      {suggestions.map((s) => (
                        <li key={s.key}>
                          <button
                            type="button"
                            onClick={() => {
                              setChosenPlace(s.place);
                              setQuery("");
                              setSuggestions([]);
                            }}
                            className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-(--bg-hover)"
                          >
                            {s.kind === "rail" ? (
                              <TrainFront className="size-3.5 shrink-0 text-[#EA580C]" strokeWidth={2} />
                            ) : s.kind === "stop" ? (
                              <TramFront className="size-3.5 shrink-0 text-(--accent-text)" strokeWidth={2} />
                            ) : (
                              <MapPin className="size-3.5 shrink-0 text-(--text-secondary)" strokeWidth={2} />
                            )}
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-semibold text-foreground">{s.label}</span>
                              <span className="block truncate text-[11px] text-(--text-secondary)">{s.subtitle}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={!chosenPlace}
              onClick={handleSave}
              className="flex h-10 w-full items-center justify-center rounded-xl bg-(--accent) text-xs font-bold text-white transition hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-45"
            >
              Zapisz miejsce
            </button>
          </div>
        </div>
      </div>

      {mapPickerOpen && (
        <MapPointPickerModal
          title="Wskaż miejsce na mapie"
          onClose={() => setMapPickerOpen(false)}
          onConfirm={(point) => {
            setChosenPlace({
              label: point.label,
              subtitle: point.subtitle,
              latitude: point.latitude,
              longitude: point.longitude,
              kind: "place",
            });
            setMapPickerOpen(false);
          }}
        />
      )}
    </>
  );
}

/**
 * Modal zapisywania własnej nazwanej trasy z wybraną ikoną i kolorem (np. „Szkoła”: Dom → SCI).
 */
export function SaveCustomRouteModal({
  origin,
  destination,
  onClose,
}: {
  origin: RecentPlaceItem;
  destination: RecentPlaceItem;
  onClose: () => void;
}) {
  const [name, setName] = useState(destination.label.slice(0, 24));
  const [icon, setIcon] = useState<PinnedPlaceIcon>("pin");
  const [color, setColor] = useState<SavedRouteColor>("emerald");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleSave = () => {
    saveCustomRoute({
      name: name.trim() || destination.label,
      icon,
      color,
      origin,
      destination,
    });
    triggerHaptic("success");
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Zapisz trasę jako skrót"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-(--border-strong) bg-(--bg-card) shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-(--border-subtle) px-4 py-3.5">
          <h2 className="text-sm font-bold text-foreground">Zapisz trasę (1 klik)</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij"
            className="rounded-lg p-1 text-(--text-secondary) hover:bg-(--bg-hover)"
          >
            <X className="size-4" strokeWidth={2} />
          </button>
        </div>

        <div className="space-y-4 p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <div className="rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 py-2 text-xs text-(--text-secondary)">
            <p className="truncate font-semibold text-foreground">
              {origin.label} → {destination.label}
            </p>
          </div>

          <div>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-(--text-secondary)">
              Nazwa trasy
            </p>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {ROUTE_PRESETS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => {
                    setName(p.name);
                    setIcon(p.icon);
                    setColor(p.color);
                  }}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                    name === p.name
                      ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                      : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground"
                  }`}
                >
                  <PinnedIcon icon={p.icon} className="size-3.5" />
                  <span>{p.name}</span>
                </button>
              ))}
            </div>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={30}
              placeholder="np. Szkoła, Do domu, Siłka…"
              className="w-full rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 py-2 text-sm text-foreground outline-none focus:border-(--accent)"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-(--text-secondary)">Ikona</p>
              <div className="grid grid-cols-3 gap-1.5">
                {ICON_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setIcon(opt.id)}
                    aria-label={opt.label}
                    className={`flex h-9 items-center justify-center rounded-xl border transition ${
                      icon === opt.id
                        ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                        : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground"
                    }`}
                  >
                    <PinnedIcon icon={opt.id} className="size-4" />
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-(--text-secondary)">Kolor</p>
              <div className="grid grid-cols-3 gap-1.5">
                {(Object.keys(SAVED_ROUTE_COLORS) as SavedRouteColor[]).map((cKey) => {
                  const style = SAVED_ROUTE_COLORS[cKey];
                  return (
                    <button
                      key={cKey}
                      type="button"
                      onClick={() => setColor(cKey)}
                      aria-label={style.label}
                      className={`flex h-9 items-center justify-center rounded-xl border transition ${
                        color === cKey
                          ? `${style.border} ${style.soft}`
                          : "border-(--border-subtle) bg-(--bg-elevated) hover:border-(--border-strong)"
                      }`}
                    >
                      <span className="size-4 rounded-full" style={{ backgroundColor: style.dot }} />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSave}
            className="flex h-10 w-full items-center justify-center rounded-xl bg-(--accent) text-xs font-bold text-white transition hover:bg-(--accent-hover)"
          >
            Zapisz skrót trasy
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Modal planowania alarmu przejazdu (jak budzik — np. „Poniedziałki · Przyjazd na 12:30 · Szkoła”).
 * Ostrzega WYŁĄCZNIE gdy kurs zostanie odwołany lub pojawią się utrudnienia na trasie.
 */
export function CreateTripAlarmModal({
  origin,
  destination,
  initialTime,
  initialTimeType,
  initialDate,
  mode,
  includeTrains,
  onClose,
}: {
  origin: RecentPlaceItem;
  destination: RecentPlaceItem;
  initialTime: string;
  initialTimeType: "depart" | "arrive";
  initialDate?: string;
  mode: "optimal" | "rush" | "relaxed";
  includeTrains?: boolean;
  onClose: () => void;
}) {
  const [name, setName] = useState(destination.label.slice(0, 28));
  const [time, setTime] = useState(initialTime || "08:00");
  const [timeType, setTimeType] = useState<"depart" | "arrive">(initialTimeType);
  const [repeatMode, setRepeatMode] = useState<"weekly" | "once">("weekly");
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [oneOffDate, setOneOffDate] = useState(initialDate || "");

  const toggleDay = (dayId: number) => {
    setWeekdays((prev) => (prev.includes(dayId) ? prev.filter((d) => d !== dayId) : [...prev, dayId].sort()));
  };

  const handleSave = async () => {
    if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
      try {
        await Notification.requestPermission();
      } catch {
        // Zapisz alarm nawet bez zgody przeglądarki (zadziała baner w aplikacji)
      }
    }
    saveTripAlarm({
      name: name.trim() || destination.label,
      origin,
      destination,
      time,
      timeType,
      weekdays: repeatMode === "weekly" ? weekdays : [],
      oneOffDate: repeatMode === "once" ? oneOffDate || initialDate || null : null,
      mode,
      includeTrains,
      enabled: true,
    });
    triggerHaptic("success");
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Zaplanuj alarm przejazdu"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-(--border-strong) bg-(--bg-card) shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-(--border-subtle) px-4 py-3.5">
          <div className="flex items-center gap-2">
            <AlarmClock className="size-4 text-(--accent)" strokeWidth={2} />
            <h2 className="text-sm font-bold text-foreground">Zaplanuj przejazd (Alarm)</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij"
            className="rounded-lg p-1 text-(--text-secondary) hover:bg-(--bg-hover)"
          >
            <X className="size-4" strokeWidth={2} />
          </button>
        </div>

        <div className="space-y-3.5 p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <p className="rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 py-2 text-xs text-(--text-secondary)">
            <strong className="text-foreground">
              {origin.label} → {destination.label}
            </strong>
            <span className="mt-0.5 block text-[11px]">
              Powiadomimy wyłącznie awaryjnie — gdy odwołają kurs albo pojawią się utrudnienia ZDiTM.
            </span>
          </p>

          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={36}
            placeholder="Nazwa (np. Szkoła, Trening, Zajęcia)"
            className="w-full rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 py-2 text-sm text-foreground outline-none focus:border-(--accent)"
          />

          <div className="grid grid-cols-2 gap-2">
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setTimeType("arrive")}
                className={`rounded-lg py-1.5 ${timeType === "arrive" ? "bg-(--accent) text-white" : "text-(--text-secondary)"}`}
              >
                Przyjazd na
              </button>
              <button
                type="button"
                onClick={() => setTimeType("depart")}
                className={`rounded-lg py-1.5 ${timeType === "depart" ? "bg-(--accent) text-white" : "text-(--text-secondary)"}`}
              >
                Odjazd o
              </button>
            </div>
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 py-1.5 text-center text-sm font-bold text-foreground tabular-nums outline-none focus:border-(--accent)"
            />
          </div>

          <div className="grid grid-cols-2 gap-1 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setRepeatMode("weekly")}
              className={`rounded-lg py-1.5 ${repeatMode === "weekly" ? "bg-(--bg-card) text-foreground" : "text-(--text-secondary)"}`}
            >
              Dni tygodnia
            </button>
            <button
              type="button"
              onClick={() => setRepeatMode("once")}
              className={`rounded-lg py-1.5 ${repeatMode === "once" ? "bg-(--bg-card) text-foreground" : "text-(--text-secondary)"}`}
            >
              Konkretny dzień
            </button>
          </div>

          {repeatMode === "weekly" ? (
            <div className="grid grid-cols-7 gap-1">
              {WEEKDAY_BTNS.map((d) => {
                const active = weekdays.includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => toggleDay(d.id)}
                    className={`rounded-lg border py-1.5 text-xs font-bold transition ${
                      active
                        ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                        : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary)"
                    }`}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <input
              type="date"
              value={oneOffDate}
              onChange={(e) => setOneOffDate(e.target.value)}
              className="w-full rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 py-2 text-sm text-foreground outline-none focus:border-(--accent)"
            />
          )}

          <button
            type="button"
            disabled={repeatMode === "weekly" ? weekdays.length === 0 : !oneOffDate}
            onClick={() => void handleSave()}
            className="flex h-10 w-full items-center justify-center rounded-xl bg-(--accent) text-xs font-bold text-white transition hover:bg-(--accent-hover) disabled:opacity-45"
          >
            Włącz alarm przejazdu
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Kompaktowy jednorzędowy pasek skrótów (nazwane, kolorowe trasy z ikoną + przypięte miejsca).
 * Zero przewijania w pionie — 1 klik od razu uruchamia trasę!
 */
export function PinnedPlacesBar({
  onLaunchToPinned,
  onLaunchSavedRoute,
  activePinnedId,
}: {
  onLaunchToPinned: (item: PinnedPlaceItem) => void;
  onLaunchSavedRoute?: (route: SavedRouteItem) => void;
  activePinnedId?: string | null;
}) {
  const [items, setItems] = useState<PinnedPlaceItem[]>([]);
  const [savedRoutes, setSavedRoutes] = useState<SavedRouteItem[]>([]);
  const [addModalOpen, setAddModalOpen] = useState(false);

  useEffect(() => {
    const sync = () => {
      setItems(readPinnedPlaces());
      setSavedRoutes(readSavedRoutes());
    };
    const t = window.setTimeout(sync, 0);
    const unsub1 = subscribePinnedPlaces(sync);
    const unsub2 = subscribeSavedRoutes(sync);
    return () => {
      window.clearTimeout(t);
      unsub1();
      unsub2();
    };
  }, []);

  return (
    <>
      <div className="mb-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
        {/* Nazwane, kolorowe skróty tras (np. „Szkoła” z ikonką i kolorem) */}
        {savedRoutes.map((route) => {
          const cStyle = SAVED_ROUTE_COLORS[route.color ?? "emerald"];
          const displayLabel = route.name || `${route.origin.label} → ${route.destination.label}`;
          return (
            <button
              key={route.id}
              type="button"
              onClick={() => {
                triggerHaptic("light");
                onLaunchSavedRoute?.(route);
              }}
              title={`${route.origin.label} → ${route.destination.label}`}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition active:scale-95 ${cStyle.border} ${cStyle.soft} ${cStyle.text}`}
            >
              <PinnedIcon icon={route.icon ?? "pin"} className="size-3.5 shrink-0" />
              <span className="max-w-36 truncate text-foreground">{displayLabel}</span>
            </button>
          );
        })}

        {/* Przypięte miejsca (1 klik z GPS -> cel) */}
        {items.map((item) => {
          const isActive = activePinnedId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                triggerHaptic("light");
                onLaunchToPinned(item);
              }}
              title={`Jedź z GPS do: ${item.place.label}`}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition active:scale-95 ${
                isActive
                  ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                  : "border-(--border-subtle) bg-(--bg-card) text-foreground hover:border-(--border-strong)"
              }`}
            >
              <PinnedIcon icon={item.icon} className="size-3.5 text-(--accent-text)" />
              <span className="max-w-28 truncate">{item.name}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setAddModalOpen(true)}
          className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-dashed border-(--border-strong) bg-(--bg-card) px-2.5 py-1.5 text-xs font-semibold text-(--text-secondary) transition hover:border-(--accent-border) hover:text-(--accent-text)"
        >
          <Plus className="size-3.5" strokeWidth={2.2} />
          <span>{items.length === 0 && savedRoutes.length === 0 ? "Dodaj skrót (Dom, Szkoła…)" : "Dodaj"}</span>
        </button>
      </div>

      {addModalOpen && <AddPinnedPlaceModal onClose={() => setAddModalOpen(false)} />}
    </>
  );
}
