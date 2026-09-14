"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { LineMap } from "./line-map";

type Departure = { scheduledTime: string; actualTime: string | null; delayMinutes: number | null; cancelled: boolean; tripId: string };
type Stop = { externalId: string; name: string; sequence: number };
type Variant = { tripId: string; headsign: string | null; directionId: number | null };
type LineResponse = {
  line: string; mode: "BUS" | "TRAM" | string; realtimeAvailable: boolean; generatedAt: string;
  variants: Variant[]; selectedVariant: Variant; stops: Stop[]; selectedStop: { externalId: string; name: string } | null; departures: Departure[];
};

function departureStatus(departure: Departure) {
  if (departure.cancelled) return "kurs odwołany";
  if (departure.delayMinutes === null) return "brak danych na żywo";
  if (departure.delayMinutes <= 0) return "na czas";
  return `+${departure.delayMinutes} min`;
}

export function LinePanel({ line }: { line: string }) {
  const [data, setData] = useState<LineResponse | null>(null);
  const [variantTripId, setVariantTripId] = useState("");
  const [stopId, setStopId] = useState("");
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      const query = new URLSearchParams();
      if (variantTripId) query.set("trip", variantTripId);
      if (stopId) query.set("stop", stopId);
      try {
        const response = await fetch(`/api/zditm/lines/${encodeURIComponent(line)}/departures?${query.toString()}`, { cache: "no-store" });
        if (!response.ok) throw new Error("Request failed");
        const payload = await response.json() as LineResponse;
        if (active) { setData(payload); setError(false); }
      } catch { if (active) setError(true); }
    }
    void load();
    const timer = window.setInterval(load, 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [line, variantTripId, stopId]);

  if (error) return <p className="mt-8 rounded-2xl border border-[#e8c7bb] bg-[#fff7f4] p-5 text-sm text-[#82371f]">Nie udało się pobrać rozkładu tej linii. Spróbuj odświeżyć stronę.</p>;
  if (!data) return <p className="mt-8 text-[#65736c]">Ładowanie trasy linii…</p>;
  const modeLabel = data.mode === "TRAM" ? "Tramwaj" : "Autobus";

  return (
    <section className="mt-8 grid gap-8 lg:grid-cols-[0.95fr_1.05fr]">
      <div>
        <div className="border-b border-[#dce3de] pb-5">
          <p className="text-sm font-semibold text-[#29725a]">{modeLabel} · Szczecin</p>
          <h1 className="mt-1 text-4xl font-semibold tracking-tight">Linia {data.line}</h1>
          <p className="mt-2 text-sm leading-6 text-[#65736c]">Najpierw wybierz kierunek i przystanek. Dopiero wtedy pokażemy odjazdy tej konkretnej linii.</p>
        </div>
        <label className="mt-5 block text-sm font-semibold">Kierunek
          <select className="mt-2 w-full rounded-xl border border-[#cfd9d3] bg-white px-3 py-2.5 outline-none focus:border-[#29725a]" value={data.selectedVariant.tripId} onChange={(event) => { setVariantTripId(event.target.value); setStopId(""); }}>
            {data.variants.map((variant) => <option key={variant.tripId} value={variant.tripId}>{variant.headsign ?? "Kierunek w trakcie aktualizacji"}</option>)}
          </select>
        </label>
        <LineMap line={data.line} stops={data.stops} />
        <div className="mt-6 rounded-3xl border border-[#dce3de] bg-white p-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">Trasa do {data.selectedVariant.headsign ?? "wybranego kierunku"}</h2>
            <span className="text-xs font-medium text-[#65736c]">{data.stops.length} przystanków</span>
          </div>
          <p className="mt-2 text-sm text-[#65736c]">Kliknij swój przystanek, aby zobaczyć realne odjazdy.</p>
          <div className="mt-4 max-h-[510px] divide-y divide-[#e4e9e6] overflow-y-auto">
            {data.stops.map((stop) => {
              const selected = data.selectedStop?.externalId === stop.externalId;
              return <button type="button" onClick={() => setStopId(stop.externalId)} className={`flex w-full items-center gap-3 px-2 py-3 text-left text-sm transition ${selected ? "rounded-xl bg-[#e9f4ee] text-[#205a47]" : "hover:bg-[#f4f7f5]"}`} key={`${stop.sequence}-${stop.externalId}`}>
                <span className="w-7 text-xs font-bold text-[#29725a]">{String(stop.sequence).padStart(2, "0")}</span><span className="font-medium">{stop.name}</span>
              </button>;
            })}
          </div>
        </div>
      </div>
      <aside className="rounded-3xl bg-[#14211d] p-6 text-white sm:p-8">
        {!data.selectedStop ? <>
          <p className="text-sm font-medium text-[#9acbb5]">Krok 2 z 2</p>
          <h2 className="mt-3 text-2xl font-semibold tracking-tight">Wybierz przystanek z trasy.</h2>
          <p className="mt-3 max-w-md text-sm leading-6 text-[#b7c8c0]">Nie pokazujemy tu losowych odjazdów z różnych miejsc. Po wyborze zobaczysz wyłącznie linię {data.line} w tym kierunku.</p>
        </> : <>
          <p className="text-sm font-medium text-[#9acbb5]">Odjazdy linii {data.line} · {data.selectedVariant.headsign ?? "wybrany kierunek"}</p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight">{data.selectedStop.name}</h2>
          <p className="mt-2 text-xs text-[#b7c8c0]">{data.realtimeAvailable ? "Odświeżamy dane ZDiTM co 30 sekund." : "Teraz nie udało się pobrać aktualizacji na żywo ZDiTM."}</p>
          <div className="mt-6 divide-y divide-white/15">
            {data.departures.length === 0 ? <p className="py-5 text-sm text-[#b7c8c0]">Brak kolejnych kursów tej linii w tym kierunku na dziś.</p> : data.departures.map((departure) => <article className="flex items-center justify-between gap-4 py-4" key={departure.tripId}>
              <div><time className={departure.cancelled ? "text-lg font-semibold text-[#f0aa92] line-through" : "text-lg font-semibold tabular-nums"}>{departure.actualTime ?? departure.scheduledTime}</time>{departure.actualTime && departure.actualTime !== departure.scheduledTime && <p className="mt-1 text-xs text-[#b7c8c0]">plan {departure.scheduledTime}</p>}</div>
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${departure.cancelled || (departure.delayMinutes !== null && departure.delayMinutes > 0) ? "bg-[#8e3c2a] text-[#ffe4dc]" : "bg-white/10 text-[#d8ebe1]"}`}>{departureStatus(departure)}</span>
            </article>)}
          </div>
          <Link className="mt-6 inline-flex rounded-xl bg-white px-4 py-3 text-sm font-semibold text-[#14211d] transition hover:bg-[#dff0e8]" href={`/przystanek/${data.selectedStop.externalId}`}>Wszystkie linie z tego przystanku →</Link>
        </>}
      </aside>
    </section>
  );
}
