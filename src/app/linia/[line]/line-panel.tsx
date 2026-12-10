"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { currentWarsawSeconds, formatCountdownSeconds, formatTransitMode } from "@/lib/format";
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
      <p className="mt-8 rounded-2xl border border-[#e8c7bb] bg-[#fff7f4] p-5 text-sm text-[#82371f]">
        Nie udało się pobrać rozkładu tej linii. Spróbuj odświeżyć stronę.
      </p>
    );
  }
  if (!data) return <p className="mt-8 text-[#65736c]">Ładowanie trasy linii…</p>;

  const modeLabel = formatTransitMode(data.mode);
  const fetchedTime = data.realtimeFetchedAt
    ? new Intl.DateTimeFormat("pl-PL", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(
        new Date(data.realtimeFetchedAt),
      )
    : null;

  return (
    <section className="mt-8 grid gap-8 lg:grid-cols-[0.95fr_1.05fr]">
      <div>
        <div className="border-b border-[#dce3de] pb-5">
          <p className="text-sm font-semibold text-[#29725a]">{modeLabel} · Szczecin</p>
          <h1 className="mt-1 text-4xl font-semibold tracking-tight">Linia {data.line}</h1>
          <p className="mt-2 text-sm leading-6 text-[#65736c]">
            Najpierw wybierz kierunek i przystanek. Dopiero wtedy pokażemy odjazdy tej konkretnej linii.
          </p>
        </div>
        {data.onDemand && (
          <div className="mt-4 rounded-2xl border border-[#d8cef2] bg-[#f5f2fc] p-4 text-xs leading-5 text-[#442a80]">
            <p className="font-bold">📞 Linia na żądanie (transport na telefon)</p>
            <p className="mt-1">
              Kurs należy zamówić telefonicznie minimum <strong>{data.onDemand.leadMinutes} minut wcześniej</strong> pod
              numerem{" "}
              <a
                href={`tel:+48${data.onDemand.phone.replace(/\s+/g, "")}`}
                className="font-bold underline underline-offset-2"
              >
                {data.onDemand.phone}
              </a>
              .
            </p>
          </div>
        )}
        {data.alerts && data.alerts.length > 0 && (
          <div className="mt-4 space-y-2 rounded-2xl border border-[#ebc9b9] bg-[#fff5f0] p-4 text-xs text-[#7c321c]">
            {data.alerts.map((alert) => (
              <div key={alert.id}>
                <p className="font-bold">⚠️ {alert.effectLabel}: {alert.header}</p>
                {alert.description && <p className="mt-1 leading-5 text-[#5e3a2d]">{alert.description}</p>}
              </div>
            ))}
          </div>
        )}
        <label className="mt-5 block text-sm font-semibold">
          Kierunek
          <select
            className="mt-2 w-full rounded-xl border border-[#cfd9d3] bg-white px-3 py-2.5 outline-none focus:border-[#29725a]"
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
        <div className="mt-6 rounded-3xl border border-[#dce3de] bg-white p-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">Trasa do {data.selectedVariant.headsign ?? "wybranego kierunku"}</h2>
            <span className="text-xs font-medium text-[#65736c]">{data.stops.length} przystanków</span>
          </div>
          <p className="mt-2 text-sm text-[#65736c]">Kliknij swój przystanek, aby zobaczyć realne odjazdy.</p>
          <div className="mt-4 max-h-[510px] divide-y divide-[#e4e9e6] overflow-y-auto">
            {data.stops.map((stop) => {
              const selected = data.selectedStop?.externalId === stop.externalId;
              return (
                <div
                  key={`${stop.sequence}-${stop.externalId}`}
                  className={`flex items-center gap-1 pr-1 transition ${
                    selected ? "rounded-xl bg-[#e9f4ee] text-[#205a47]" : "hover:bg-[#f4f7f5]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setStopId(stop.externalId)}
                    className="flex min-w-0 flex-1 items-center gap-3 px-2 py-3 text-left text-sm"
                  >
                    <span className="w-7 shrink-0 text-xs font-bold text-[#29725a]">
                      {String(stop.sequence).padStart(2, "0")}
                    </span>
                    <span className="truncate font-medium">{stop.name}</span>
                  </button>
                  <Link
                    href={`/przystanek/${encodeURIComponent(stop.externalId)}`}
                    title={`Przejdź do tablicy przystanku ${stop.name}`}
                    className="shrink-0 rounded-lg px-2 py-1.5 text-xs font-semibold text-[#64756d] transition hover:bg-white hover:text-[#1f5c48]"
                  >
                    ↗
                  </Link>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <aside className="rounded-3xl bg-[#14211d] p-6 text-white sm:p-8">
        {!data.selectedStop ? (
          <>
            <p className="text-sm font-medium text-[#9acbb5]">Krok 2 z 2</p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight">Wybierz przystanek z trasy.</h2>
            <p className="mt-3 max-w-md text-sm leading-6 text-[#b7c8c0]">
              Nie pokazujemy tu losowych odjazdów z różnych miejsc. Po wyborze zobaczysz wyłącznie linię {data.line} w
              tym kierunku.
            </p>
          </>
        ) : (
          <>
            <p className="text-sm font-medium text-[#9acbb5]">
              Odjazdy linii {data.line} (kolejne 24 h) · {data.selectedVariant.headsign ?? "wybrany kierunek"}
            </p>
            <Link
              href={`/przystanek/${encodeURIComponent(data.selectedStop.externalId)}`}
              title="Przejdź do pełnej tablicy tego przystanku"
              className="group mt-2 inline-flex items-center gap-2 text-2xl font-semibold tracking-tight text-white transition hover:text-[#9acbb5]"
            >
              <span className="underline decoration-white/30 underline-offset-4 group-hover:decoration-[#9acbb5]">
                {data.selectedStop.name}
              </span>
              <span aria-hidden="true" className="text-lg text-[#9acbb5]">
                ↗
              </span>
            </Link>
            <p className="mt-2 text-xs text-[#b7c8c0]">
              {data.realtimeAvailable
                ? `Dane na żywo ZDiTM${fetchedTime ? ` (pobrano ${fetchedTime})` : ""} · odświeżane co 30 s.`
                : "Teraz nie udało się pobrać aktualizacji na żywo ZDiTM — pokazujemy planowy rozkład."}
            </p>
            <div className="mt-6 divide-y divide-white/15">
              {data.departures.length === 0 ? (
                <p className="py-5 text-sm text-[#b7c8c0]">Brak kursów tej linii w tym kierunku w najbliższych 24 godzinach.</p>
              ) : (
                data.departures.map((departure, idx) => {
                  const countdown = !departure.cancelled
                    ? formatCountdownSeconds(departure.effectiveSeconds, nowSec, true)
                    : null;
                  return (
                    <article
                      className="flex items-center justify-between gap-4 py-4"
                      key={`${departure.tripId}-${departure.scheduledTime}-${idx}`}
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <time
                            className={
                              departure.cancelled
                                ? "text-lg font-semibold text-[#f0aa92] line-through"
                                : "text-lg font-semibold tabular-nums"
                            }
                          >
                            {departure.actualTime ?? departure.scheduledTime}
                          </time>
                          {countdown && (
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold ${
                                countdown === "teraz"
                                  ? "bg-[#29725a] text-white"
                                  : "bg-[#244c3d] text-[#a7e0c6]"
                              }`}
                            >
                              {countdown}
                            </span>
                          )}
                          {departure.isNextDay && (
                            <span className="rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#c5d7cf]">
                              jutro
                            </span>
                          )}
                        </div>
                        {departure.actualTime && departure.actualTime !== departure.scheduledTime && (
                          <p className="mt-1 text-xs text-[#b7c8c0]">plan {departure.scheduledTime}</p>
                        )}
                      </div>
                      <span
                        className={`rounded-full px-3 py-1 text-xs font-bold ${
                          departure.cancelled || (departure.delayMinutes !== null && departure.delayMinutes > 0)
                            ? "bg-[#8e3c2a] text-[#ffe4dc]"
                            : "bg-white/10 text-[#d8ebe1]"
                        }`}
                      >
                        {departureStatus(departure)}
                      </span>
                    </article>
                  );
                })
              )}
            </div>
            <Link
              className="mt-6 inline-flex rounded-xl bg-white px-4 py-3 text-sm font-semibold text-[#14211d] transition hover:bg-[#dff0e8]"
              href={`/przystanek/${encodeURIComponent(data.selectedStop.externalId)}`}
            >
              Wszystkie linie z tego przystanku →
            </Link>
          </>
        )}
      </aside>
    </section>
  );
}
