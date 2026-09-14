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
};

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

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch(`/api/zditm/stops/${encodeURIComponent(stopId)}/departures`);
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
  }, [stopId]);

  if (error) return <p className="mt-8 rounded-2xl border border-[#e8c7bb] bg-[#fff7f4] p-5 text-sm text-[#82371f]">Nie udało się pobrać odjazdów. Spróbuj odświeżyć stronę.</p>;
  if (!data) return <p className="mt-8 text-[#65736c]">Szukamy najbliższych odjazdów…</p>;

  return (
    <section className="mt-8">
      <div className="flex items-end justify-between gap-4 border-b border-[#dce3de] pb-5">
        <div>
          <p className="text-sm font-medium text-[#29725a]">Najbliższe odjazdy</p>
          <h1 className="mt-1 text-4xl font-semibold tracking-tight">{data.stop.name}</h1>
        </div>
        <p className="text-xs text-[#65736c]">{data.realtimeAvailable ? "aktualizacje na żywo ZDiTM" : "rozkład na dziś"}</p>
      </div>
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
