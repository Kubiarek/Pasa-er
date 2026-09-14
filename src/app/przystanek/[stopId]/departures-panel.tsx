"use client";

import { useEffect, useState } from "react";

type Departure = {
  scheduledTime: string;
  actualTime: string | null;
  delayMinutes: number | null;
  cancelled: boolean;
  line: string;
  mode: "BUS" | "TRAM" | string;
  headsign: string | null;
};

type DeparturesResponse = {
  stop: { name: string };
  departures: Departure[];
  generatedAt: string;
  realtimeAvailable: boolean;
  realtimeMessage: string | null;
  scheduleDate: string;
  requestedAfter: string;
};

type DayChoice = "today" | "tomorrow";

function warsawDate(offsetDays: number) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  const date = new Date(Date.UTC(value("year"), value("month") - 1, value("day") + offsetDays));
  return date.toISOString().slice(0, 10);
}

function currentWarsawTime() {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
}

function statusLabel(departure: Departure) {
  if (departure.cancelled) return "odwołany";
  if (departure.delayMinutes === null) return "brak danych o opóźnieniu";
  if (departure.delayMinutes <= 0) return "na czas";
  if (departure.delayMinutes === 1) return "1 min opóźnienia";
  return `${departure.delayMinutes} min opóźnienia`;
}

export function DeparturesPanel({ stopId }: { stopId: string }) {
  const [data, setData] = useState<DeparturesResponse | null>(null);
  const [error, setError] = useState(false);
  const [day, setDay] = useState<DayChoice>("today");
  const [after, setAfter] = useState(currentWarsawTime);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const date = warsawDate(day === "tomorrow" ? 1 : 0);
        const response = await fetch(`/api/zditm/stops/${encodeURIComponent(stopId)}/departures?date=${date}&after=${encodeURIComponent(after)}`, { cache: "no-store" });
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
    const timer = window.setInterval(load, 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [after, day, stopId]);

  if (error) return <p className="mt-8 rounded-2xl border border-[#e8c7bb] bg-[#fff7f4] p-5 text-sm text-[#82371f]">Nie udało się pobrać odjazdów. Spróbuj odświeżyć stronę.</p>;
  if (!data) return <p className="mt-8 text-[#65736c]">Szukamy najbliższych odjazdów…</p>;

  return (
    <section className="mt-8">
      <div className="flex items-end justify-between gap-4 border-b border-[#dce3de] pb-5">
        <div>
          <p className="text-sm font-medium text-[#29725a]">Najbliższe odjazdy</p>
          <h1 className="mt-1 text-4xl font-semibold tracking-tight">{data.stop.name}</h1>
        </div>
        <p className="text-xs text-[#65736c]">{data.realtimeAvailable ? "aktualizacje na żywo ZDiTM" : `rozkład: ${data.scheduleDate}`}</p>
      </div>
      <div className="mt-5 flex flex-wrap items-end gap-3 rounded-2xl border border-[#dce3de] bg-white p-3">
        <div className="flex rounded-xl bg-[#edf2ef] p-1 text-sm font-semibold">
          <button className={`rounded-lg px-3 py-2 transition ${day === "today" ? "bg-white text-[#14211d] shadow-sm" : "text-[#65736c]"}`} onClick={() => { setDay("today"); setAfter(currentWarsawTime()); }} type="button">Dziś</button>
          <button className={`rounded-lg px-3 py-2 transition ${day === "tomorrow" ? "bg-white text-[#14211d] shadow-sm" : "text-[#65736c]"}`} onClick={() => { setDay("tomorrow"); setAfter("07:00"); }} type="button">Jutro</button>
        </div>
        <label className="text-sm font-medium text-[#52615b]">Pokaż odjazdy od
          <input className="ml-2 rounded-lg border border-[#cfd9d3] bg-white px-2 py-1.5 text-[#14211d] outline-none focus:border-[#29725a]" onChange={(event) => setAfter(event.target.value)} type="time" value={after} />
        </label>
      </div>
      {data.realtimeMessage && <p className="mt-3 rounded-xl bg-[#eef4f0] px-4 py-3 text-sm leading-6 text-[#52615b]">{data.realtimeMessage}</p>}
      <div className="divide-y divide-[#e4e9e6]">
        {data.departures.length === 0 ? (
          <p className="py-8 text-sm text-[#65736c]">Brak kolejnych odjazdów w dzisiejszym rozkładzie.</p>
        ) : data.departures.map((departure, index) => (
          <article className="grid grid-cols-[auto_auto_1fr] items-center gap-4 py-5" key={`${departure.line}-${departure.scheduledTime}-${index}`}>
            <div className="text-lg font-semibold tabular-nums">
              <time className={departure.cancelled ? "text-[#9c4630] line-through" : ""}>{departure.actualTime ?? departure.scheduledTime}</time>
              {departure.actualTime && departure.actualTime !== departure.scheduledTime ? <p className="mt-0.5 text-xs font-medium text-[#65736c]">plan {departure.scheduledTime}</p> : null}
            </div>
            <span className="flex h-10 min-w-10 items-center justify-center rounded-xl bg-[#e2f0e9] px-2 text-sm font-bold text-[#1f604a]">{departure.line}</span>
            <div>
              <h2 className="font-semibold">{departure.headsign ?? "Kierunek w trakcie aktualizacji"}</h2>
              <p className={`mt-1 text-sm ${departure.cancelled ? "font-medium text-[#9c4630]" : "text-[#65736c]"}`}>{departure.mode === "TRAM" ? "Tramwaj" : "Autobus"} · {statusLabel(departure)}</p>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
