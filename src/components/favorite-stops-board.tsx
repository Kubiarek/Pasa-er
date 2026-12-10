"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import {
  readFavoriteStops,
  subscribeFavoriteStops,
  toggleFavoriteStop,
  type FavoriteStopItem,
} from "@/lib/favorites";
import { currentWarsawSeconds, formatCountdownSeconds } from "@/lib/format";
import { VehicleAmenities, type VehicleInfoBadgeData } from "./vehicle-amenities";

type MiniDeparture = {
  scheduledTime: string;
  effectiveSeconds?: number;
  isNextDay?: boolean;
  actualTime: string | null;
  delayMinutes: number | null;
  cancelled: boolean;
  line: string;
  mode: string;
  headsign: string | null;
  tripId: string;
  vehicleInfo?: VehicleInfoBadgeData | null;
};

type StopBoardState = {
  stop: FavoriteStopItem;
  departures: MiniDeparture[];
  loading: boolean;
  error: boolean;
};

export function FavoriteStopsBoard({ showManageLink = true }: { showManageLink?: boolean }) {
  const [favorites, setFavorites] = useState<FavoriteStopItem[]>([]);
  const [boards, setBoards] = useState<Record<string, StopBoardState>>({});
  const [hydrated, setHydrated] = useState(false);
  const [nowSec, setNowSec] = useState<number | null>(null);

  const syncFavorites = useCallback(() => {
    setFavorites(readFavoriteStops());
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFavorites(readFavoriteStops());
      setNowSec(currentWarsawSeconds());
      setHydrated(true);
    }, 0);
    const clockTick = window.setInterval(() => setNowSec(currentWarsawSeconds()), 15_000);
    const unsub = subscribeFavoriteStops(syncFavorites);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(clockTick);
      unsub();
    };
  }, [syncFavorites]);

  useEffect(() => {
    if (favorites.length === 0) return;
    let active = true;

    async function loadAll() {
      await Promise.all(
        favorites.map(async (fav) => {
          try {
            const response = await fetch(`/api/zditm/stops/${encodeURIComponent(fav.stopId)}/departures`, {
              cache: "no-store",
            });
            if (!response.ok) throw new Error("Failed");
            const payload = (await response.json()) as { departures: MiniDeparture[] };
            if (!active) return;
            setBoards((prev) => ({
              ...prev,
              [fav.stopId]: {
                stop: fav,
                departures: payload.departures.slice(0, 4),
                loading: false,
                error: false,
              },
            }));
          } catch {
            if (!active) return;
            setBoards((prev) => ({
              ...prev,
              [fav.stopId]: {
                stop: fav,
                departures: prev[fav.stopId]?.departures ?? [],
                loading: false,
                error: true,
              },
            }));
          }
        }),
      );
    }

    void loadAll();
    const interval = window.setInterval(() => void loadAll(), 20_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [favorites]);

  if (!hydrated) return null;

  return (
    <section id="ulubione" className="mt-8 scroll-mt-24">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <h2 className="text-base font-bold text-[#14211d]">★ Moje przystanki — tablica na żywo</h2>
          <p className="text-xs text-[#65736c]">
            {favorites.length > 0
              ? "Najbliższe realne odjazdy z Twoich przypiętych słupków (odświeżane co 20 s)."
              : "Przypnij gwiazdką dowolny przystanek, aby mieć tu natychmiastową tablicę odjazdów bez przeklikiwania."}
          </p>
        </div>
        {showManageLink && (
          <Link
            href="/ulubione"
            className="rounded-full border border-[#cfe0d7] bg-white px-3 py-1.5 text-xs font-bold text-[#1f5c48] transition hover:border-[#29725a] hover:bg-[#edf6f1]"
          >
            + Dodaj przystanek
          </Link>
        )}
      </div>

      {favorites.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-[#cfdcd5] bg-white/70 px-4 py-3.5 text-xs text-[#55665e]">
          <span>Nie masz jeszcze przypiętych przystanków — dodaj swoje codzienne słupki jednym kliknięciem.</span>
          {showManageLink ? (
            <Link href="/ulubione" className="font-bold text-[#29725a] hover:underline">
              Dodaj ulubiony przystanek →
            </Link>
          ) : (
            <span className="font-semibold text-[#29725a]">Wpisz nazwę przystanku powyżej ↑</span>
          )}
        </div>
      ) : (
        <div className="grid gap-3.5 sm:grid-cols-2">
          {favorites.map((fav) => {
            const state = boards[fav.stopId];
            return (
              <article
                key={fav.stopId}
                className="overflow-hidden rounded-2xl border border-[#dce3de] bg-white shadow-[0_6px_22px_rgba(20,33,29,0.04)]"
              >
                <div className="flex items-center justify-between gap-2 border-b border-[#edf1ee] bg-[#fafcfb] px-4 py-3">
                  <Link
                    href={`/przystanek/${encodeURIComponent(fav.stopId)}`}
                    className="group min-w-0 flex-1"
                  >
                    <h3 className="truncate text-sm font-bold text-[#14211d] transition group-hover:text-[#29725a]">
                      {fav.name} <span className="text-xs font-semibold text-[#29725a] opacity-75 group-hover:opacity-100">↗</span>
                    </h3>
                    <span className="text-[11px] text-[#6d7c75]">stanowisko {fav.stopId} · otwórz tablicę</span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => toggleFavoriteStop(fav)}
                    title="Odepnij przystanek"
                    className="rounded-lg px-2 py-1 text-xs font-semibold text-[#7b8a83] transition hover:bg-[#f0f4f2] hover:text-[#9c4630]"
                  >
                    ✕
                  </button>
                </div>

                <div className="divide-y divide-[#eef2ef] px-4 py-1">
                  {!state ? (
                    <p className="py-3 text-xs text-[#6d7c75]">Pobieram najbliższe odjazdy…</p>
                  ) : state.error ? (
                    <p className="py-3 text-xs text-[#9c4630]">Nie udało się odświeżyć tablicy.</p>
                  ) : state.departures.length === 0 ? (
                    <p className="py-3 text-xs text-[#6d7c75]">Brak kolejnych odjazdów na dziś.</p>
                  ) : (
                    state.departures.map((dep, idx) => {
                      const countdown =
                        !dep.cancelled && typeof dep.effectiveSeconds === "number"
                          ? formatCountdownSeconds(dep.effectiveSeconds, nowSec, true)
                          : null;
                      return (
                        <div key={`${dep.tripId}-${idx}`} className="py-2.5">
                          <div className="flex items-center justify-between gap-2.5">
                            <div className="flex min-w-0 items-center gap-2.5">
                              <Link
                                href={`/linia/${encodeURIComponent(dep.line)}`}
                                title={`Zobacz trasę i odjazdy linii ${dep.line}`}
                                className={`flex h-7 min-w-8 shrink-0 items-center justify-center rounded-lg px-1.5 text-xs font-bold transition ${
                                  dep.mode === "TRAM"
                                    ? "bg-[#e3ecf9] text-[#234a85] hover:bg-[#cfe0f8]"
                                    : "bg-[#e2f0e9] text-[#1f604a] hover:bg-[#cde7da]"
                                }`}
                              >
                                {dep.line}
                              </Link>
                              <Link
                                href={
                                  dep.vehicleInfo?.id
                                    ? `/pojazd/${dep.vehicleInfo.id}`
                                    : `/przystanek/${encodeURIComponent(fav.stopId)}`
                                }
                                title={
                                  dep.vehicleInfo?.id
                                    ? `Śledź ten pojazd (${dep.line}) na żywo`
                                    : `Wszystkie odjazdy z ${fav.name}`
                                }
                                className="truncate text-xs font-semibold text-[#14211d] transition hover:text-[#29725a] hover:underline"
                              >
                                {dep.headsign ?? "Kierunek w aktualizacji"}
                              </Link>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5 text-right tabular-nums">
                              {countdown && (
                                <span
                                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                    countdown === "teraz"
                                      ? "bg-[#29725a] text-white"
                                      : "bg-[#e7f3ed] text-[#1f604a]"
                                  }`}
                                >
                                  {countdown}
                                </span>
                              )}
                              {dep.isNextDay && (
                                <span className="rounded-md bg-[#eef2f0] px-1.5 py-0.5 text-[10px] font-semibold text-[#56665f]">
                                  jutro
                                </span>
                              )}
                              <span
                                className={`text-sm font-bold ${
                                  dep.cancelled
                                    ? "text-[#9c4630] line-through"
                                    : (dep.delayMinutes ?? 0) > 0
                                      ? "text-[#a34a31]"
                                      : "text-[#14211d]"
                                }`}
                              >
                                {dep.actualTime ?? dep.scheduledTime}
                              </span>
                              {dep.delayMinutes !== null && dep.delayMinutes > 0 && (
                                <span className="text-[10px] font-bold text-[#a34a31]">
                                  +{dep.delayMinutes}m
                                </span>
                              )}
                            </div>
                          </div>
                          <VehicleAmenities info={dep.vehicleInfo} compact />
                        </div>
                      );
                    })
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
