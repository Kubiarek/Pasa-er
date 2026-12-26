"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, ArrowUpRight, CalendarClock, Info, Phone, RefreshCw } from "lucide-react";

import { currentWarsawSeconds, formatCountdownSeconds, formatTransitMode } from "@/lib/format";
import { lineCategoryLabel, lineSolidBadgeClass } from "@/lib/line-style";
import { LineMap } from "./line-map";

type Departure = {
  scheduledTime: string;
  effectiveSeconds: number;
  isNextDay?: boolean;
  isFutureOperatingDay?: boolean;
  actualTime: string | null;
  delayMinutes: number | null;
  cancelled: boolean;
  tripId: string;
};

type Stop = {
  externalId: string;
  name: string;
  latitude: number;
  longitude: number;
  sequence: number;
};

type Variant = {
  tripId: string;
  headsign: string | null;
  directionId: number | null;
  shapeId: string | null;
};

type LineAlert = {
  id: string;
  header: string;
  description: string;
  effectLabel: string;
  severity: "high" | "medium" | "info";
  url: string | null;
};

type LineResponse = {
  line: string;
  mode: string;
  realtimeAvailable: boolean;
  realtimeFetchedAt: string | null;
  generatedAt: string;
  operatingToday?: boolean;
  operatingIn24h?: boolean;
  noTripsInFeed?: boolean;
  nextOperatingDate?: string | null;
  nextOperatingLabel?: string | null;
  departuresDateLabel?: string | null;
  onDemand?: { phone: string; leadMinutes: number } | null;
  alerts?: LineAlert[];
  variants: Variant[];
  selectedVariant: Variant | null;
  stops: Stop[];
  selectedStop: { externalId: string; name: string } | null;
  departures: Departure[];
};

function departureStatus(departure: Departure) {
  if (departure.cancelled) return "kurs odwołany";
  if (departure.isFutureOperatingDay) return "planowo";
  if (departure.delayMinutes === null) return "rozkładowo";
  if (departure.delayMinutes < 0) return `${Math.abs(departure.delayMinutes)} min przed czasem`;
  if (departure.delayMinutes === 0) return "na czas";
  return `+${departure.delayMinutes} min`;
}

export function LinePanel({ line }: { line: string }) {
  const [data, setData] = useState<LineResponse | null>(null);
  const [variantTripId, setVariantTripId] = useState("");
  const [stopId, setStopId] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [nowSec, setNowSec] = useState<number | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setNowSec(currentWarsawSeconds()), 0);
    const clockTick = window.setInterval(() => setNowSec(currentWarsawSeconds()), 15_000);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(clockTick);
    };
  }, []);

  useEffect(() => {
    let active = true;
    let controller: AbortController | null = null;

    async function load() {
      controller?.abort();
      controller = new AbortController();
      const query = new URLSearchParams();
      if (variantTripId) query.set("trip", variantTripId);
      if (stopId) query.set("stop", stopId);
      try {
        const response = await fetch(`/api/zditm/lines/${encodeURIComponent(line)}/departures?${query.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!active || controller.signal.aborted) return;
        if (response.status === 404) {
          setNotFound(true);
          setError(false);
          setData(null);
          return;
        }
        if (!response.ok) throw new Error("Request failed");
        const payload = (await response.json()) as LineResponse;
        if (active && !controller.signal.aborted) {
          setData(payload);
          setNotFound(false);
          setError(false);
        }
      } catch (err) {
        if (active && (err as Error).name !== "AbortError") {
          setError(true);
        }
      }
    }
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(timer);
    };
  }, [line, retryTick, stopId, variantTripId]);

  if (notFound) {
    return (
      <div className="mt-6 rounded-2xl border border-(--border-strong) bg-(--bg-card) p-5">
        <div className="flex items-start gap-2.5">
          <Info className="mt-0.5 size-4 shrink-0 text-(--text-secondary)" strokeWidth={2} />
          <div>
            <p className="text-sm font-bold text-foreground">Nie znaleziono linii „{line}”</p>
            <p className="mt-1 text-xs leading-5 text-(--text-secondary)">
              Ta linia nie występuje obecnie w rozkładzie ZDiTM Szczecin (mogła zostać zawieszona albo mieć inny numer).
            </p>
            <Link
              href="/"
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-(--accent) px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-(--accent-hover)"
            >
              <span>Wróć do planera</span>
              <ArrowRight className="size-3.5" strokeWidth={2} />
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-(--danger-border) bg-(--danger-soft) p-4 text-sm text-(--danger-text)">
        <p>Nie udało się pobrać rozkładu tej linii. Sprawdź połączenie z internetem.</p>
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

  if (!data) return <p className="mt-6 text-sm text-(--text-secondary)">Ładowanie trasy linii...</p>;

  const modeLabel = lineCategoryLabel(data.line, data.mode, Boolean(data.onDemand)) || formatTransitMode(data.mode);
  const fetchedTime = data.realtimeFetchedAt
    ? new Intl.DateTimeFormat("pl-PL", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(
        new Date(data.realtimeFetchedAt),
      )
    : null;
  const operatingToday = data.operatingToday !== false;
  const operatingIn24h = data.operatingIn24h !== false;

  return (
    <section className="mt-5 grid gap-6 lg:grid-cols-[0.95fr_1.05fr] lg:items-start">
      <div>
        <div className="border-b border-(--border-subtle) pb-4">
          <div className="flex items-center gap-2.5">
            <span
              className={`inline-flex h-10 min-w-11 items-center justify-center rounded-xl px-2.5 text-lg font-bold tabular-nums ${lineSolidBadgeClass(
                data.line,
                data.mode,
                Boolean(data.onDemand),
              )}`}
            >
              {data.line}
            </span>
            <div>
              <p className="text-xs font-semibold text-(--accent-text)">{modeLabel} · Szczecin</p>
              <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
                Linia {data.line}
              </h1>
            </div>
          </div>
        </div>

        {error && (
          <div className="mt-4 flex items-center justify-between gap-2 rounded-2xl border border-(--warn-border) bg-(--warn-soft) px-3.5 py-2.5 text-xs text-(--warn-text)">
            <span>Chwilowy brak połączenia — pokazujemy ostatnie pobrane dane.</span>
            <button
              type="button"
              onClick={() => setRetryTick((t) => t + 1)}
              className="shrink-0 font-bold underline underline-offset-2"
            >
              Odśwież
            </button>
          </div>
        )}

        {!operatingIn24h && !data.noTripsInFeed && (
          <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-(--warn-border) bg-(--warn-soft) p-3.5 text-xs leading-5 text-(--warn-text)">
            <CalendarClock className="mt-0.5 size-4 shrink-0" strokeWidth={1.9} />
            <div>
              <p className="font-bold">Linia {data.line} nie kursuje dziś ani jutro</p>
              <p className="mt-0.5 text-(--text-secondary)">
                {data.nextOperatingLabel ? (
                  <>
                    Obowiązuje rozkład weekendowy lub świąteczny. Najbliższy dzień kursowania:{" "}
                    <strong className="text-foreground">{data.nextOperatingLabel}</strong> — poniżej możesz przejrzeć
                    trasę i planowe odjazdy na ten dzień.
                  </>
                ) : (
                  "Brak zaplanowanych kursów tej linii w najbliższych 14 dniach. Poniżej pokazujemy przebieg trasy."
                )}
              </p>
            </div>
          </div>
        )}

        {operatingIn24h && !operatingToday && (
          <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-(--border-strong) bg-(--bg-elevated) p-3.5 text-xs leading-5 text-(--text-secondary)">
            <CalendarClock className="mt-0.5 size-4 shrink-0 text-(--accent-text)" strokeWidth={1.9} />
            <p>
              <strong className="text-foreground">Linia {data.line} nie kursuje dzisiaj</strong> — po wybraniu
              przystanku pokażemy jutrzejsze kursy.
            </p>
          </div>
        )}

        {data.onDemand && (
          <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-[#7C3AED]/30 bg-[#7C3AED]/10 p-3.5 text-xs leading-5 text-[#C4B5FD] light:text-[#5B21B6]">
            <Phone className="mt-0.5 size-4 shrink-0" strokeWidth={1.9} />
            <div>
              <p className="font-bold">Linia na żądanie (transport na telefon)</p>
              <p className="mt-1 text-(--text-secondary)">
                Kurs należy zamówić telefonicznie minimum{" "}
                <strong className="text-foreground">{data.onDemand.leadMinutes} minut wcześniej</strong> pod
                numerem{" "}
                <a
                  href={`tel:+48${data.onDemand.phone.replace(/\s+/g, "")}`}
                  className="font-bold text-foreground underline underline-offset-2"
                >
                  {data.onDemand.phone}
                </a>
                .
              </p>
            </div>
          </div>
        )}

        {data.alerts && data.alerts.length > 0 && (
          <div className="mt-4 space-y-2 rounded-2xl border border-(--warn-border) bg-(--warn-soft) p-3.5 text-xs text-(--warn-text)">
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

        {data.noTripsInFeed || !data.selectedVariant ? (
          <div className="mt-5 rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-5 text-sm text-(--text-secondary)">
            <p className="font-semibold text-foreground">Brak zaplanowanych kursów w aktualnym rozkładzie</p>
            <p className="mt-1.5 text-xs leading-5">
              Linia {data.line} figuruje w wykazie ZDiTM Szczecin, ale obecny pakiet rozkładów GTFS nie zawiera dla niej
              żadnych aktywnych kursów (np. linia sezonowa lub czasowo zawieszona).
            </p>
          </div>
        ) : (
          <>
            <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-(--text-secondary)">
              Kierunek
              <select
                className="mt-1.5 w-full rounded-xl border border-(--border-subtle) bg-(--bg-card) px-3 py-2.5 text-sm font-medium text-foreground outline-none focus:border-(--accent-border)"
                value={data.selectedVariant.tripId}
                onChange={(event) => {
                  setVariantTripId(event.target.value);
                  setStopId("");
                }}
              >
                {data.variants.map((variant) => (
                  <option key={variant.tripId} value={variant.tripId}>
                    {variant.headsign ?? "Kierunek w trakcie aktualizacji"}
                  </option>
                ))}
              </select>
            </label>

            <LineMap
              line={data.line}
              mode={data.mode}
              onDemand={Boolean(data.onDemand)}
              tripId={data.selectedVariant.tripId}
              shapeId={data.selectedVariant.shapeId}
              stops={data.stops}
            />

            <div className="mt-5 rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-bold text-foreground">
                  Trasa do {data.selectedVariant.headsign ?? "wybranego kierunku"}
                </h2>
                <span className="text-xs font-medium text-(--text-secondary) tabular-nums">
                  {data.stops.length} przystanków
                </span>
              </div>
              <p className="mt-1 text-xs text-(--text-secondary)">
                {operatingIn24h
                  ? "Kliknij przystanek, aby zobaczyć realne odjazdy."
                  : data.nextOperatingLabel
                    ? `Kliknij przystanek, aby zobaczyć rozkład na ${data.nextOperatingLabel}.`
                    : "Kliknij przystanek, aby sprawdzić jego tablicę."}
              </p>
              <div className="mt-3 max-h-127.5 divide-y divide-(--border-subtle) overflow-y-auto">
                {data.stops.map((stop) => {
                  const selected = data.selectedStop?.externalId === stop.externalId;
                  return (
                    <div
                      key={`${stop.sequence}-${stop.externalId}`}
                      className={`flex items-center gap-1 pr-1 transition ${
                        selected
                          ? "rounded-xl bg-(--accent-soft) text-(--accent-text)"
                          : "hover:bg-(--bg-elevated)"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setStopId(stop.externalId)}
                        className="flex min-w-0 flex-1 items-center gap-3 px-2 py-2.5 text-left text-sm"
                      >
                        <span className="w-7 shrink-0 text-xs font-bold text-(--accent-text) tabular-nums">
                          {String(stop.sequence).padStart(2, "0")}
                        </span>
                        <span className="truncate font-medium">{stop.name}</span>
                      </button>
                      <Link
                        href={`/przystanek/${encodeURIComponent(stop.externalId)}`}
                        title={`Przejdź do tablicy przystanku ${stop.name}`}
                        className="flex size-7 shrink-0 items-center justify-center rounded-lg text-(--text-muted) transition hover:bg-(--bg-hover) hover:text-foreground"
                      >
                        <ArrowUpRight className="size-3.5" strokeWidth={2} />
                      </Link>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>

      {!data.noTripsInFeed && data.selectedVariant && (
        <aside className="rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-5 sm:p-6 lg:sticky lg:top-20">
          {!data.selectedStop ? (
            <>
              <p className="text-xs font-semibold uppercase tracking-wider text-(--accent-text)">Krok 2 z 2</p>
              <h2 className="mt-2 text-xl font-bold tracking-tight text-foreground">
                Wybierz przystanek z trasy
              </h2>
              <p className="mt-2 max-w-md text-sm leading-6 text-(--text-secondary)">
                {operatingIn24h
                  ? `Po kliknięciu przystanku po lewej pokażemy najbliższe odjazdy linii ${data.line} w tym kierunku wraz z opóźnieniami GPS na żywo.`
                  : data.nextOperatingLabel
                    ? `Linia ${data.line} nie kursuje dziś ani jutro — po kliknięciu przystanku pokażemy rozkład na najbliższy dzień kursowania (${data.nextOperatingLabel}).`
                    : `Linia ${data.line} nie ma obecnie zaplanowanych kursów w najbliższych dniach.`}
              </p>
            </>
          ) : (
            <>
              <p className="text-xs font-semibold text-(--accent-text)">
                {data.departuresDateLabel
                  ? `Planowe odjazdy linii ${data.line} (${data.departuresDateLabel})`
                  : `Odjazdy linii ${data.line} (24 h)`}{" "}
                · {data.selectedVariant.headsign ?? "wybrany kierunek"}
              </p>
              <Link
                href={`/przystanek/${encodeURIComponent(data.selectedStop.externalId)}`}
                title="Przejdź do pełnej tablicy tego przystanku"
                className="group mt-1.5 inline-flex items-center gap-1.5 text-xl font-bold tracking-tight text-foreground transition hover:text-(--accent-text)"
              >
                <span className="underline decoration-(--border-strong) underline-offset-4 group-hover:decoration-(--accent-text)">
                  {data.selectedStop.name}
                </span>
                <ArrowUpRight className="size-4 text-(--accent-text)" strokeWidth={2} />
              </Link>
              <p className="mt-1.5 text-xs text-(--text-secondary) tabular-nums">
                {data.departuresDateLabel
                  ? `Rozkład planowy na ${data.nextOperatingLabel ?? data.departuresDateLabel} (dziś i jutro linia nie kursuje).`
                  : data.realtimeAvailable
                    ? `GPS ZDiTM${fetchedTime ? ` (${fetchedTime})` : ""} · odświeżane co 30 s`
                    : "Brak aktualizacji GPS ZDiTM — pokazujemy planowy rozkład."}
              </p>

              <div className="mt-5 divide-y divide-(--border-subtle)">
                {data.departures.length === 0 ? (
                  <p className="py-5 text-sm text-(--text-secondary)">
                    {data.departuresDateLabel
                      ? `Brak odjazdów z tego przystanku w tym kierunku (${data.departuresDateLabel}).`
                      : "Brak kursów tej linii w tym kierunku w najbliższych 24 godzinach."}
                  </p>
                ) : (
                  data.departures.map((departure, idx) => {
                    const countdown =
                      !departure.cancelled && !departure.isFutureOperatingDay
                        ? formatCountdownSeconds(departure.effectiveSeconds, nowSec, true)
                        : null;
                    const delay = departure.delayMinutes;
                    const pillTone = departure.cancelled
                      ? "bg-(--danger-soft) text-(--danger-text)"
                      : delay !== null && delay >= 4
                        ? "bg-(--danger-soft) text-(--danger-text)"
                        : delay !== null && delay > 0
                          ? "bg-(--warn-soft) text-(--warn-text)"
                          : delay !== null && delay <= 0
                            ? "bg-(--accent-soft) text-(--accent-text)"
                            : "bg-(--bg-elevated) text-(--text-secondary)";

                    return (
                      <article
                        className="flex items-center justify-between gap-4 py-3.5"
                        key={`${departure.tripId}-${departure.scheduledTime}-${idx}`}
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <time
                              className={`text-base font-bold tabular-nums ${
                                departure.cancelled ? "text-(--danger-text) line-through" : "text-foreground"
                              }`}
                            >
                              {departure.actualTime ?? departure.scheduledTime}
                            </time>
                            {countdown && (
                              <span
                                className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                                  countdown === "teraz"
                                    ? "bg-(--accent) text-white"
                                    : "bg-(--accent-soft) text-(--accent-text)"
                                }`}
                              >
                                {countdown}
                              </span>
                            )}
                            {departure.isNextDay && (
                              <span className="rounded-md bg-(--bg-elevated) px-1.5 py-0.5 text-[10px] font-semibold text-(--text-secondary)">
                                jutro
                              </span>
                            )}
                            {departure.isFutureOperatingDay && data.departuresDateLabel && (
                              <span className="rounded-md bg-(--bg-elevated) px-1.5 py-0.5 text-[10px] font-semibold text-(--text-secondary)">
                                {data.departuresDateLabel}
                              </span>
                            )}
                          </div>
                          {departure.actualTime && departure.actualTime !== departure.scheduledTime && (
                            <p className="mt-0.5 text-xs text-(--text-muted) tabular-nums">
                              plan {departure.scheduledTime}
                            </p>
                          )}
                        </div>
                        <span className={`rounded-lg px-2.5 py-1 text-xs font-semibold tabular-nums ${pillTone}`}>
                          {departureStatus(departure)}
                        </span>
                      </article>
                    );
                  })
                )}
              </div>

              <Link
                className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-(--accent) px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-(--accent-hover)"
                href={`/przystanek/${encodeURIComponent(data.selectedStop.externalId)}`}
              >
                <span>Wszystkie linie z tego przystanku</span>
                <ArrowRight className="size-4" strokeWidth={2} />
              </Link>
            </>
          )}
        </aside>
      )}
    </section>
  );
}
