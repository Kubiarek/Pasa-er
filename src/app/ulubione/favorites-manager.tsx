"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, Plus, Search, Star, Trash2, X } from "lucide-react";

import { FavoriteStopsBoard } from "@/components/favorite-stops-board";
import { AddPinnedPlaceModal, PinnedIcon } from "@/components/pinned-places-bar";
import {
  readFavoriteStops,
  readPinnedPlaces,
  removePinnedPlace,
  subscribeFavoriteStops,
  subscribePinnedPlaces,
  toggleFavoriteStop,
  type FavoriteStopItem,
  type PinnedPlaceItem,
} from "@/lib/favorites";
import { lineSoftBadgeClass } from "@/lib/line-style";

type SearchStopResult = {
  type: "line" | "stop";
  label: string;
  detail: string;
  href: string;
};

type PlatformItem = {
  externalId: string;
  name: string;
  lines: { line: string; mode: string }[];
  headsigns: string[];
};

function extractStopIdFromHref(href: string): string | null {
  const match = href.match(/^\/przystanek\/([^?/#]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export function FavoritesManager() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchStopResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedStop, setSelectedStop] = useState<{ name: string; stopId: string } | null>(null);
  const [platforms, setPlatforms] = useState<PlatformItem[]>([]);
  const [loadingPlatforms, setLoadingPlatforms] = useState(false);
  const [favorites, setFavorites] = useState<FavoriteStopItem[]>([]);
  const [pinnedPlaces, setPinnedPlaces] = useState<PinnedPlaceItem[]>([]);
  const [addPlaceOpen, setAddPlaceOpen] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setFavorites(readFavoriteStops());
      setPinnedPlaces(readPinnedPlaces());
    }, 0);
    const unsubStops = subscribeFavoriteStops(() => setFavorites(readFavoriteStops()));
    const unsubPlaces = subscribePinnedPlaces(() => setPinnedPlaces(readPinnedPlaces()));
    return () => {
      window.clearTimeout(t);
      unsubStops();
      unsubPlaces();
    };
  }, []);

  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/zditm/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const payload = (await res.json()) as { results: SearchStopResult[] };
        if (!controller.signal.aborted) {
          setResults((payload.results ?? []).filter((item) => item.type === "stop"));
        }
      } catch {
        // Ignoruj przerwane zapytania
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 180);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [trimmed]);

  const openStopPlatforms = async (name: string, stopId: string) => {
    setSelectedStop({ name, stopId });
    setLoadingPlatforms(true);
    setPlatforms([]);
    try {
      const res = await fetch(`/api/zditm/stops/${encodeURIComponent(stopId)}/departures`, { cache: "no-store" });
      if (!res.ok) return;
      const payload = (await res.json()) as { platforms?: PlatformItem[] };
      setPlatforms(payload.platforms ?? []);
    } catch {
      setPlatforms([]);
    } finally {
      setLoadingPlatforms(false);
    }
  };

  const pinnedIds = new Set(favorites.map((f) => f.stopId));

  return (
    <div className="space-y-5">
      {/* Sekcja 1: Przypięte miejsca (1-klik do celu na ekranie głównym) */}
      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[var(--text-primary)]">Przypięte miejsca (1 klik do celu)</h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Dowolny adres, punkt na mapie lub przystanek — wyświetlane na pasku startowym.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAddPlaceOpen(true)}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[var(--accent-hover)]"
          >
            <Plus className="size-3.5" strokeWidth={2.2} />
            <span>Dodaj</span>
          </button>
        </div>

        {pinnedPlaces.length === 0 ? (
          <p className="mt-3 rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-3 text-xs text-[var(--text-secondary)]">
            Brak przypiętych miejsc. Dodaj np. Dom, Szkołę lub Pracę, aby uruchamiać trasę jednym kliknięciem.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
            {pinnedPlaces.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)]">
                    <PinnedIcon icon={item.icon} className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[var(--text-primary)]">{item.name}</p>
                    <p className="truncate text-xs text-[var(--text-secondary)]">{item.place.label}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => removePinnedPlace(item.id)}
                  aria-label={`Usuń ${item.name}`}
                  className="flex size-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--danger-soft)] hover:text-[var(--danger-text)]"
                >
                  <Trash2 className="size-4" strokeWidth={1.8} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Sekcja 2: Dodawanie przystanku do tablicy na żywo */}
      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
        <label
          htmlFor="favorites-stop-search"
          className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
        >
          Dodaj przystanek do tablicy na żywo
        </label>
        <div className="mt-2 flex items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5 transition focus-within:border-[var(--accent-border)]">
          <Search className="mr-2.5 size-4 shrink-0 text-[var(--text-muted)]" strokeWidth={1.9} />
          <input
            id="favorites-stop-search"
            type="text"
            value={query}
            onChange={(event) => {
              const next = event.target.value;
              setQuery(next);
              if (next.trim().length < 2) {
                setResults([]);
                setSearching(false);
              }
              if (selectedStop) {
                setSelectedStop(null);
                setPlatforms([]);
              }
            }}
            placeholder="Nazwa przystanku lub numer słupka (np. Plac Rodła, 80211)..."
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent text-base text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] sm:text-sm"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setResults([]);
                setSelectedStop(null);
                setPlatforms([]);
              }}
              aria-label="Wyczyść"
              className="ml-2 flex size-6 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="size-3.5" strokeWidth={2} />
            </button>
          )}
        </div>

        {!selectedStop && trimmed.length >= 2 && (
          <div className="mt-3 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
            {searching && results.length === 0 ? (
              <p className="px-3.5 py-3 text-xs text-[var(--text-secondary)]">Szukam przystanków...</p>
            ) : results.length === 0 ? (
              <p className="px-3.5 py-3 text-xs text-[var(--text-secondary)]">Brak przystanków pasujących do „{trimmed}”.</p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {results.map((item) => {
                  const stopId = extractStopIdFromHref(item.href);
                  if (!stopId) return null;
                  const isSinglePole = !item.href.includes("scope=all");
                  const isPinned = pinnedIds.has(stopId);
                  return (
                    <li key={item.href} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <button
                        type="button"
                        onClick={() => void openStopPlatforms(item.label, stopId)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-sm font-semibold text-[var(--text-primary)]">{item.label}</p>
                        {item.detail && <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">{item.detail}</p>}
                      </button>

                      {isSinglePole ? (
                        <button
                          type="button"
                          onClick={() => toggleFavoriteStop({ stopId, name: item.label })}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                            isPinned
                              ? "bg-[var(--accent)] text-white"
                              : "border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--accent-border)]"
                          }`}
                        >
                          <Star className={`size-3.5 ${isPinned ? "fill-current" : ""}`} strokeWidth={1.9} />
                          <span>{isPinned ? "Przypięty" : "Przypnij"}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void openStopPlatforms(item.label, stopId)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-text)] transition hover:opacity-90"
                        >
                          <span>Wybierz słupek</span>
                          <ChevronRight className="size-3.5" strokeWidth={2} />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {selectedStop && (
          <div className="mt-3 rounded-xl border border-[var(--accent-border)] bg-[var(--bg-elevated)] p-3">
            <div className="flex items-center justify-between gap-2 pb-2.5">
              <div>
                <p className="text-sm font-bold text-[var(--text-primary)]">{selectedStop.name}</p>
                <p className="text-xs text-[var(--text-secondary)]">Wybierz konkretny słupek (kierunek), który chcesz przypiąć:</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedStop(null);
                  setPlatforms([]);
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <ArrowLeft className="size-3.5" strokeWidth={2} />
                <span>Wróć</span>
              </button>
            </div>

            {loadingPlatforms ? (
              <p className="py-3 text-xs text-[var(--text-secondary)]">Pobieram stanowiska i linie...</p>
            ) : platforms.length === 0 ? (
              <p className="py-3 text-xs text-[var(--text-secondary)]">Nie udało się pobrać listy stanowisk.</p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                {platforms.map((p) => {
                  const isPinned = pinnedIds.has(p.externalId);
                  return (
                    <li key={p.externalId} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link
                            href={`/przystanek/${encodeURIComponent(p.externalId)}`}
                            className="text-xs font-bold text-[var(--text-primary)] tabular-nums hover:text-[var(--accent-text)] hover:underline"
                          >
                            stan. {p.externalId}
                          </Link>
                          {p.lines.slice(0, 7).map((item) => (
                            <span
                              key={item.line}
                              className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${lineSoftBadgeClass(
                                item.line,
                                item.mode,
                              )}`}
                            >
                              {item.line}
                            </span>
                          ))}
                          {p.lines.length > 7 && (
                            <span className="text-[10px] font-semibold text-[var(--text-muted)] tabular-nums">
                              +{p.lines.length - 7}
                            </span>
                          )}
                        </div>
                        {p.headsigns.length > 0 && (
                          <p className="mt-1 truncate text-[11px] text-[var(--text-secondary)]">
                            Kierunki: {p.headsigns.join(", ")}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleFavoriteStop({ stopId: p.externalId, name: p.name })}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                          isPinned
                            ? "bg-[var(--accent)] text-white"
                            : "border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--accent-border)]"
                        }`}
                      >
                        <Star className={`size-3.5 ${isPinned ? "fill-current" : ""}`} strokeWidth={1.9} />
                        <span>{isPinned ? "Przypięty" : "Przypnij"}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Sekcja 3: Żywa tablica przypiętych przystanków */}
      <FavoriteStopsBoard showManageLink={false} />

      {addPlaceOpen && <AddPinnedPlaceModal onClose={() => setAddPlaceOpen(false)} />}
    </div>
  );
}
