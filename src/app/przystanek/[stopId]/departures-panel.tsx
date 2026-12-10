"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { StopPlatformsMap, type StopPlatformInfo } from "@/components/stop-platforms-map";
import { VehicleAmenities, type VehicleInfoBadgeData } from "@/components/vehicle-amenities";
import { isFavoriteStop, subscribeFavoriteStops, toggleFavoriteStop } from "@/lib/favorites";
import { currentWarsawSeconds, formatCountdownSeconds, formatTransitMode } from "@/lib/format";

type Departure = {
  platformId?: string;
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
  stop: { name: string };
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
    async function load() {
      try {
        const params = new URLSearchParams();
        if (scope === "all") params.set("scope", "all");
        if (selectedLine) params.set("line", selectedLine);
        const query = params.toString();
        const response = await fetch(
          `/api/zditm/stops/${encodeURIComponent(stopId)}/departures${query ? `?${query}` : ""}`,
          { cache: "no-store" },
        );
        if (!response.ok) throw new Error("Request failed");
        const nextData: DeparturesResponse = await response.json();
        if (active) {
          setData(nextData);
          setError(false);
        }
      } catch {
        if (active) setError(true);
      }
    }

    void load();
    const timer = window.setInterval(() => void load(), 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [scope, selectedLine, stopId]);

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

  if (error) {
    return (
      <p className="mt-8 rounded-2xl border border-[#e8c7bb] bg-[#fff7f4] p-5 text-sm text-[#82371f]">
        Nie udało się pobrać odjazdów. Spróbuj odświeżyć stronę.
      </p>
    );
  }
  if (!data) return <p className="mt-8 text-[#65736c]">Szukamy najbliższych odjazdów…</p>;

  const fetchedTime = data.realtimeFetchedAt
    ? new Intl.DateTimeFormat("pl-PL", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(
        new Date(data.realtimeFetchedAt),
      )
    : null;
  const availableLines = data.availableLines ?? [];
  const platformsCount = data.platforms?.length ?? 1;
  const effectiveScope = platformsCount > 1 ? scope : "single";

  return (
    <section className="mt-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#dce3de] pb-5">
        <div>
          <p className="text-sm font-medium text-[#29725a]">
            Najbliższe odjazdy (kolejne 24 h) ·{" "}
            {effectiveScope === "all" ? `wszystkie stanowiska (${platformsCount})` : `stan. ${stopId}`}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{data.stop.name}</h1>
            <button
              type="button"
              onClick={() => {
                toggleFavoriteStop({ stopId, name: data.stop.name });
                setPinned(isFavoriteStop(stopId));
              }}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                pinned
                  ? "bg-[#29725a] text-white"
                  : "border border-[#cfd9d3] bg-white text-[#29725a] hover:border-[#29725a] hover:bg-[#edf6f1]"
              }`}
            >
              {pinned
                ? "★ Przypięty"
                : effectiveScope === "all"
                  ? `☆ Przypnij stan. ${stopId}`
                  : "☆ Przypnij do startu"}
            </button>
          </div>
        </div>
        <p className="text-xs text-[#65736c]">
          {data.realtimeAvailable
            ? `dane na żywo ZDiTM${fetchedTime ? ` · ${fetchedTime}` : ""}`
            : "rozkład ZDiTM · odświeżane co 15 s"}
        </p>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.25fr_0.9fr] lg:items-start">
        <div className="min-w-0">
          {/* Filtr linii (wybór konkretnego stanowiska znajduje się w jednym miejscu: na mapie i liście stanowisk) */}
          {(availableLines.length > 1 || platformsCount > 1) && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#dce3de] bg-white p-3">
              {availableLines.length > 1 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-xs font-semibold text-[#5b6b64]">Filtr linii:</span>
                  <button
                    type="button"
                    onClick={() => setSelectedLine(null)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                      selectedLine === null
                        ? "bg-[#14211d] text-white shadow-2xs"
                        : "bg-[#f1f5f3] text-[#45564f] hover:bg-[#e3eee8]"
                    }`}
                  >
                    Wszystkie
                  </button>
                  {availableLines.map((item) => {
                    const active = selectedLine === item.line;
                    const isTram = item.mode === "TRAM";
                    return (
                      <button
                        key={item.line}
                        type="button"
                        onClick={() => setSelectedLine(active ? null : item.line)}
                        className={`rounded-xl px-2.5 py-1.5 text-xs font-bold transition ${
                          active
                            ? isTram
                              ? "bg-[#2563eb] text-white shadow-2xs"
                              : "bg-[#1f7a5a] text-white shadow-2xs"
                            : isTram
                              ? "bg-[#e3ecf9] text-[#234a85] hover:bg-[#d2e2f7]"
                              : "bg-[#e2f0e9] text-[#1f604a] hover:bg-[#cfe7db]"
                        }`}
                      >
                        {item.line}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span className="text-xs font-medium text-[#5b6b64]">
                  {effectiveScope === "all" ? `Wszystkie stanowiska (${platformsCount})` : `Stanowisko ${stopId}`}
                </span>
              )}

              {platformsCount > 1 && (
                <a
                  href="#stanowiska-mapa"
                  className="inline-flex items-center gap-1 rounded-xl bg-[#edf6f1] px-2.5 py-1.5 text-xs font-bold text-[#1f5c48] transition hover:bg-[#dceee4] lg:hidden"
                >
                  <span>Stanowiska ({platformsCount})</span>
                  <span aria-hidden="true">↓</span>
                </a>
              )}
            </div>
          )}

          {data.alerts && data.alerts.length > 0 && (
            <div className="mb-3 space-y-2 rounded-2xl border border-[#ebc9b9] bg-[#fff5f0] p-4 text-xs text-[#7c321c]">
              {data.alerts.map((alert) => (
                <div key={alert.id}>
                  <p className="font-bold">⚠️ {alert.effectLabel}: {alert.header}</p>
                  {alert.description && <p className="mt-1 leading-5 text-[#5e3a2d]">{alert.description}</p>}
                </div>
              ))}
            </div>
          )}

          <div className="divide-y divide-[#e4e9e6]">
            {data.departures.length === 0 ? (
              <p className="py-8 text-sm text-[#65736c]">
                {selectedLine
                  ? `Brak odjazdów linii ${selectedLine} z tego stanowiska w najbliższych 24 godzinach.`
                  : "Brak odjazdów z tego stanowiska w najbliższych 24 godzinach."}
              </p>
            ) : (
              data.departures.map((departure, index) => {
                const countdown = !departure.cancelled
                  ? formatCountdownSeconds(departure.effectiveSeconds, nowSec, true)
                  : null;
                return (
                  <article
                    className="grid grid-cols-[auto_auto_1fr] items-center gap-4 py-4 sm:py-5"
                    key={`${departure.tripId}-${departure.scheduledTime}-${index}`}
                  >
                    <div className="min-w-[70px] text-lg font-semibold tabular-nums">
                      <div className="flex items-center gap-1.5">
                        <time className={departure.cancelled ? "text-[#9c4630] line-through" : ""}>
                          {departure.actualTime ?? departure.scheduledTime}
                        </time>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1">
                        {countdown && (
                          <span
                            className={`inline-block rounded-md px-1.5 py-0.5 text-[11px] font-bold ${
                              countdown === "teraz" ? "bg-[#29725a] text-white" : "bg-[#e7f3ed] text-[#1f604a]"
                            }`}
                          >
                            {countdown}
                          </span>
                        )}
                        {departure.isNextDay && (
                          <span className="inline-block rounded-md bg-[#eef2f0] px-1.5 py-0.5 text-[10px] font-semibold text-[#56665f]">
                            jutro
                          </span>
                        )}
                      </div>
                      {departure.actualTime && departure.actualTime !== departure.scheduledTime ? (
                        <p className="mt-0.5 text-xs font-medium text-[#65736c]">plan {departure.scheduledTime}</p>
                      ) : null}
                    </div>
                    <Link
                      href={`/linia/${encodeURIComponent(departure.line)}`}
                      title={`Zobacz trasę linii ${departure.line}`}
                      className={`flex h-10 min-w-10 items-center justify-center rounded-xl px-2 text-sm font-bold transition ${
                        departure.mode === "TRAM"
                          ? "bg-[#e3ecf9] text-[#234a85] hover:bg-[#d2e2f7]"
                          : "bg-[#e2f0e9] text-[#1f604a] hover:bg-[#cfe7db]"
                      }`}
                    >
                      {departure.line}
                    </Link>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {departure.vehicleInfo?.id ? (
                          <Link
                            href={`/pojazd/${departure.vehicleInfo.id}`}
                            title={`Śledź ten pojazd linii ${departure.line} na żywo`}
                            className="truncate font-semibold text-[#14211d] transition hover:text-[#29725a] hover:underline"
                          >
                            {departure.headsign ?? "Kierunek w trakcie aktualizacji"}
                          </Link>
                        ) : (
                          <h2 className="truncate font-semibold">{departure.headsign ?? "Kierunek w trakcie aktualizacji"}</h2>
                        )}
                        {effectiveScope === "all" && departure.platformId && (
                          <button
                            type="button"
                            onClick={() => switchToPlatform(departure.platformId!)}
                            title={`Pokaż odjazdy tylko ze stanowiska ${departure.platformId}`}
                            className="shrink-0 rounded-md bg-[#eef3f0] px-1.5 py-0.5 text-[11px] font-semibold text-[#2d5646] transition hover:bg-[#dceee4]"
                          >
                            stan. {departure.platformId}
                          </button>
                        )}
                      </div>
                      <p
                        className={`mt-1 text-sm ${
                          departure.cancelled || (departure.delayMinutes !== null && departure.delayMinutes > 0)
                            ? "font-medium text-[#9c4630]"
                            : "text-[#65736c]"
                        }`}
                      >
                        {formatTransitMode(departure.mode)} · {statusLabel(departure)}
                      </p>
                      <VehicleAmenities info={departure.vehicleInfo} />
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </div>

        {/* Prawa kolumna (sticky na desktop/tablet): mini-mapa wszystkich stanowisk tego przystanku */}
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
