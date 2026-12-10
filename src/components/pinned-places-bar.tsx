"use client";

import { useEffect, useState } from "react";
import {
  Briefcase,
  Dumbbell,
  GraduationCap,
  Heart,
  Home,
  MapPin,
  Plus,
  Route as RouteIcon,
  Search,
  Trash2,
  TramFront,
  X,
} from "lucide-react";

import {
  readPinnedPlaces,
  readSavedRoutes,
  removePinnedPlace,
  removeSavedRoute,
  savePinnedPlace,
  subscribePinnedPlaces,
  subscribeSavedRoutes,
  type PinnedPlaceIcon,
  type PinnedPlaceItem,
  type RecentPlaceItem,
  type SavedRouteItem,
} from "@/lib/favorites";
import { triggerHaptic } from "@/lib/native-bridge";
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

const PRESETS: { name: string; icon: PinnedPlaceIcon }[] = [
  { name: "Dom", icon: "home" },
  { name: "Szkoła", icon: "school" },
  { name: "Praca", icon: "work" },
  { name: "Siłka", icon: "gym" },
];

const ICON_OPTIONS: { id: PinnedPlaceIcon; label: string }[] = [
  { id: "home", label: "Dom" },
  { id: "school", label: "Szkoła" },
  { id: "work", label: "Praca" },
  { id: "gym", label: "Siłka" },
  { id: "pin", label: "Punkt" },
  { id: "heart", label: "Ulubione" },
];

type PreviewCacheEntry = { savedAt: number; clock: string; line: string };
const PREVIEW_TTL_MS = 90_000;
const previewCache = new Map<string, PreviewCacheEntry>();

type SuggestionItem = {
  key: string;
  kind: "stop" | "place";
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
        const [stopsRes, geoRes] = await Promise.all([
          fetch(`/api/zditm/search?mode=planner&q=${encodeURIComponent(trimmed)}`, { signal: controller.signal }).catch(
            () => null,
          ),
          fetch(`/api/plan/geocode?q=${encodeURIComponent(trimmed)}`, { signal: controller.signal }).catch(() => null),
        ]);
        if (controller.signal.aborted) return;

        const next: SuggestionItem[] = [];
        if (stopsRes?.ok) {
          const sp = (await stopsRes.json()) as {
            results?: { label: string; subtitle?: string; stopName: string; latitude?: number; longitude?: number }[];
          };
          for (const s of sp.results ?? []) {
            next.push({
              key: `stop:${s.stopName}`,
              kind: "stop",
              label: s.label,
              subtitle: s.subtitle ?? "Przystanek ZDiTM",
              place: {
                label: s.label,
                subtitle: s.subtitle,
                stopName: s.stopName,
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
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 260);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [trimmed]);

  const handleSave = () => {
    if (!chosenPlace) return;
    savePinnedPlace({
      name: name.trim() || chosenPlace.label,
      icon,
      place: chosenPlace,
    });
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
          <div className="flex items-center justify-between border-b border-(--border-subtle) px-4 py-3">
            <h2 className="text-sm font-bold text-foreground">Dodaj przypięte miejsce</h2>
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
            {/* Presety nazwy */}
            <div>
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-(--text-secondary)">
                Etykieta miejsca
              </span>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {PRESETS.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => {
                      setName(preset.name);
                      setIcon(preset.icon);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                      name === preset.name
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
                id="pinned-place-name"
                name="pinned-place-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Własna nazwa (np. Dom, Uczelnia, Siłka)…"
                className="mt-2 h-10 w-full rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 text-base text-foreground outline-none placeholder:text-(--text-muted) focus:border-(--accent) sm:text-sm"
              />
            </div>

            {/* Wybór ikony */}
            <div>
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-(--text-secondary)">
                Ikona
              </span>
              <div className="mt-1.5 grid grid-cols-6 gap-1.5">
                {ICON_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    title={opt.label}
                    aria-label={opt.label}
                    onClick={() => setIcon(opt.id)}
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

            {/* Wybór adresu / przystanku / punktu z mapy */}
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-(--text-secondary)">
                  Adres, przystanek lub punkt
                </span>
                <button
                  type="button"
                  onClick={() => setMapPickerOpen(true)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-(--accent-text) hover:underline"
                >
                  <MapPin className="size-3.5" strokeWidth={2} />
                  <span>Wskaż na mapie</span>
                </button>
              </div>

              {chosenPlace ? (
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-(--accent-border) bg-(--accent-soft) px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-foreground">{chosenPlace.label}</p>
                    {chosenPlace.subtitle && (
                      <p className="truncate text-[11px] text-(--text-secondary)">{chosenPlace.subtitle}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setChosenPlace(null)}
                    className="rounded-lg p-1 text-(--text-secondary) hover:text-foreground"
                  >
                    <X className="size-4" strokeWidth={2} />
                  </button>
                </div>
              ) : (
                <>
                  <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 focus-within:border-(--accent)">
                    <Search className="size-4 shrink-0 text-(--text-muted)" strokeWidth={1.9} />
                    <input
                      id="pinned-place-query"
                      name="pinned-place-query"
                      type="text"
                      value={query}
                      onChange={(e) => {
                        const v = e.target.value;
                        setQuery(v);
                        if (v.trim().length < 2) {
                          setSuggestions([]);
                          setSearching(false);
                        }
                      }}
                      placeholder="np. Genewska 36, Plac Rodła, Wyszyńskiego…"
                      autoComplete="off"
                      className="h-10 min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-(--text-muted) sm:text-sm"
                    />
                  </div>
                  {trimmed.length >= 2 && (
                    <div className="mt-2 max-h-44 overflow-y-auto rounded-xl border border-(--border-subtle) bg-(--bg-elevated) divide-y divide-(--border-subtle)">
                      {searching && suggestions.length === 0 ? (
                        <p className="px-3 py-2.5 text-xs text-(--text-secondary)">Szukam…</p>
                      ) : suggestions.length === 0 ? (
                        <p className="px-3 py-2.5 text-xs text-(--text-secondary)">Brak pasujących miejsc.</p>
                      ) : (
                        suggestions.map((item) => (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() => {
                              setChosenPlace(item.place);
                              setQuery("");
                              setSuggestions([]);
                            }}
                            className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-(--bg-hover)"
                          >
                            {item.kind === "stop" ? (
                              <TramFront className="size-3.5 shrink-0 text-(--accent)" strokeWidth={1.9} />
                            ) : (
                              <MapPin className="size-3.5 shrink-0 text-(--text-secondary)" strokeWidth={1.9} />
                            )}
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-semibold text-foreground">
                                {item.label}
                              </span>
                              <span className="block truncate text-[11px] text-(--text-secondary)">
                                {item.subtitle}
                              </span>
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            <button
              type="button"
              disabled={!chosenPlace}
              onClick={handleSave}
              className="h-11 w-full rounded-xl bg-(--accent) text-sm font-bold text-white transition hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-45"
            >
              Zapisz przypięte miejsce
            </button>
          </div>
        </div>
      </div>

      {mapPickerOpen && (
        <MapPointPickerModal
          title="Wskaż przypięte miejsce na mapie"
          onClose={() => setMapPickerOpen(false)}
          onConfirm={(pt) => {
            setChosenPlace({
              label: pt.label,
              subtitle: pt.subtitle,
              latitude: pt.latitude,
              longitude: pt.longitude,
              kind: "place",
            });
            setMapPickerOpen(false);
          }}
        />
      )}
    </>
  );
}

export function PinnedPlacesBar({
  onLaunchToPinned,
  onLaunchSavedRoute,
  activePinnedId,
}: {
  onLaunchToPinned: (item: PinnedPlaceItem) => void;
  onLaunchSavedRoute?: (route: SavedRouteItem) => void;
  activePinnedId?: string | null;
}) {
  const [places, setPlaces] = useState<PinnedPlaceItem[]>([]);
  const [savedRoutes, setSavedRoutes] = useState<SavedRouteItem[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [previews, setPreviews] = useState<Record<string, { clock: string; line: string }>>({});

  useEffect(() => {
    const t = window.setTimeout(() => {
      setPlaces(readPinnedPlaces());
      setSavedRoutes(readSavedRoutes());
    }, 0);
    const unsubPlaces = subscribePinnedPlaces(() => setPlaces(readPinnedPlaces()));
    const unsubRoutes = subscribeSavedRoutes(() => setSavedRoutes(readSavedRoutes()));
    return () => {
      window.clearTimeout(t);
      unsubPlaces();
      unsubRoutes();
    };
  }, []);

  // Jeśli użytkownik ma już przyznane uprawnienie GPS, delikatnie dociągnij podgląd najbliższego odjazdu (z cache 90 s)
  useEffect(() => {
    if (places.length === 0 || typeof navigator === "undefined" || !navigator.geolocation) return;
    let active = true;

    async function loadGpsPreviews() {
      try {
        if (!navigator.permissions?.query) return;
        const perm = await navigator.permissions.query({ name: "geolocation" });
        if (!active || perm.state !== "granted") return;
      } catch {
        return;
      }

      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          if (!active) return;
          const origin = {
            label: "Moja lokalizacja",
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          };
          const targets = places.slice(0, 3);
          for (const item of targets) {
            if (!active) break;
            const cached = previewCache.get(item.id);
            if (cached && Date.now() - cached.savedAt < PREVIEW_TTL_MS) {
              setPreviews((prev) => ({ ...prev, [item.id]: { clock: cached.clock, line: cached.line } }));
              continue;
            }
            try {
              const res = await fetch("/api/plan/route", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ origin, destination: item.place, mode: "optimal" }),
              });
              if (!res.ok || !active) continue;
              const payload = (await res.json()) as {
                journeys?: { totalDepartureSeconds: number; legs: { line: string }[] }[];
              };
              const first = payload.journeys?.[0];
              if (first && first.legs[0]) {
                const norm = ((Math.round(first.totalDepartureSeconds) % 86_400) + 86_400) % 86_400;
                const clock = `${String(Math.floor(norm / 3600)).padStart(2, "0")}:${String(Math.floor((norm % 3600) / 60)).padStart(2, "0")}`;
                const entry = { clock, line: first.legs[0].line };
                previewCache.set(item.id, { savedAt: Date.now(), ...entry });
                setPreviews((prev) => ({ ...prev, [item.id]: entry }));
              }
            } catch {
              // Ignoruj błędy podglądu
            }
          }
        },
        () => undefined,
        { maximumAge: 120_000, timeout: 6_000 },
      );
    }

    void loadGpsPreviews();
    return () => {
      active = false;
    };
  }, [places]);

  return (
    <div className="mb-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
      {places.map((item) => {
        const preview = previews[item.id];
        const isActive = activePinnedId === item.id;
        return (
          <div key={item.id} className="relative flex shrink-0 items-center">
            <button
              type="button"
              onClick={() => {
                if (editMode) return;
                triggerHaptic("light");
                onLaunchToPinned(item);
              }}
              title={`Jedź z GPS do: ${item.place.label}`}
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                isActive
                  ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                  : "border-(--border-subtle) bg-(--bg-card) text-foreground hover:border-(--border-strong) hover:bg-(--bg-elevated)"
              }`}
            >
              <PinnedIcon icon={item.icon} className="size-3.5 text-(--accent)" />
              <span className="max-w-27.5 truncate">{item.name}</span>
              {preview && !editMode && (
                <span className="ml-0.5 rounded-md bg-(--bg-elevated) px-1.5 py-0.5 text-[10px] font-bold text-(--text-secondary) tabular-nums">
                  {preview.line} · {preview.clock}
                </span>
              )}
            </button>
            {editMode && (
              <button
                type="button"
                onClick={() => removePinnedPlace(item.id)}
                aria-label={`Usuń ${item.name}`}
                className="-ml-2 inline-flex size-6 items-center justify-center rounded-full border border-(--danger-border) bg-(--bg-card) text-(--danger-text)"
              >
                <Trash2 className="size-3" strokeWidth={2} />
              </button>
            )}
          </div>
        );
      })}

      {/* Zapisane trasy 1-klik (bez podglądu odjazdów — jedno kliknięcie od razu odpala wyszukiwanie!) */}
      {onLaunchSavedRoute &&
        savedRoutes.map((route) => (
          <div key={route.id} className="relative flex shrink-0 items-center">
            <button
              type="button"
              onClick={() => {
                if (editMode) return;
                triggerHaptic("light");
                onLaunchSavedRoute(route);
              }}
              title={`Uruchom zapisaną trasę: ${route.origin.label} → ${route.destination.label}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-(--border-subtle) bg-(--bg-card) px-2.5 text-xs font-semibold text-foreground transition hover:border-(--accent-border) hover:bg-(--bg-elevated)"
            >
              <RouteIcon className="size-3.5 shrink-0 text-(--info-text)" strokeWidth={2} />
              <span className="max-w-22 truncate">{route.origin.label}</span>
              <span className="text-(--text-muted)">→</span>
              <span className="max-w-22 truncate">{route.destination.label}</span>
            </button>
            {editMode && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic("warning");
                  removeSavedRoute(route.id);
                }}
                aria-label={`Usuń trasę ${route.origin.label} – ${route.destination.label}`}
                className="-ml-2 inline-flex size-6 items-center justify-center rounded-full border border-(--danger-border) bg-(--bg-card) text-(--danger-text)"
              >
                <Trash2 className="size-3" strokeWidth={2} />
              </button>
            )}
          </div>
        ))}

      <button
        type="button"
        onClick={() => {
          triggerHaptic("selection");
          setAddOpen(true);
        }}
        className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-dashed border-(--border-strong) bg-transparent px-3 text-xs font-semibold text-(--text-secondary) transition hover:border-(--accent-border) hover:text-(--accent-text)"
      >
        <Plus className="size-3.5" strokeWidth={2} />
        <span>{places.length === 0 && savedRoutes.length === 0 ? "Przypnij miejsce (Dom, Praca…)" : "Dodaj"}</span>
      </button>

      {(places.length > 0 || savedRoutes.length > 0) && (
        <button
          type="button"
          onClick={() => {
            triggerHaptic("selection");
            setEditMode((prev) => !prev);
          }}
          className="ml-auto shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium text-(--text-muted) transition hover:text-foreground"
        >
          {editMode ? "Gotowe" : "Edytuj"}
        </button>
      )}

      {addOpen && <AddPinnedPlaceModal onClose={() => setAddOpen(false)} />}
    </div>
  );
}
