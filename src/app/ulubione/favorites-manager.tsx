"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Bookmark,
  MapPin,
  Plus,
  Search,
  Trash2,
  TramFront,
  X,
} from "lucide-react";

import { AddPinnedPlaceModal, ICON_OPTIONS, PinnedIcon } from "@/components/pinned-places-bar";
import {
  readFavoriteStops,
  readPinnedPlaces,
  readSavedRoutes,
  removePinnedPlace,
  removeSavedRoute,
  saveCustomRoute,
  SAVED_ROUTE_COLORS,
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
import { formatStopPlatformLabel } from "@/lib/rail/config";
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
        const merged: RecentPlaceItem[] = [...localPois];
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
        if (geoRes?.ok) {
          const gp = (await geoRes.json()) as {
            results?: { label: string; subtitle: string; latitude: number; longitude: number }[];
          };
          for (const g of gp.results ?? []) {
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
              <PinnedIcon icon={p.icon} className="size-3 text-(--accent-text)" />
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

export function FavoritesManager() {
  const router = useRouter();
  const [tab, setTab] = useState<SavedTab>("routes");
  const [savedRoutes, setSavedRoutes] = useState<SavedRouteItem[]>([]);
  const [pinnedPlaces, setPinnedPlaces] = useState<PinnedPlaceItem[]>([]);
  const [favoriteStops, setFavoriteStops] = useState<FavoriteStopItem[]>([]);

  const [addPlaceOpen, setAddPlaceOpen] = useState(false);
  const [routeBuilderOpen, setRouteBuilderOpen] = useState(false);

  // Stan prostego kreatora własnej trasy (nazwa + ikona + kolor + Skąd -> Dokąd)
  const [rName, setRName] = useState("");
  const [rIcon, setRIcon] = useState<PinnedPlaceIcon>("school");
  const [rColor, setRColor] = useState<SavedRouteColor>("blue");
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
      origin: rOrigin,
      destination: rDest,
    });
    triggerHaptic("success");
    setRName("");
    setROrigin(null);
    setRDest(null);
    setRouteBuilderOpen(false);
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">Zapisane</h1>
          <p className="text-xs text-(--text-secondary)">
            Twoje skróty tras (1 klik) i przypięte miejsca
          </p>
        </div>

        {/* 2 czyste zakładki: Trasy i Miejsca */}
        <div className="grid w-full grid-cols-2 gap-1 rounded-xl border border-(--border-subtle) bg-(--bg-card) p-1 text-xs font-semibold sm:w-auto">
          {(
            [
              { id: "routes", label: `Trasy (${savedRoutes.length})`, icon: Bookmark },
              { id: "places", label: `Miejsca (${pinnedPlaces.length + favoriteStops.length})`, icon: MapPin },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  triggerHaptic("selection");
                  setTab(item.id);
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 transition ${
                  tab === item.id
                    ? "bg-(--accent) text-white"
                    : "text-(--text-secondary) hover:text-foreground"
                }`}
              >
                <Icon className="size-3.5" strokeWidth={2} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: NAZWANE, KOLOROWE TRASY (1 KLIK) */}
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
            <div className="space-y-3 rounded-2xl border border-(--border-strong) bg-(--bg-card) p-4">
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
                  <div className="grid grid-cols-6 gap-1.5">
                    {ICON_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setRIcon(opt.id)}
                        className={`flex h-9 items-center justify-center rounded-xl border transition ${
                          rIcon === opt.id
                            ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                            : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary)"
                        }`}
                      >
                        <PinnedIcon icon={opt.id} className="size-4" />
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-(--text-secondary)">
                    Kolor
                  </p>
                  <div className="grid grid-cols-6 gap-1.5">
                    {(Object.keys(SAVED_ROUTE_COLORS) as SavedRouteColor[]).map((cKey) => {
                      const st = SAVED_ROUTE_COLORS[cKey];
                      return (
                        <button
                          key={cKey}
                          type="button"
                          onClick={() => setRColor(cKey)}
                          className={`flex h-9 items-center justify-center rounded-xl border transition ${
                            rColor === cKey ? `${st.border} ${st.soft}` : "border-(--border-subtle) bg-(--bg-elevated)"
                          }`}
                        >
                          <span className="size-4 rounded-full" style={{ backgroundColor: st.dot }} />
                        </button>
                      );
                    })}
                  </div>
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
                Dodaj np. „Szkoła” (Dom → SCI) z własną ikoną i kolorem, żeby uruchamiać ją 1 kliknięciem z ekranu
                głównego.
              </p>
            </div>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {savedRoutes.map((route) => {
                const cStyle = SAVED_ROUTE_COLORS[route.color ?? "emerald"];
                return (
                  <div
                    key={route.id}
                    className={`flex items-center justify-between gap-2 rounded-2xl border p-3.5 transition ${cStyle.border} ${cStyle.soft}`}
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
                        className="flex size-10 shrink-0 items-center justify-center rounded-xl text-white"
                        style={{ backgroundColor: cStyle.dot }}
                      >
                        <PinnedIcon icon={route.icon ?? "pin"} className="size-5" />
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
                    <button
                      type="button"
                      onClick={() => removeSavedRoute(route.id)}
                      aria-label="Usuń trasę"
                      className="rounded-lg p-2 text-(--text-muted) hover:bg-(--bg-card) hover:text-(--danger-text)"
                    >
                      <Trash2 className="size-4" strokeWidth={2} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: MIEJSCA I PRZYSTANKI */}
      {tab === "places" && (
        <div className="space-y-4">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-(--text-secondary)">
                Moje miejsca ({pinnedPlaces.length})
              </h2>
              <button
                type="button"
                onClick={() => setAddPlaceOpen(true)}
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-(--accent-border) bg-(--accent-soft) px-3 text-xs font-bold text-(--accent-text)"
              >
                <Plus className="size-3.5" />
                <span>Dodaj miejsce</span>
              </button>
            </div>

            {pinnedPlaces.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-(--border-strong) bg-(--bg-card) p-4 text-xs text-(--text-secondary)">
                Zapisz np. Dom, Szkoła, Praca — będziesz mógł ich używać jednym kliknięciem na ekranie głównym i przy
                tworzeniu tras.
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {pinnedPlaces.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-3"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-(--accent-soft) text-(--accent-text)">
                        <PinnedIcon icon={p.icon} className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-foreground">{p.name}</p>
                        <p className="truncate text-[11px] text-(--text-secondary)">{p.place.label}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removePinnedPlace(p.id)}
                      aria-label="Usuń miejsce"
                      className="rounded-lg p-1.5 text-(--text-muted) hover:text-(--danger-text)"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-(--text-secondary)">
              Przypięte przystanki i stacje ({favoriteStops.length})
            </h2>
            {favoriteStops.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-(--border-strong) bg-(--bg-card) p-4 text-xs text-(--text-secondary)">
                Otwórz dowolny przystanek lub dworzec i kliknij gwiazdkę, aby przypiąć jego tablicę na żywo.
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {favoriteStops.map((stop) => (
                  <div
                    key={stop.stopId}
                    className="flex items-center justify-between gap-2 rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-3"
                  >
                    <Link
                      href={`/przystanek/${encodeURIComponent(stop.stopId)}`}
                      className="flex min-w-0 flex-1 items-center gap-2.5 hover:text-(--accent-text)"
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-(--bg-elevated) text-(--text-secondary)">
                        <TramFront className="size-4" />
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
                      onClick={() => toggleFavoriteStop(stop)}
                      aria-label="Odepnij przystanek"
                      className="rounded-lg p-1.5 text-(--text-muted) hover:text-(--danger-text)"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {addPlaceOpen && <AddPinnedPlaceModal onClose={() => setAddPlaceOpen(false)} />}
    </section>
  );
}
