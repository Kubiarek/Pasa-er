"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, ArrowUpRight, Phone } from "lucide-react";

import { currentWarsawSeconds, formatCountdownSeconds, formatTransitMode } from "@/lib/format";
import { lineCategoryLabel, lineSolidBadgeClass } from "@/lib/line-style";
import { LineMap } from "./line-map";

type Departure = {
  scheduledTime: string;
  effectiveSeconds: number;
  isNextDay?: boolean;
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
  onDemand?: { phone: string; leadMinutes: number } | null;
  alerts?: LineAlert[];
  variants: Variant[];
  selectedVariant: Variant;
  stops: Stop[];
  selectedStop: { externalId: string; name: string } | null;
  departures: Departure[];
};

function departureStatus(departure: Departure) {
  if (departure.cancelled) return "kurs odwołany";
  if (departure.delayMinutes === null) return "rozkładowo";
  if (departure.delayMinutes < 0) return `${Math.abs(departure.delayMinutes)} min przed czasem`;
  if (departure.delayMinutes === 0) return "na czas";
  return `+${departure.delayMinutes} min`;
}

export function LinePanel({ line }: { line: string }) {
  const [data, setData] = useState<LineResponse | null>(null);
  const [variantTripId, setVariantTripId] = useState("");
  const [stopId, setStopId] = useState("");
  const [error, setError] = useState(false);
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
    async function load() {
      const query = new URLSearchParams();
      if (variantTripId) query.set("trip", variantTripId);
      if (stopId) query.set("stop", stopId);
      try {
        const response = await fetch(`/api/zditm/lines/${encodeURIComponent(line)}/departures?${query.toString()}`, {
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Request failed");
        const payload = (await response.json()) as LineResponse;
        if (active) {
          setData(payload);
          setError(false);
        }
      } catch {
        if (active) setError(true);
      }
    }
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [line, variantTripId, stopId]);

  if (error) {
    return (
      <p className="mt-6 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] p-4 text-sm text-[var(--danger-text)]">
        Nie udało się pobrać rozkładu tej linii. Spróbuj odświeżyć stronę.
      </p>
    );
  }
  if (!data) return <p className="mt-6 text-sm text-[var(--text-secondary)]">Ładowanie trasy linii...</p>;

  const modeLabel = lineCategoryLabel(data.line, data.mode, Boolean(data.onDemand)) || formatTransitMode(data.mode);
  const fetchedTime = data.realtimeFetchedAt
    ? new Intl.DateTimeFormat("pl-PL", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(
        new Date(data.realtimeFetchedAt),
      )
    : null;

  return (
    <section className="mt-5 grid gap-6 lg:grid-cols-[0.95fr_1.05fr] lg:items-start">
      <div>
        <div className="border-b border-[var(--border-subtle)] pb-4">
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
              <p className="text-xs font-semibold text-[var(--accent-text)]">{modeLabel} · Szczecin</p>
              <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
                Linia {data.line}
              </h1>
            </div>
          </div>
        </div>

        {data.onDemand && (
          <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-[#7C3AED]/30 bg-[#7C3AED]/10 p-3.5 text-xs leading-5 text-[#C4B5FD] light:text-[#5B21B6]">
            <Phone className="mt-0.5 size-4 shrink-0" strokeWidth={1.9} />
            <div>
              <p className="font-bold">Linia na żądanie (transport na telefon)</p>
              <p className="mt-1 text-[var(--text-secondary)]">
                Kurs należy zamówić telefonicznie minimum{" "}
                <strong className="text-[var(--text-primary)]">{data.onDemand.leadMinutes} minut wcześniej</strong> pod
                numerem{" "}
                <a
                  href={`tel:+48${data.onDemand.phone.replace(/\s+/g, "")}`}
                  className="font-bold text-[var(--text-primary)] underline underline-offset-2"
                >
                  {data.onDemand.phone}
                </a>
                .
              </p>
            </div>
          </div>
        )}

        {data.alerts && data.alerts.length > 0 && (
          <div className="mt-4 space-y-2 rounded-2xl border border-[var(--warn-border)] bg-[var(--warn-soft)] p-3.5 text-xs text-[var(--warn-text)]">
            {data.alerts.map((alert) => (
              <div key={alert.id} className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.9} />
                <div>
                  <p className="font-bold">
                    {alert.effectLabel}: {alert.header}
                  </p>
                  {alert.description && (
                    <p className="mt-1 leading-5 text-[var(--text-secondary)]">{alert.description}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
          Kierunek
          <select
            className="mt-1.5 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2.5 text-sm font-medium text-[var(--text-primary)] outline-none focus:border-[var(--accent-border)]"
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

        <div className="mt-5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-[var(--text-primary)]">
              Trasa do {data.selectedVariant.headsign ?? "wybranego kierunku"}
            </h2>
            <span className="text-xs font-medium text-[var(--text-secondary)] tabular-nums">
              {data.stops.length} przystanków
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">Kliknij przystanek, aby zobaczyć realne odjazdy.</p>
          <div className="mt-3 max-h-127.5 divide-y divide-[var(--border-subtle)] overflow-y-auto">
            {data.stops.map((stop) => {
              const selected = data.selectedStop?.externalId === stop.externalId;
              return (
                <div
                  key={`${stop.sequence}-${stop.externalId}`}
                  className={`flex items-center gap-1 pr-1 transition ${
                    selected
                      ? "rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : "hover:bg-[var(--bg-elevated)]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setStopId(stop.externalId)}
                    className="flex min-w-0 flex-1 items-center gap-3 px-2 py-2.5 text-left text-sm"
                  >
                    <span className="w-7 shrink-0 text-xs font-bold text-[var(--accent-text)] tabular-nums">
                      {String(stop.sequence).padStart(2, "0")}
                    </span>
                    <span className="truncate font-medium">{stop.name}</span>
                  </button>
                  <Link
                    href={`/przystanek/${encodeURIComponent(stop.externalId)}`}
                    title={`Przejdź do tablicy przystanku ${stop.name}`}
                    className="flex size-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <ArrowUpRight className="size-3.5" strokeWidth={2} />
                  </Link>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <aside className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 sm:p-6 lg:sticky lg:top-20">
        {!data.selectedStop ? (
          <>
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--accent-text)]">Krok 2 z 2</p>
            <h2 className="mt-2 text-xl font-bold tracking-tight text-[var(--text-primary)]">
              Wybierz przystanek z trasy
            </h2>
            <p className="mt-2 max-w-md text-sm leading-6 text-[var(--text-secondary)]">
              Po kliknięciu przystanku po lewej pokażemy najbliższe odjazdy linii {data.line} w tym kierunku wraz z
              opóźnieniami GPS na żywo.
            </p>
          </>
        ) : (
          <>
            <p className="text-xs font-semibold text-[var(--accent-text)]">
              Odjazdy linii {data.line} (24 h) · {data.selectedVariant.headsign ?? "wybrany kierunek"}
            </p>
            <Link
              href={`/przystanek/${encodeURIComponent(data.selectedStop.externalId)}`}
              title="Przejdź do pełnej tablicy tego przystanku"
              className="group mt-1.5 inline-flex items-center gap-1.5 text-xl font-bold tracking-tight text-[var(--text-primary)] transition hover:text-[var(--accent-text)]"
            >
              <span className="underline decoration-[var(--border-strong)] underline-offset-4 group-hover:decoration-[var(--accent-text)]">
                {data.selectedStop.name}
              </span>
              <ArrowUpRight className="size-4 text-[var(--accent-text)]" strokeWidth={2} />
            </Link>
            <p className="mt-1.5 text-xs text-[var(--text-secondary)] tabular-nums">
              {data.realtimeAvailable
                ? `GPS ZDiTM${fetchedTime ? ` (${fetchedTime})` : ""} · odświeżane co 30 s`
                : "Brak aktualizacji GPS ZDiTM — pokazujemy planowy rozkład."}
            </p>

            <div className="mt-5 divide-y divide-[var(--border-subtle)]">
              {data.departures.length === 0 ? (
                <p className="py-5 text-sm text-[var(--text-secondary)]">
                  Brak kursów tej linii w tym kierunku w najbliższych 24 godzinach.
                </p>
              ) : (
                data.departures.map((departure, idx) => {
                  const countdown = !departure.cancelled
                    ? formatCountdownSeconds(departure.effectiveSeconds, nowSec, true)
                    : null;
                  const delay = departure.delayMinutes;
                  const pillTone = departure.cancelled
                    ? "bg-[var(--danger-soft)] text-[var(--danger-text)]"
                    : delay !== null && delay >= 4
                      ? "bg-[var(--danger-soft)] text-[var(--danger-text)]"
                      : delay !== null && delay > 0
                        ? "bg-[var(--warn-soft)] text-[var(--warn-text)]"
                        : delay !== null && delay <= 0
                          ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                          : "bg-[var(--bg-elevated)] text-[var(--text-secondary)]";

                  return (
                    <article
                      className="flex items-center justify-between gap-4 py-3.5"
                      key={`${departure.tripId}-${departure.scheduledTime}-${idx}`}
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <time
                            className={`text-base font-bold tabular-nums ${
                              departure.cancelled ? "text-[var(--danger-text)] line-through" : "text-[var(--text-primary)]"
                            }`}
                          >
                            {departure.actualTime ?? departure.scheduledTime}
                          </time>
                          {countdown && (
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                                countdown === "teraz"
                                  ? "bg-[var(--accent)] text-white"
                                  : "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                              }`}
                            >
                              {countdown}
                            </span>
                          )}
                          {departure.isNextDay && (
                            <span className="rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                              jutro
                            </span>
                          )}
                        </div>
                        {departure.actualTime && departure.actualTime !== departure.scheduledTime && (
                          <p className="mt-0.5 text-xs text-[var(--text-muted)] tabular-nums">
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
              className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--accent-hover)]"
              href={`/przystanek/${encodeURIComponent(data.selectedStop.externalId)}`}
            >
              <span>Wszystkie linie z tego przystanku</span>
              <ArrowRight className="size-4" strokeWidth={2} />
            </Link>
          </>
        )}
      </aside>
    </section>
  );
}
