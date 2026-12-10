"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { FavoriteStopsBoard } from "@/components/favorite-stops-board";
import { readFavoriteStops, subscribeFavoriteStops, toggleFavoriteStop, type FavoriteStopItem } from "@/lib/favorites";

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

  useEffect(() => {
    const t = window.setTimeout(() => setFavorites(readFavoriteStops()), 0);
    const unsub = subscribeFavoriteStops(() => setFavorites(readFavoriteStops()));
    return () => {
      window.clearTimeout(t);
      unsub();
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
    <div className="space-y-6">
      {/* Sekcja dodawania przystanku do ulubionych */}
      <section className="rounded-3xl border border-[#dce3de] bg-white p-4 shadow-[0_12px_36px_rgba(20,33,29,0.05)] sm:p-5">
        <label htmlFor="favorites-stop-search" className="block text-xs font-bold uppercase tracking-wider text-[#5b6b64]">
          Dodaj przystanek do ulubionych
        </label>
        <div className="mt-2 flex items-center rounded-2xl border border-[#cfd9d3] bg-[#fafcfb] px-3.5 py-2.5 transition focus-within:border-[#29725a] focus-within:bg-white focus-within:ring-4 focus-within:ring-[#29725a]/10">
          <span className="mr-2.5 text-[#29725a]" aria-hidden="true">
            ⌕
          </span>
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
            placeholder="Wpisz nazwę przystanku lub numer słupka (np. Plac Rodła, 80211)…"
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent text-base text-[#14211d] outline-none placeholder:text-[#7e8c85] sm:text-sm"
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
              className="ml-2 rounded-lg px-2 py-1 text-xs font-semibold text-[#6e7d76] hover:bg-[#eef2ef] hover:text-[#14211d]"
            >
              ✕
            </button>
          )}
        </div>

        {/* Lista wyników wyszukiwania przystanków */}
        {!selectedStop && trimmed.length >= 2 && (
          <div className="mt-3 overflow-hidden rounded-2xl border border-[#e3eae6] bg-[#fbfcfb]">
            {searching && results.length === 0 ? (
              <p className="px-4 py-3 text-xs text-[#65736c]">Szukam przystanków…</p>
            ) : results.length === 0 ? (
              <p className="px-4 py-3 text-xs text-[#65736c]">Brak przystanków pasujących do „{trimmed}”.</p>
            ) : (
              <ul className="divide-y divide-[#eaf0ec]">
                {results.map((item) => {
                  const stopId = extractStopIdFromHref(item.href);
                  if (!stopId) return null;
                  const isSinglePole = !item.href.includes("scope=all");
                  const isPinned = pinnedIds.has(stopId);
                  return (
                    <li key={item.href} className="flex items-center justify-between gap-3 px-4 py-3">
                      <button
                        type="button"
                        onClick={() => void openStopPlatforms(item.label, stopId)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-sm font-bold text-[#14211d]">{item.label}</p>
                        {item.detail && <p className="mt-0.5 truncate text-xs text-[#607069]">{item.detail}</p>}
                      </button>

                      {isSinglePole ? (
                        <button
                          type="button"
                          onClick={() => toggleFavoriteStop({ stopId, name: item.label })}
                          className={`shrink-0 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                            isPinned
                              ? "bg-[#29725a] text-white"
                              : "border border-[#cfd9d3] bg-white text-[#1f5c48] hover:border-[#29725a] hover:bg-[#edf6f1]"
                          }`}
                        >
                          {isPinned ? "★ Przypięty" : "☆ Przypnij"}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void openStopPlatforms(item.label, stopId)}
                          className="shrink-0 rounded-xl bg-[#edf6f1] px-3 py-1.5 text-xs font-bold text-[#1f5c48] transition hover:bg-[#dceee4]"
                        >
                          Wybierz słupek →
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {/* Lista stanowisk (słupków) wybranego zespołu przystankowego */}
        {selectedStop && (
          <div className="mt-3 rounded-2xl border border-[#cde0d6] bg-[#f7fbf9] p-3.5">
            <div className="flex items-center justify-between gap-2 pb-2.5">
              <div>
                <p className="text-sm font-bold text-[#14211d]">{selectedStop.name}</p>
                <p className="text-xs text-[#55665e]">Wybierz konkretny słupek (kierunek), który chcesz przypiąć:</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedStop(null);
                  setPlatforms([]);
                }}
                className="rounded-xl border border-[#d6e0da] bg-white px-2.5 py-1 text-xs font-semibold text-[#495a53] hover:border-[#29725a]"
              >
                ← Wróć
              </button>
            </div>

            {loadingPlatforms ? (
              <p className="py-3 text-xs text-[#65736c]">Pobieram stanowiska i linie…</p>
            ) : platforms.length === 0 ? (
              <p className="py-3 text-xs text-[#65736c]">Nie udało się pobrać listy stanowisk.</p>
            ) : (
              <ul className="divide-y divide-[#e2ece7] overflow-hidden rounded-xl border border-[#dce7e1] bg-white">
                {platforms.map((p) => {
                  const isPinned = pinnedIds.has(p.externalId);
                  return (
                    <li key={p.externalId} className="flex items-center justify-between gap-3 px-3.5 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link
                            href={`/przystanek/${encodeURIComponent(p.externalId)}`}
                            className="text-xs font-bold text-[#14211d] hover:text-[#29725a] hover:underline"
                          >
                            stan. {p.externalId}
                          </Link>
                          {p.lines.slice(0, 7).map((item) => (
                            <span
                              key={item.line}
                              className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                item.mode === "TRAM"
                                  ? "bg-[#e3ecf9] text-[#234a85]"
                                  : "bg-[#e2f0e9] text-[#1f604a]"
                              }`}
                            >
                              {item.line}
                            </span>
                          ))}
                          {p.lines.length > 7 && (
                            <span className="text-[10px] font-semibold text-[#6e7d76]">+{p.lines.length - 7}</span>
                          )}
                        </div>
                        {p.headsigns.length > 0 && (
                          <p className="mt-1 truncate text-[11px] text-[#5e6e67]">
                            Kierunki: {p.headsigns.join(", ")}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleFavoriteStop({ stopId: p.externalId, name: p.name })}
                        className={`shrink-0 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                          isPinned
                            ? "bg-[#29725a] text-white"
                            : "border border-[#cfd9d3] bg-white text-[#1f5c48] hover:border-[#29725a] hover:bg-[#edf6f1]"
                        }`}
                      >
                        {isPinned ? "★ Przypięty" : "☆ Przypnij"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Żywa tablica przypiętych przystanków */}
      <FavoriteStopsBoard showManageLink={false} />
    </div>
  );
}
