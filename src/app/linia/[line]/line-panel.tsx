"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type LineResponse = {
  line: string;
  mode: "BUS" | "TRAM" | string;
  departures: { time: string; headsign: string | null; stop: { externalId: string; name: string } }[];
  stops: { externalId: string; name: string }[];
};

export function LinePanel({ line }: { line: string }) {
  const [data, setData] = useState<LineResponse | null>(null);

  useEffect(() => {
    fetch(`/api/zditm/lines/${encodeURIComponent(line)}/departures`)
      .then((response) => response.ok ? response.json() : Promise.reject())
      .then(setData)
      .catch(() => setData(null));
  }, [line]);

  if (!data) return <p className="mt-8 text-[#65736c]">Ładowanie rozkładu linii…</p>;
  const modeLabel = data.mode === "TRAM" ? "Tramwaj" : "Autobus";

  return (
    <section className="mt-8 grid gap-10 lg:grid-cols-[1.1fr_0.9fr]">
      <div>
        <div className="border-b border-[#dce3de] pb-5">
          <p className="text-sm font-semibold text-[#29725a]">{modeLabel} · Szczecin</p>
          <h1 className="mt-1 text-4xl font-semibold tracking-tight">Linia {data.line}</h1>
          <p className="mt-2 text-sm text-[#65736c]">Najbliższe planowe odjazdy z różnych przystanków na dzisiaj.</p>
        </div>
        <div className="divide-y divide-[#e4e9e6]">
          {data.departures.map((departure, index) => (
            <article className="grid grid-cols-[auto_1fr] gap-4 py-4" key={`${departure.time}-${departure.stop.externalId}-${index}`}>
              <time className="font-semibold tabular-nums">{departure.time}</time>
              <div>
                <p className="font-semibold">{departure.headsign ?? "Kierunek w trakcie aktualizacji"}</p>
                <Link className="mt-1 inline-block text-sm text-[#29725a] hover:underline" href={`/przystanek/${departure.stop.externalId}`}>z: {departure.stop.name}</Link>
              </div>
            </article>
          ))}
        </div>
      </div>
      <aside className="rounded-3xl border border-[#dce3de] bg-white p-6">
        <h2 className="text-lg font-semibold">Przystanki linii</h2>
        <p className="mt-2 text-sm leading-6 text-[#65736c]">Wybierz przystanek, aby sprawdzić jego odjazdy.</p>
        <div className="mt-5 max-h-[560px] divide-y divide-[#e4e9e6] overflow-y-auto">
          {data.stops.map((stop) => <Link className="block py-3 text-sm font-medium hover:text-[#29725a]" href={`/przystanek/${stop.externalId}`} key={stop.externalId}>{stop.name}</Link>)}
        </div>
      </aside>
    </section>
  );
}
