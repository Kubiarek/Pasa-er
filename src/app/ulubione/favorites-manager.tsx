"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Bookmark,
  MapPin,
  Pencil,
  Plus,
  Search,
  TrainFront,
  Trash2,
  TramFront,
  X,
} from "lucide-react";

import { AddPinnedPlaceModal, SaveCustomRouteModal } from "@/components/pinned-places-bar";
import { ColorPickerRow, IconPickerRow, PlaceIconGlyph } from "@/components/route-style-pickers";
import { SegmentedPillControl } from "@/components/ui-craft";
import {
  readFavoriteStops,
  readPinnedPlaces,
  readSavedRoutes,
  removePinnedPlace,
  removeSavedRoute,
  resolveRouteVisualColor,
  saveCustomRoute,
  subscribeFavoriteStops,
  subscribePinnedPlaces,
  subscribeSavedRoutes,
  toggleFavoriteStop,
  type FavoriteStopItem,
  type PinnedPlaceIcon,
  type PinnedPlaceItem,
  type RecentPlaceItem,
  type SavedRouteColor,
  type SavedRouteItem,
} from "@/lib/favorites";
import { triggerHaptic } from "@/lib/native-bridge";
import { formatStopPlatformLabel, isRailStopId } from "@/lib/rail/config";
import { searchSzczecinPois } from "@/lib/zditm/szczecin-poi";

type SavedTab = "routes" | "places";

function buildPlannerUrl(origin: RecentPlaceItem, destination: RecentPlaceItem): string {
  const sp = new URLSearchParams();
  sp.set("from", origin.label);
  if (!origin.stopName && typeof origin.latitude === "number" && typeof origin.longitude === "number") {
    sp.set("fromLat", origin.latitude.toFixed(5));
    sp.set("fromLon", origin.longitude.toFixed(5));
  }
  if (origin.isRail) sp.set("fromRail", "1");
  sp.set("to", destination.label);
  if (!destination.stopName && typeof destination.latitude === "number" && typeof destination.longitude === "number") {
    sp.set("toLat", destination.latitude.toFixed(5));
    sp.set("toLon", destination.longitude.toFixed(5));
  }
  if (destination.isRail) sp.set("toRail", "1");
  sp.set("prefill", "1");
  return `/?${sp.toString()}`;
}

function QuickPlaceSelector({
  label,
  value,
  pinnedPlaces,
  onChange,
}: {
  label: string;
  value: RecentPlaceItem | null;
  pinnedPlaces: PinnedPlaceItem[];
  onChange: (place: RecentPlaceItem | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<RecentPlaceItem[]>([]);
  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const localPois: RecentPlaceItem[] = searchSzczecinPois(trimmed).map((p) => ({
        label: p.label,
        subtitle: p.subtitle,
        latitude: p.latitude,
        longitude: p.longitude,
        kind: "place",
      }));
      try {
        const [stopsRes, geoRes] = await Promise.all([
          fetch(`/api/zditm/search?mode=planner&q=${encodeURIComponent(trimmed)}`, { signal: controller.signal }).catch(
            () => null,
          ),
          fetch(`/api/plan/geocode?q=${encodeURIComponent(trimmed)}`, { signal: controller.signal }).catch(() => null),
        ]);
        if (controller.signal.aborted) return;
        const merged: RecentPlaceItem[] = [];
        const seenPlaceLabels = new Set<string>();
        if (stopsRes?.ok) {
          const sp = (await stopsRes.json()) as {
            results?: { label: string; subtitle?: string; stopName: string; isRail?: boolean; latitude?: number; longitude?: number }[];
          };
          for (const s of sp.results ?? []) {
            merged.push({
              label: s.label,
              subtitle: s.subtitle,
              stopName: s.stopName,
              isRail: Boolean(s.isRail),
              latitude: s.latitude,
              longitude: s.longitude,
              kind: "stop",
            });
          }
        }
        for (const p of localPois) {
          seenPlaceLabels.add(p.label.toLowerCase());
          merged.push(p);
        }
        if (geoRes?.ok) {
          const gp = (await geoRes.json()) as {
            results?: { label: string; subtitle: string; latitude: number; longitude: number }[];
          };
          for (const g of gp.results ?? []) {
            if (seenPlaceLabels.has(g.label.toLowerCase())) continue;
            seenPlaceLabels.add(g.label.toLowerCase());
            merged.push({
              label: g.label,
              subtitle: g.subtitle,
              latitude: g.latitude,
              longitude: g.longitude,
              kind: "place",
            });
          }
        }
        setResults(merged.slice(0, 6));
      } catch {
        setResults(localPois);
      }
    }, 180);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [trimmed]);

  return (
    <div className="space-y-1.5">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-(--text-secondary)">{label}</p>
      {pinnedPlaces.length > 0 && !value && (
        <div className="flex flex-wrap gap-1.5">
          {pinnedPlaces.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onChange(p.place)}
              className="inline-flex items-center gap-1 rounded-lg border border-(--border-subtle) bg-(--bg-elevated) px-2 py-1 text-xs font-semibold text-foreground hover:border-(--accent-border)"
            >
              <PlaceIconGlyph icon={p.icon} className="size-3 text-(--accent-text)" />
              <span>{p.name}</span>
            </button>
          ))}
        </div>
      )}

      {value ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-(--accent-border) bg-(--accent-soft) px-3 py-2 text-xs">
          <span className="truncate font-semibold text-foreground">{value.label}</span>
          <button
            type="button"
            onClick={() => onChange(null)}
            className="rounded p-0.5 text-(--text-secondary) hover:text-foreground"
            aria-label="Zmień"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : (
        <div>
          <div className="flex items-center gap-2 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 py-2 focus-within:border-(--accent)">
            <Search className="size-3.5 text-(--text-muted)" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (e.target.value.trim().length < 2) setResults([]);
              }}
              placeholder="Wpisz miejsce, przystanek lub np. SCI, Galaxy…"
              className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-(--text-muted)"
            />
          </div>
          {results.length > 0 && (
            <ul className="mt-1 max-h-40 divide-y divide-(--border-subtle) overflow-y-auto rounded-xl border border-(--border-subtle) bg-(--bg-elevated)">
              {results.map((r, i) => (
                <li key={`${r.label}-${i}`}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange(r);
                      setQuery("");
                      setResults([]);
                    }}
                    className="w-full px-3 py-2 text-left text-xs hover:bg-(--bg-hover)"
                  >
                    <span className="block truncate font-semibold text-foreground">{r.label}</span>
                    {r.subtitle && <span className="block truncate text-[10px] text-(--text-secondary)">{r.subtitle}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** Spójna wyszukiwarka do przypinania przystanku ZDiTM / stacji kolejowej bezpośrednio w zakładce Zapisane -> Miejsca. */
function AddFavoriteStopInline({
  existingStopIds,
  onClose,
}: {
  existingStopIds: Set<string>;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ label: string; detail: string; stopId: string }[]>([]);
  const [searching, setSearching] = useState(false);
  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/zditm/search?q=${encodeURIComponent(trimmed)}`, { signal: controller.signal });
        if (!res.ok || controller.signal.aborted) return;
        const json = (await res.json()) as {
          results?: { type: "line" | "stop"; label: string; detail: string; href: string }[];
        };
        const stops = (json.results ?? [])
          .filter((r) => r.type === "stop" && r.href.startsWith("/przystanek/"))
          .map((r) => ({
            label: r.label,
            detail: r.detail,
            stopId: decodeURIComponent(r.href.replace(/^\/przystanek\//, "")),
          }))
          .slice(0, 8);
        setResults(stops);
      } catch {
        // Ignoruj anulowane
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 180);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [trimmed]);

  return (
    <div className="space-y-2 rounded-2xl border border-(--border-strong) bg-(--bg-card) p-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-bold text-foreground">Przypnij przystanek ZDiTM lub stację kolejową</p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Zamknij"
          className="rounded-lg p-1 text-(--text-muted) hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="flex items-center gap-2 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 py-2 focus-within:border-(--accent)">
        <Search className="size-3.5 text-(--text-muted)" />
        <input
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (e.target.value.trim().length < 2) setResults([]);
          }}
          placeholder="Wpisz nazwę przystanku lub numer słupka (np. Plac Rodła, 11532, Stargard)…"
          className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-(--text-muted)"
          autoFocus
        />
      </div>
      {searching && <p className="text-[11px] text-(--text-secondary)">Szukam przystanków…</p>}
      {results.length > 0 && (
        <ul className="max-h-48 divide-y divide-(--border-subtle) overflow-y-auto rounded-xl border border-(--border-subtle) bg-(--bg-elevated)">
          {results.map((st) => {
            const already = existingStopIds.has(st.stopId);
            const rail = isRailStopId(st.stopId);
            return (
              <li key={st.stopId}>
                <button
                  type="button"
                  onClick={() => {
                    if (!already) {
                      toggleFavoriteStop({ stopId: st.stopId, name: st.label });
                      triggerHaptic("success");
                    }
                    onClose();
                  }}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-(--bg-hover)"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {rail ? (
                      <TrainFront className="size-3.5 shrink-0 text-[#EA580C]" />
                    ) : (
                      <TramFront className="size-3.5 shrink-0 text-(--accent-text)" />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-foreground">{st.label}</span>
                      <span className="block truncate text-[10px] text-(--text-secondary)">{st.detail}</span>
                    </span>
                  </span>
                  <span className="shrink-0 text-[11px] font-bold text-(--accent-text)">
                    {already ? "Przypięty" : "+ Przypnij"}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function FavoritesManager() {
  const router = useRouter();
  const [tab, setTab] = useState<SavedTab>("routes");
  const [savedRoutes, setSavedRoutes] = useState<SavedRouteItem[]>([]);
  const [pinnedPlaces, setPinnedPlaces] = useState<PinnedPlaceItem[]>([]);
  const [favoriteStops, setFavoriteStops] = useState<FavoriteStopItem[]>([]);

  const [addPlaceOpen, setAddPlaceOpen] = useState(false);
  const [addStopOpen, setAddStopOpen] = useState(false);
  const [routeBuilderOpen, setRouteBuilderOpen] = useState(false);
  const [editingRoute, setEditingRoute] = useState<SavedRouteItem | null>(null);
  const [collapsingKeys, setCollapsingKeys] = useState<Set<string>>(() => new Set());

  // Kreator nowej własnej trasy (nazwa + 18 ikon + color picker + Skąd -> Dokąd)
  const [rName, setRName] = useState("");
  const [rIcon, setRIcon] = useState<PinnedPlaceIcon>("school");
  const [rColor, setRColor] = useState<SavedRouteColor>("blue");
  const [rCustomHex, setRCustomHex] = useState<string | undefined>(undefined);
  const [rOrigin, setROrigin] = useState<RecentPlaceItem | null>(null);
  const [rDest, setRDest] = useState<RecentPlaceItem | null>(null);

  useEffect(() => {
    const sync = () => {
      setSavedRoutes(readSavedRoutes());
      setPinnedPlaces(readPinnedPlaces());
      setFavoriteStops(readFavoriteStops());
    };
    const t = window.setTimeout(sync, 0);
    const u1 = subscribeSavedRoutes(sync);
    const u2 = subscribePinnedPlaces(sync);
    const u3 = subscribeFavoriteStops(sync);
    return () => {
      window.clearTimeout(t);
      u1();
      u2();
      u3();
    };
  }, []);

  const handleCreateRoute = () => {
    if (!rOrigin || !rDest) return;
    saveCustomRoute({
      name: rName.trim() || rDest.label.slice(0, 24),
      icon: rIcon,
      color: rColor,
      customColorHex: rCustomHex,
      origin: rOrigin,
      destination: rDest,
    });
    triggerHaptic("success");
    setRName("");
    setRCustomHex(undefined);
    setROrigin(null);
    setRDest(null);
    setRouteBuilderOpen(false);
  };

  const collapseAndRun = (key: string, action: () => void) => {
    setCollapsingKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    window.setTimeout(() => {
      action();
      setCollapsingKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }, 210);
  };

  const existingStopIds = new Set(favoriteStops.map((s) => s.stopId));

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">Zapisane</h1>
          <p className="text-xs text-(--text-secondary)">
            Twoje skróty tras (1 klik) oraz przypięte miejsca i tablice przystanków
          </p>
        </div>

        <SegmentedPillControl
          value={tab}
          onChange={setTab}
          className="w-full bg-(--bg-card) sm:w-auto sm:min-w-68"
          buttonClassName="py-2 text-xs"
          options={[
            {
              id: "routes",
              label: (
                <>
                  <Bookmark className="size-3.5" strokeWidth={2} />
                  <span>Trasy ({savedRoutes.length})</span>
                </>
              ),
            },
            {
              id: "places",
              label: (
                <>
                  <MapPin className="size-3.5" strokeWidth={2} />
                  <span>Miejsca ({pinnedPlaces.length + favoriteStops.length})</span>
                </>
              ),
            },
          ]}
        />
      </div>

      {/* TAB 1: NAZWANE, KOLOROWE TRASY Z EDYCJĄ */}
      {tab === "routes" && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setRouteBuilderOpen((prev) => !prev)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-(--accent) px-3.5 text-xs font-bold text-white transition hover:bg-(--accent-hover)"
            >
              <Plus className="size-4" strokeWidth={2.2} />
              <span>Nowa trasa</span>
            </button>
          </div>

          {routeBuilderOpen && (
            <div className="space-y-3.5 rounded-2xl border border-(--border-strong) bg-(--bg-card) p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-foreground">Utwórz własny skrót trasy</h2>
                <button
                  type="button"
                  onClick={() => setRouteBuilderOpen(false)}
                  className="rounded-lg p-1 text-(--text-secondary) hover:bg-(--bg-hover)"
                >
                  <X className="size-4" />
                </button>
              </div>

              <input
                type="text"
                value={rName}
                onChange={(e) => setRName(e.target.value)}
                maxLength={30}
                placeholder="Nazwa (np. Szkoła, Do domu, Siłka, Praca)"
                className="w-full rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3 py-2 text-sm text-foreground outline-none focus:border-(--accent)"
              />

              <div className="grid gap-3 sm:grid-cols-2">
                <QuickPlaceSelector
                  label="Skąd"
                  value={rOrigin}
                  pinnedPlaces={pinnedPlaces}
                  onChange={setROrigin}
                />
                <QuickPlaceSelector
                  label="Dokąd"
                  value={rDest}
                  pinnedPlaces={pinnedPlaces}
                  onChange={setRDest}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-(--text-secondary)">
                    Ikona
                  </p>
                  <IconPickerRow value={rIcon} onChange={setRIcon} />
                </div>
                <div>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-(--text-secondary)">
                    Kolor
                  </p>
                  <ColorPickerRow
                    color={rColor}
                    customHex={rCustomHex}
                    onChange={(next) => {
                      setRColor(next.color);
                      setRCustomHex(next.customColorHex);
                    }}
                  />
                </div>
              </div>

              <button
                type="button"
                disabled={!rOrigin || !rDest}
                onClick={handleCreateRoute}
                className="flex h-10 w-full items-center justify-center rounded-xl bg-(--accent) text-xs font-bold text-white transition hover:bg-(--accent-hover) disabled:opacity-45"
              >
                Zapisz trasę
              </button>
            </div>
          )}

          {savedRoutes.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-(--border-strong) bg-(--bg-card) p-6 text-center">
              <p className="text-sm font-semibold text-foreground">Brak zapisanych tras</p>
              <p className="mt-1 text-xs text-(--text-secondary)">
                Dodaj np. „Szkoła” (Dom → SCI) z własną ikoną i kolorem, żeby wstawiać ją 1 kliknięciem do planera.
              </p>
            </div>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {savedRoutes.map((route) => {
                const vis = resolveRouteVisualColor(route.color, route.customColorHex);
                const collapseKey = `route:${route.id}`;
                return (
                  <div
                    key={route.id}
                    data-collapsing={collapsingKeys.has(collapseKey) ? "true" : undefined}
                    className="pasazer-collapsible"
                  >
                    <div>
                      <div
                        style={{ backgroundColor: vis.softBg, borderColor: vis.borderColor }}
                        className="flex items-center justify-between gap-2 rounded-2xl border p-3.5 transition"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic("light");
                            router.push(buildPlannerUrl(route.origin, route.destination));
                          }}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          <span
                            className="flex size-10 shrink-0 items-center justify-center rounded-lg text-white shadow-xs"
                            style={{ backgroundColor: vis.hex }}
                          >
                            <PlaceIconGlyph icon={route.icon ?? "pin"} className="size-5" />
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-foreground">
                              {route.name || route.destination.label}
                            </p>
                            <p className="truncate text-[11px] text-(--text-secondary)">
                              {route.origin.label} → {route.destination.label}
                            </p>
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic("selection");
                              setEditingRoute(route);
                            }}
                            aria-label="Edytuj trasę"
                            title="Edytuj nazwę, ikonę lub kolor"
                            className="inline-flex size-10 items-center justify-center rounded-lg text-(--text-secondary) hover:bg-(--bg-card) hover:text-foreground sm:size-9"
                          >
                            <Pencil className="size-4" strokeWidth={2} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic("light");
                              collapseAndRun(collapseKey, () => removeSavedRoute(route.id));
                            }}
                            aria-label="Usuń trasę"
                            className="inline-flex size-10 items-center justify-center rounded-lg text-(--text-muted) hover:bg-(--bg-card) hover:text-(--danger-text) sm:size-9"
                          >
                            <Trash2 className="size-4" strokeWidth={2} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: SPÓJNE MIEJSCA I TABLICE PRZYSTANKÓW */}
      {tab === "places" && (
        <div className="space-y-5">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-(--text-secondary)">
                  Moje miejsca ({pinnedPlaces.length})
                </h2>
                <p className="text-[11px] text-(--text-muted)">
                  Szybki wybór w polach Skąd / Dokąd oraz 1-klik z ekranu głównego
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddPlaceOpen(true)}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-(--accent-border) bg-(--accent-soft) px-3 text-xs font-bold text-(--accent-text)"
              >
                <Plus className="size-3.5" />
                <span>Dodaj miejsce</span>
              </button>
            </div>

            {pinnedPlaces.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-(--border-strong) bg-(--bg-card) p-4 text-xs text-(--text-secondary)">
                Zapisz np. Dom, Szkoła, Praca, Siłka — pojawią się od razu w podpowiedziach przy kliknięciu Skąd / Dokąd
                oraz jako skróty na ekranie głównym.
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {pinnedPlaces.map((p) => {
                  const collapseKey = `place:${p.id}`;
                  return (
                    <div
                      key={p.id}
                      data-collapsing={collapsingKeys.has(collapseKey) ? "true" : undefined}
                      className="pasazer-collapsible"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-3">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-(--accent-soft) text-(--accent-text)">
                              <PlaceIconGlyph icon={p.icon} className="size-4" />
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold text-foreground">{p.name}</p>
                              <p className="truncate text-[11px] text-(--text-secondary)">{p.place.label}</p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic("light");
                              collapseAndRun(collapseKey, () => removePinnedPlace(p.id));
                            }}
                            aria-label="Usuń miejsce"
                            className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-(--text-muted) hover:bg-(--bg-hover) hover:text-(--danger-text) sm:size-9"
                          >
                            <Trash2 className="size-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-(--text-secondary)">
                  Przypięte tablice przystanków ({favoriteStops.length})
                </h2>
                <p className="text-[11px] text-(--text-muted)">
                  Odjazdy na żywo pod ręką na ekranie głównym i szybki podgląd stanowisk
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddStopOpen((prev) => !prev)}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-(--border-strong) bg-(--bg-card) px-3 text-xs font-bold text-foreground hover:border-(--accent-border)"
              >
                <Plus className="size-3.5" />
                <span>Przypnij przystanek</span>
              </button>
            </div>

            {addStopOpen && (
              <AddFavoriteStopInline existingStopIds={existingStopIds} onClose={() => setAddStopOpen(false)} />
            )}

            {favoriteStops.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-(--border-strong) bg-(--bg-card) p-4 text-xs text-(--text-secondary)">
                Kliknij „Przypnij przystanek” powyżej albo gwiazdkę na stronie dowolnego przystanku/dworca, aby widzieć
                jego odjazdy na żywo.
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {favoriteStops.map((stop) => {
                  const rail = isRailStopId(stop.stopId);
                  const collapseKey = `stop:${stop.stopId}`;
                  return (
                    <div
                      key={stop.stopId}
                      data-collapsing={collapsingKeys.has(collapseKey) ? "true" : undefined}
                      className="pasazer-collapsible"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-3">
                          <Link
                            href={`/przystanek/${encodeURIComponent(stop.stopId)}`}
                            className="flex min-w-0 flex-1 items-center gap-2.5 hover:text-(--accent-text)"
                          >
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-(--bg-elevated) text-(--text-secondary)">
                              {rail ? <TrainFront className="size-4 text-[#EA580C]" /> : <TramFront className="size-4" />}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold text-foreground">{stop.name}</p>
                              <p className="truncate font-mono text-[11px] text-(--text-secondary)">
                                {formatStopPlatformLabel(stop.stopId) ?? "Stacja kolejowa"}
                              </p>
                            </div>
                            <ArrowRight className="ml-auto size-3.5 shrink-0 text-(--text-muted)" />
                          </Link>
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic("light");
                              collapseAndRun(collapseKey, () => toggleFavoriteStop(stop));
                            }}
                            aria-label="Odepnij przystanek"
                            className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-(--text-muted) hover:bg-(--bg-hover) hover:text-(--danger-text) sm:size-9"
                          >
                            <Trash2 className="size-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {addPlaceOpen && <AddPinnedPlaceModal onClose={() => setAddPlaceOpen(false)} />}

      {editingRoute && (
        <SaveCustomRouteModal
          origin={editingRoute.origin}
          destination={editingRoute.destination}
          existingRoute={editingRoute}
          onClose={() => setEditingRoute(null)}
        />
      )}
    </section>
  );
}
