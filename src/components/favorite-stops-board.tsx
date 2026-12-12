"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ArrowUpRight, Plus, Star, X } from "lucide-react";

import {
  readFavoriteStops,
  subscribeFavoriteStops,
  toggleFavoriteStop,
  type FavoriteStopItem,
} from "@/lib/favorites";
import { currentWarsawSeconds, formatCountdownSeconds } from "@/lib/format";
import { lineSoftBadgeClass } from "@/lib/line-style";
import { classifyRailTrain, parseRailHeadsign } from "@/lib/rail/config";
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

type MiniAlert = {
  id: string;
  header: string;
  effectLabel: string;
  severity: "high" | "medium" | "info";
};

type StopBoardState = {
  stop: FavoriteStopItem;
  departures: MiniDeparture[];
  alerts: MiniAlert[];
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
            const payload = (await response.json()) as {
              departures: MiniDeparture[];
              alerts?: MiniAlert[];
            };
            if (!active) return;
            setBoards((prev) => ({
              ...prev,
              [fav.stopId]: {
                stop: fav,
                departures: payload.departures.slice(0, 4),
                alerts: (payload.alerts ?? []).slice(0, 2),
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
                alerts: prev[fav.stopId]?.alerts ?? [],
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
    <section id="ulubione" className="mt-6 scroll-mt-20">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2">
          <Star className="size-4 text-(--accent)" strokeWidth={2} />
          <h2 className="text-sm font-bold text-foreground">Moje przystanki — na żywo</h2>
        </div>
        {showManageLink && (
          <Link
            href="/ulubione"
            className="inline-flex items-center gap-1 rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2.5 py-1 text-xs font-semibold text-(--text-secondary) transition hover:border-(--border-strong) hover:text-foreground"
          >
            <Plus className="size-3.5" strokeWidth={2} />
            <span>Dodaj słupek</span>
          </Link>
        )}
      </div>

      {favorites.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-(--border-strong) bg-(--bg-card)/60 px-4 py-3 text-xs text-(--text-secondary)">
          <span>Przypnij ulubione słupki przystankowe, aby widzieć tu ich bieżącą tablicę odjazdów.</span>
          {showManageLink && (
            <Link href="/ulubione" className="font-semibold text-(--accent-text) hover:underline">
              Dodaj przystanek
            </Link>
          )}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {favorites.map((fav) => {
            const state = boards[fav.stopId];
            return (
              <article
                key={fav.stopId}
                className="overflow-hidden rounded-xl border border-(--border-subtle) bg-(--bg-card)"
              >
                <div className="flex items-center justify-between gap-2 border-b border-(--border-subtle) bg-(--bg-elevated) px-3.5 py-2.5">
                  <Link
                    href={`/przystanek/${encodeURIComponent(fav.stopId)}`}
                    className="group flex min-w-0 flex-1 items-center gap-2"
                  >
                    <div className="min-w-0">
                      <h3 className="flex items-center gap-1 truncate text-xs font-bold text-foreground transition group-hover:text-(--accent-text)">
                        <span className="truncate">{fav.name}</span>
                        <ArrowUpRight className="size-3.5 shrink-0 text-(--text-muted) group-hover:text-(--accent-text)" strokeWidth={2} />
                      </h3>
                      <span className="font-mono text-[10px] text-(--text-muted)">stan. {fav.stopId}</span>
                    </div>
                  </Link>
                  <button
                    type="button"
                    onClick={() => toggleFavoriteStop(fav)}
                    title="Odepnij przystanek"
                    aria-label={`Odepnij ${fav.name}`}
                    className="rounded-lg p-1 text-(--text-muted) transition hover:bg-(--bg-hover) hover:text-(--danger-text)"
                  >
                    <X className="size-3.5" strokeWidth={2} />
                  </button>
                </div>

                {/* Kontekstowy alert wyłącznie dla tego przypiętego przystanku */}
                {state && state.alerts.length > 0 && (
                  <div className="border-b border-(--warn-border) bg-(--warn-soft) px-3.5 py-1.5 text-[11px] font-medium text-(--warn-text)">
                    {state.alerts.map((al) => (
                      <p key={al.id} className="flex items-center gap-1.5 truncate">
                        <AlertTriangle className="size-3 shrink-0" strokeWidth={2} />
                        <span className="truncate">
                          <strong>{al.effectLabel}:</strong> {al.header}
                        </span>
                      </p>
                    ))}
                  </div>
                )}

                <div className="divide-y divide-(--border-subtle) px-3.5">
                  {!state ? (
                    <p className="py-3 text-xs text-(--text-secondary)">Pobieram odjazdy…</p>
                  ) : state.error ? (
                    <p className="py-3 text-xs text-(--danger-text)">Nie udało się odświeżyć tablicy.</p>
                  ) : state.departures.length === 0 ? (
                    <p className="py-3 text-xs text-(--text-secondary)">Brak kolejnych odjazdów w ciągu 24 h.</p>
                  ) : (
                    state.departures.map((dep, idx) => {
                      const countdown =
                        !dep.cancelled && typeof dep.effectiveSeconds === "number"
                          ? formatCountdownSeconds(dep.effectiveSeconds, nowSec, true)
                          : null;
                      const delay = dep.delayMinutes ?? 0;
                      const isTrain = dep.mode === "TRAIN";
                      const parsedTrain = isTrain ? parseRailHeadsign(dep.headsign) : null;
                      const trainMeta = isTrain ? classifyRailTrain(dep.line, dep.headsign) : null;
                      return (
                        <div key={`${dep.tripId}-${idx}`} className="py-2">
                          <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2.5">
                            {isTrain && trainMeta ? (
                              <span
                                style={{ backgroundColor: trainMeta.colorHex }}
                                className="flex h-6 min-w-8 items-center justify-center rounded-md px-1.5 text-[11px] font-bold text-white tabular-nums"
                              >
                                {dep.line}
                              </span>
                            ) : (
                              <Link
                                href={`/linia/${encodeURIComponent(dep.line)}`}
                                title={`Trasa linii ${dep.line}`}
                                className={`flex h-6 min-w-8 items-center justify-center rounded-md px-1.5 text-xs font-bold tabular-nums ${lineSoftBadgeClass(dep.line, dep.mode)}`}
                              >
                                {dep.line}
                              </Link>
                            )}
                            <Link
                              href={
                                dep.vehicleInfo?.id
                                  ? `/pojazd/${dep.vehicleInfo.id}`
                                  : `/przystanek/${encodeURIComponent(fav.stopId)}`
                              }
                              className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground transition hover:text-(--accent-text)"
                            >
                              <span className="truncate">
                                {parsedTrain ? parsedTrain.destination : (dep.headsign ?? "Kierunek w aktualizacji")}
                              </span>
                              {parsedTrain?.trainCode && (
                                <span className="shrink-0 rounded border border-(--border-strong) bg-(--bg-elevated) px-1 py-px font-mono text-[9px] font-bold text-(--text-secondary) tabular-nums">
                                  {parsedTrain.trainCode}
                                </span>
                              )}
                            </Link>
                            <div className="flex items-center gap-1.5 text-right tabular-nums">
                              {countdown && (
                                <span
                                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                    countdown === "teraz"
                                      ? "bg-(--accent) text-white"
                                      : "bg-(--bg-elevated) text-(--accent-text)"
                                  }`}
                                >
                                  {countdown}
                                </span>
                              )}
                              {dep.isNextDay && (
                                <span className="rounded bg-(--bg-elevated) px-1 py-0.5 text-[10px] text-(--text-muted)">
                                  jutro
                                </span>
                              )}
                              <span
                                className={`text-xs font-bold ${
                                  dep.cancelled
                                    ? "text-(--danger-text) line-through"
                                    : delay >= 4
                                      ? "text-(--danger-text)"
                                      : delay > 0
                                        ? "text-(--warn-text)"
                                        : "text-foreground"
                                }`}
                              >
                                {dep.actualTime ?? dep.scheduledTime}
                              </span>
                              {delay > 0 && (
                                <span
                                  className={`text-[10px] font-bold ${
                                    delay >= 4 ? "text-(--danger-text)" : "text-(--warn-text)"
                                  }`}
                                >
                                  +{delay}m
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
