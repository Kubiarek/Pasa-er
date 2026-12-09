"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { VehicleAmenities, type VehicleInfoBadgeData } from "@/components/vehicle-amenities";
import { isFavoriteStop, subscribeFavoriteStops, toggleFavoriteStop } from "@/lib/favorites";
import { formatTransitMode } from "@/lib/format";

type Departure = {
  scheduledTime: string;
  actualTime: string | null;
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
  departures: Departure[];
  generatedAt: string;
  realtimeFetchedAt: string | null;
  realtimeAvailable: boolean;
  realtimeMessage: string | null;
  alerts?: StopAlert[];
  scheduleDate: string;
  requestedAfter: string;
};

type DayChoice = "today" | "tomorrow";

function warsawDate(offsetDays: number) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  const date = new Date(Date.UTC(value("year"), value("month") - 1, value("day") + offsetDays));
  return date.toISOString().slice(0, 10);
}

function statusLabel(departure: Departure) {
  if (departure.cancelled) return "odwołany";
  if (departure.delayMinutes === null) return "brak danych o opóźnieniu";
  if (departure.delayMinutes < 0) return `${Math.abs(departure.delayMinutes)} min przed czasem`;
  if (departure.delayMinutes === 0) return "na czas";
  if (departure.delayMinutes === 1) return "1 min opóźnienia";
  return `${departure.delayMinutes} min opóźnienia`;
}

export function DeparturesPanel({ stopId }: { stopId: string }) {
  const [data, setData] = useState<DeparturesResponse | null>(null);
  const [error, setError] = useState(false);
  const [day, setDay] = useState<DayChoice>("today");
  // Puste `after` na "Dziś" oznacza zawsze bieżącą godzinę z serwera (zero hydration mismatch i zero zamrożenia zegara).
  const [after, setAfter] = useState("");
  const [pinned, setPinned] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setPinned(isFavoriteStop(stopId)), 0);
    const unsub = subscribeFavoriteStops(() => setPinned(isFavoriteStop(stopId)));
    return () => {
      window.clearTimeout(timer);
      unsub();
    };
  }, [stopId]);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const params = new URLSearchParams({ date: warsawDate(day === "tomorrow" ? 1 : 0) });
        if (after) params.set("after", after);
        const response = await fetch(`/api/zditm/stops/${encodeURIComponent(stopId)}/departures?${params.toString()}`, {
          cache: "no-store",
        });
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
  }, [after, day, stopId]);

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

  return (
    <section className="mt-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#dce3de] pb-5">
        <div>
          <p className="text-sm font-medium text-[#29725a]">Najbliższe odjazdy · stan. {stopId}</p>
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
              {pinned ? "★ Przypięty" : "☆ Przypnij do startu"}
            </button>
          </div>
        </div>
        <p className="text-xs text-[#65736c]">
          {data.realtimeAvailable
            ? `dane na żywo ZDiTM${fetchedTime ? ` · ${fetchedTime}` : ""}`
            : `rozkład: ${data.scheduleDate}`}
        </p>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3 rounded-2xl border border-[#dce3de] bg-white p-3">
        <div className="flex rounded-xl bg-[#edf2ef] p-1 text-sm font-semibold">
          <button
            className={`rounded-lg px-3 py-2 transition ${
              day === "today" ? "bg-white text-[#14211d] shadow-sm" : "text-[#65736c]"
            }`}
            onClick={() => {
              setDay("today");
              setAfter("");
            }}
            type="button"
          >
            Dziś
          </button>
          <button
            className={`rounded-lg px-3 py-2 transition ${
              day === "tomorrow" ? "bg-white text-[#14211d] shadow-sm" : "text-[#65736c]"
            }`}
            onClick={() => {
              setDay("tomorrow");
              setAfter("07:00");
            }}
            type="button"
          >
            Jutro
          </button>
        </div>
        <label className="text-sm font-medium text-[#52615b]">
          Pokaż odjazdy od
          <input
            className="ml-2 rounded-lg border border-[#cfd9d3] bg-white px-2 py-1.5 text-[#14211d] outline-none focus:border-[#29725a]"
            onChange={(event) => setAfter(event.target.value)}
            type="time"
            value={after || data.requestedAfter}
          />
        </label>
        {day === "today" && after !== "" && (
          <button
            type="button"
            onClick={() => setAfter("")}
            className="rounded-lg bg-[#edf2ef] px-3 py-1.5 text-xs font-semibold text-[#205a47] hover:bg-[#dff0e8]"
          >
            Wróć do „teraz”
          </button>
        )}
      </div>
      {data.realtimeMessage && (
        <p className="mt-3 rounded-xl bg-[#eef4f0] px-4 py-3 text-sm leading-6 text-[#52615b]">{data.realtimeMessage}</p>
      )}
      {data.alerts && data.alerts.length > 0 && (
        <div className="mt-3 space-y-2 rounded-2xl border border-[#ebc9b9] bg-[#fff5f0] p-4 text-xs text-[#7c321c]">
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
            Brak kolejnych odjazdów w rozkładzie na {day === "today" ? "dziś" : "wybrany dzień"} od godziny{" "}
            {data.requestedAfter}.
          </p>
        ) : (
          data.departures.map((departure, index) => (
            <article
              className="grid grid-cols-[auto_auto_1fr] items-center gap-4 py-5"
              key={`${departure.tripId}-${departure.scheduledTime}-${index}`}
            >
              <div className="text-lg font-semibold tabular-nums">
                <time className={departure.cancelled ? "text-[#9c4630] line-through" : ""}>
                  {departure.actualTime ?? departure.scheduledTime}
                </time>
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
              <div>
                <h2 className="font-semibold">{departure.headsign ?? "Kierunek w trakcie aktualizacji"}</h2>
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
          ))
        )}
      </div>
    </section>
  );
}
