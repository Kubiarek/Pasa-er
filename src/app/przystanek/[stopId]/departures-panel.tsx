"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AlertTriangle, ArrowDown, RefreshCw, Star } from "lucide-react";

import { StopPlatformsMap, type StopPlatformInfo } from "@/components/stop-platforms-map";
import { VehicleAmenities, type VehicleInfoBadgeData } from "@/components/vehicle-amenities";
import { isFavoriteStop, subscribeFavoriteStops, toggleFavoriteStop } from "@/lib/favorites";
import { currentWarsawSeconds, formatCountdownSeconds, formatTransitMode } from "@/lib/format";
import { lineSoftBadgeClass, lineSolidBadgeClass } from "@/lib/line-style";
import { classifyRailTrain, formatStopPlatformLabel, isRailStopId, parseRailHeadsign } from "@/lib/rail/config";

type Departure = {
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
  vehicleInfo?: VehicleInfoBadgeData | null;
};

type StopAlert = {
  id: string;
  header: string;
  description: string;
  effectLabel: string;
  severity: "high" | "medium" | "info";
  url: string | null;
};

type DeparturesResponse = {
  isRail?: boolean;
  stop: { name: string; platformCode?: string | null };
  scope?: "all" | "single";
  platforms?: StopPlatformInfo[];
  availableLines?: { line: string; mode: string }[];
  selectedLine?: string | null;
  departures: Departure[];
  generatedAt: string;
  realtimeFetchedAt: string | null;
  realtimeAvailable: boolean;
  alerts?: StopAlert[];
};

function statusLabel(departure: Departure) {
  if (departure.cancelled) return "odwołany";
  if (departure.delayMinutes === null) return "rozkładowo";
  if (departure.delayMinutes < 0) return `${Math.abs(departure.delayMinutes)} min przed czasem`;
  if (departure.delayMinutes === 0) return "na czas";
  if (departure.delayMinutes === 1) return "1 min opóźnienia";
  return `${departure.delayMinutes} min opóźnienia`;
}

export function DeparturesPanel({
  stopId,
  initialScope = "single",
}: {
  stopId: string;
  initialScope?: "all" | "single";
}) {
  const router = useRouter();
  const [data, setData] = useState<DeparturesResponse | null>(null);
  const [error, setError] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [scope, setScope] = useState<"all" | "single">(initialScope);
  const [selectedLine, setSelectedLine] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const [nowSec, setNowSec] = useState<number | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPinned(isFavoriteStop(stopId));
      setNowSec(currentWarsawSeconds());
      setSelectedLine(null);
      setScope(initialScope);
    }, 0);
    const clockTick = window.setInterval(() => setNowSec(currentWarsawSeconds()), 15_000);
    const unsub = subscribeFavoriteStops(() => setPinned(isFavoriteStop(stopId)));
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(clockTick);
      unsub();
    };
  }, [initialScope, stopId]);

  useEffect(() => {
    let active = true;
    let controller: AbortController | null = null;

    async function load() {
      controller?.abort();
      controller = new AbortController();
      try {
        const params = new URLSearchParams();
        if (scope === "all") params.set("scope", "all");
        if (selectedLine) params.set("line", selectedLine);
        const query = params.toString();
        const response = await fetch(
          `/api/zditm/stops/${encodeURIComponent(stopId)}/departures${query ? `?${query}` : ""}`,
          { cache: "no-store", signal: controller.signal },
        );
        if (!active || controller.signal.aborted) return;
        if (response.status === 404) {
          setNotFound(true);
          setError(false);
          setData(null);
          return;
        }
        if (!response.ok) throw new Error("Request failed");
        const nextData: DeparturesResponse = await response.json();
        if (active && !controller.signal.aborted) {
          setData(nextData);
          setNotFound(false);
          setError(false);
        }
      } catch (err) {
        if (active && (err as Error).name !== "AbortError") setError(true);
      }
    }

    void load();
    const timer = window.setInterval(() => void load(), 15_000);
    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(timer);
    };
  }, [retryTick, scope, selectedLine, stopId]);

  const switchToPlatform = (targetExternalId: string) => {
    setScope("single");
    setSelectedLine(null);
    if (targetExternalId !== stopId) {
      router.replace(`/przystanek/${encodeURIComponent(targetExternalId)}`);
    } else if (typeof window !== "undefined" && window.location.search.includes("scope=all")) {
      window.history.replaceState(null, "", `/przystanek/${encodeURIComponent(targetExternalId)}`);
    }
  };

  const switchToAll = () => {
    setScope("all");
    setSelectedLine(null);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", `/przystanek/${encodeURIComponent(stopId)}?scope=all`);
    }
  };

  if (notFound) {
    return (
      <p className="mt-6 rounded-2xl border border-(--border-strong) bg-(--bg-card) p-4 text-sm text-(--text-secondary)">
        Nie znaleziono takiego przystanku lub stacji w aktualnym rozkładzie.
      </p>
    );
  }
  if (error && !data) {
    return (
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-(--danger-border) bg-(--danger-soft) p-4 text-sm text-(--danger-text)">
        <p>Nie udało się pobrać odjazdów. Sprawdź połączenie z internetem.</p>
        <button
          type="button"
          onClick={() => setRetryTick((t) => t + 1)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-(--danger-border) bg-(--bg-card) px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-(--bg-elevated)"
        >
          <RefreshCw className="size-3.5" strokeWidth={2} />
          <span>Spróbuj ponownie</span>
        </button>
      </div>
    );
  }
  if (!data) return <p className="mt-6 text-sm text-(--text-secondary)">Pobieranie najbliższych odjazdów...</p>;

  const fetchedTime = data.realtimeFetchedAt
    ? new Intl.DateTimeFormat("pl-PL", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(
        new Date(data.realtimeFetchedAt),
      )
    : null;
  const availableLines = data.availableLines ?? [];
  const platformsCount = data.platforms?.length ?? 1;
  const effectiveScope = platformsCount > 1 ? scope : "single";
  const isRail = Boolean(data.isRail || isRailStopId(stopId));
  const currentPlatformLabel = formatStopPlatformLabel(stopId, data.stop.platformCode);

  return (
    <section className="mt-4">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-(--border-subtle) pb-4">
        <div>
          <p className="text-xs font-semibold text-(--accent-text) tabular-nums">
            Najbliższe odjazdy (24 h) ·{" "}
            {effectiveScope === "all"
              ? isRail
                ? `wszystkie perony (${platformsCount})`
                : `wszystkie stanowiska (${platformsCount})`
              : (currentPlatformLabel ?? "stacja kolejowa")}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              {data.stop.name}
            </h1>
            <button
              type="button"
              onClick={() => {
                toggleFavoriteStop({ stopId, name: data.stop.name });
                setPinned(isFavoriteStop(stopId));
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                pinned
                  ? "bg-(--accent) text-white"
                  : "border border-(--border-subtle) bg-(--bg-card) text-foreground hover:border-(--accent-border)"
              }`}
            >
              <Star className={`size-3.5 ${pinned ? "fill-current" : ""}`} strokeWidth={1.9} />
              <span>
                {pinned
                  ? "Przypięty"
                  : effectiveScope === "all" && currentPlatformLabel
                    ? `Przypnij ${currentPlatformLabel}`
                    : "Przypnij do tablicy"}
              </span>
            </button>
          </div>
        </div>
        <p className="text-xs text-(--text-secondary) tabular-nums">
          {data.realtimeAvailable
            ? `${isRail ? "Live PKP PLK" : "GPS ZDiTM"}${fetchedTime ? ` · ${fetchedTime}` : ""}`
            : isRail
              ? "rozkład PKP PLK · odświeżane co 15 s"
              : "rozkład ZDiTM · odświeżane co 15 s"}
        </p>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[1.25fr_0.9fr] lg:items-start">
        <div className="min-w-0">
          {error && (
            <div className="mb-3 flex items-center justify-between gap-2 rounded-2xl border border-(--warn-border) bg-(--warn-soft) px-3.5 py-2.5 text-xs text-(--warn-text)">
              <span>Chwilowy brak połączenia — pokazujemy ostatnie pobrane odjazdy.</span>
              <button
                type="button"
                onClick={() => setRetryTick((t) => t + 1)}
                className="shrink-0 font-bold underline underline-offset-2"
              >
                Odśwież
              </button>
            </div>
          )}
          {(availableLines.length > 1 || platformsCount > 1) && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-3">
              {availableLines.length > 1 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-xs font-semibold text-(--text-secondary)">Filtr linii:</span>
                  <button
                    type="button"
                    onClick={() => setSelectedLine(null)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      selectedLine === null
                        ? "bg-foreground text-background"
                        : "bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground"
                    }`}
                  >
                    Wszystkie
                  </button>
                  {availableLines.map((item) => {
                    const active = selectedLine === item.line;
                    return (
                      <button
                        key={item.line}
                        type="button"
                        onClick={() => setSelectedLine(active ? null : item.line)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-bold tabular-nums transition ${
                          active
                            ? lineSolidBadgeClass(item.line, item.mode)
                            : lineSoftBadgeClass(item.line, item.mode)
                        }`}
                      >
                        {item.line}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span className="text-xs font-medium text-(--text-secondary) tabular-nums">
                  {effectiveScope === "all"
                    ? isRail
                      ? `Wszystkie perony (${platformsCount})`
                      : `Wszystkie stanowiska (${platformsCount})`
                    : (currentPlatformLabel ?? "Stacja kolejowa")}
                </span>
              )}

              {platformsCount > 1 && (
                <a
                  href="#stanowiska-mapa"
                  className="inline-flex items-center gap-1 rounded-lg bg-(--accent-soft) px-2.5 py-1 text-xs font-semibold text-(--accent-text) transition hover:opacity-90 lg:hidden"
                >
                  <span>Stanowiska ({platformsCount})</span>
                  <ArrowDown className="size-3.5" strokeWidth={2} />
                </a>
              )}
            </div>
          )}

          {data.alerts && data.alerts.length > 0 && (
            <div className="mb-3 space-y-2 rounded-2xl border border-(--warn-border) bg-(--warn-soft) p-3.5 text-xs text-(--warn-text)">
              {data.alerts.map((alert) => (
                <div key={alert.id} className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.9} />
                  <div>
                    <p className="font-bold">
                      {alert.effectLabel}: {alert.header}
                    </p>
                    {alert.description && (
                      <p className="mt-1 leading-5 text-(--text-secondary)">{alert.description}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="divide-y divide-(--border-subtle) overflow-hidden rounded-2xl border border-(--border-subtle) bg-(--bg-card)">
            {data.departures.length === 0 ? (
              <p className="px-4 py-8 text-sm text-(--text-secondary)">
                {selectedLine
                  ? `Brak odjazdów linii ${selectedLine} z tego stanowiska w najbliższych 24 godzinach.`
                  : "Brak odjazdów z tego stanowiska w najbliższych 24 godzinach."}
              </p>
            ) : (
              data.departures.map((departure, index) => {
                const countdown = !departure.cancelled
                  ? formatCountdownSeconds(departure.effectiveSeconds, nowSec, true)
                  : null;
                const delay = departure.delayMinutes;
                const statusColor = departure.cancelled
                  ? "text-(--danger-text) font-semibold"
                  : delay !== null && delay >= 4
                    ? "text-(--danger-text) font-medium"
                    : delay !== null && delay > 0
                      ? "text-(--warn-text) font-medium"
                      : delay !== null && delay <= 0
                        ? "text-(--accent-text)"
                        : "text-(--text-secondary)";

                return (
                  <article
                    className="grid grid-cols-[auto_auto_1fr] items-center gap-3.5 px-4 py-3.5"
                    key={`${departure.tripId}-${departure.scheduledTime}-${index}`}
                  >
                    <div className="min-w-16 text-base font-bold tabular-nums">
                      <time className={departure.cancelled ? "text-(--danger-text) line-through" : "text-foreground"}>
                        {departure.actualTime ?? departure.scheduledTime}
                      </time>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1">
                        {countdown && (
                          <span
                            className={`inline-block rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                              countdown === "teraz"
                                ? "bg-(--accent) text-white"
                                : "bg-(--accent-soft) text-(--accent-text)"
                            }`}
                          >
                            {countdown}
                          </span>
                        )}
                        {departure.isNextDay && (
                          <span className="inline-block rounded-md bg-(--bg-elevated) px-1.5 py-0.5 text-[10px] font-semibold text-(--text-secondary)">
                            jutro
                          </span>
                        )}
                      </div>
                      {departure.actualTime && departure.actualTime !== departure.scheduledTime ? (
                        <p className="mt-0.5 text-[11px] font-medium text-(--text-muted) tabular-nums">
                          plan {departure.scheduledTime}
                        </p>
                      ) : null}
                    </div>

                    {departure.mode === "TRAIN" ? (
                      (() => {
                        const trainMeta = classifyRailTrain(departure.line, departure.headsign);
                        return (
                          <span
                            style={{ backgroundColor: trainMeta.colorHex }}
                            className="flex h-9 min-w-10 items-center justify-center rounded-xl px-2 text-xs font-bold text-white tabular-nums"
                          >
                            {departure.line}
                          </span>
                        );
                      })()
                    ) : (
                      <Link
                        href={`/linia/${encodeURIComponent(departure.line)}`}
                        title={`Zobacz trasę linii ${departure.line}`}
                        className={`flex h-9 min-w-10 items-center justify-center rounded-xl px-2 text-sm font-bold tabular-nums transition ${lineSolidBadgeClass(
                          departure.line,
                          departure.mode,
                        )}`}
                      >
                        {departure.line}
                      </Link>
                    )}

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(() => {
                          const isTrain = departure.mode === "TRAIN";
                          const parsedTrain = isTrain ? parseRailHeadsign(departure.headsign) : null;
                          const trainMeta = isTrain ? classifyRailTrain(departure.line, departure.headsign) : null;
                          const labelText = parsedTrain
                            ? parsedTrain.destination
                            : (departure.headsign ?? "Kierunek w trakcie aktualizacji");
                          return (
                            <>
                              {departure.vehicleInfo?.id ? (
                                <Link
                                  href={`/pojazd/${departure.vehicleInfo.id}`}
                                  title={`Śledź ten pojazd linii ${departure.line} na żywo`}
                                  className="truncate text-sm font-semibold text-foreground transition hover:text-(--accent-text) hover:underline"
                                >
                                  {labelText}
                                </Link>
                              ) : (
                                <h2 className="truncate text-sm font-semibold text-foreground">{labelText}</h2>
                              )}
                              {parsedTrain?.trainCode && (
                                <span className="shrink-0 rounded border border-(--border-strong) bg-(--bg-elevated) px-1.5 py-px font-mono text-[10px] font-bold text-foreground tabular-nums">
                                  {parsedTrain.trainCode}
                                </span>
                              )}
                              {parsedTrain?.trainName && (
                                <span className="truncate text-xs text-(--text-secondary)">
                                  „{parsedTrain.trainName}”
                                </span>
                              )}
                              {trainMeta?.isCrossBorderDe && (
                                <span className="shrink-0 rounded bg-[#E11D48]/14 px-1.5 py-px text-[9px] font-bold text-[#FB7185] light:text-[#BE123C]">
                                  PL ↔ DE
                                </span>
                              )}
                            </>
                          );
                        })()}
                        {effectiveScope === "all" && departure.platformId && formatStopPlatformLabel(departure.platformId, departure.platformCode) && (
                          <button
                            type="button"
                            onClick={() => switchToPlatform(departure.platformId!)}
                            title={`Pokaż odjazdy tylko z: ${formatStopPlatformLabel(departure.platformId, departure.platformCode)}`}
                            className="shrink-0 rounded-md border border-(--border-subtle) bg-(--bg-elevated) px-1.5 py-0.5 text-[11px] font-semibold text-(--text-secondary) tabular-nums transition hover:border-(--accent-border) hover:text-foreground"
                          >
                            {formatStopPlatformLabel(departure.platformId, departure.platformCode)}
                          </button>
                        )}
                      </div>
                      <p className={`mt-0.5 text-xs ${statusColor}`}>
                        {formatTransitMode(departure.mode)} · {statusLabel(departure)}
                      </p>
                      <VehicleAmenities info={departure.vehicleInfo} compact />
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </div>

        {data.platforms && data.platforms.length > 0 && (
          <aside id="stanowiska-mapa" className="scroll-mt-24 lg:sticky lg:top-20">
            <StopPlatformsMap
              stopName={data.stop.name}
              platforms={data.platforms}
              scope={effectiveScope}
              onSelectAll={platformsCount > 1 ? switchToAll : undefined}
              onSelectPlatform={switchToPlatform}
            />
          </aside>
        )}
      </div>
    </section>
  );
}
