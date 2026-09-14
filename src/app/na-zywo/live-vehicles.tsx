"use client";

import { useEffect, useMemo, useState } from "react";

type Vehicle = {
  id: number;
  line: string;
  mode: string | null;
  headsign: string | null;
  nextStop: string | null;
  delayMinutes: number | null;
  updatedAt: string | null;
};

type VehiclesResponse = {
  source: string;
  fetchedAt: string;
  vehicles: Vehicle[];
};

function delayLabel(minutes: number | null) {
  if (minutes === null || minutes <= 0) return "zgodnie z planem";
  if (minutes === 1) return "1 min opóźnienia";
  return `${minutes} min opóźnienia`;
}

export function LiveVehicles() {
  const [data, setData] = useState<VehiclesResponse | null>(null);
  const [lineFilter, setLineFilter] = useState("");
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;

    async function loadVehicles() {
      try {
        const response = await fetch("/api/zditm/vehicles");
        if (!response.ok) throw new Error("Request failed");
        const nextData: VehiclesResponse = await response.json();
        if (active) {
          setData(nextData);
          setError(false);
        }
      } catch {
        if (active) setError(true);
      }
    }

    void loadVehicles();
    const intervalId = window.setInterval(loadVehicles, 10_000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, []);

  const visibleVehicles = useMemo(() => {
    const normalizedFilter = lineFilter.trim().toLowerCase();
    if (!data || !normalizedFilter) return data?.vehicles.slice(0, 30) ?? [];
    return data.vehicles.filter((vehicle) => vehicle.line.toLowerCase().includes(normalizedFilter)).slice(0, 30);
  }, [data, lineFilter]);

  if (error) {
    return <p className="rounded-2xl border border-[#e8c7bb] bg-[#fff7f4] p-5 text-sm text-[#82371f]">Nie udało się odświeżyć danych. Spróbuj ponownie za chwilę.</p>;
  }

  return (
    <section className="mt-10">
      <div className="flex flex-col justify-between gap-5 border-b border-[#dce3de] pb-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-sm font-medium text-[#29725a]">Aktualne dane ZDiTM</p>
          <h2 className="mt-1 text-3xl font-semibold tracking-tight">Co jeździ teraz po Szczecinie</h2>
          <p className="mt-2 text-sm text-[#65736c]">{data ? `${data.vehicles.length} pojazdów · odświeżono ${new Intl.DateTimeFormat("pl-PL", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(data.fetchedAt))}` : "Pobieranie bieżących informacji…"}</p>
        </div>
        <label className="text-sm font-medium">Szukaj linii
          <input className="ml-3 w-24 rounded-lg border border-[#cfd9d3] bg-white px-3 py-2 outline-none focus:border-[#29725a]" value={lineFilter} onChange={(event) => setLineFilter(event.target.value)} placeholder="np. 7" />
        </label>
      </div>

      <div className="divide-y divide-[#e4e9e6]">
        {visibleVehicles.map((vehicle) => (
          <article className="grid grid-cols-[auto_1fr] gap-x-4 py-5 sm:grid-cols-[auto_1fr_auto] sm:items-center" key={vehicle.id}>
            <span className="flex h-11 min-w-11 items-center justify-center rounded-xl bg-[#e2f0e9] px-2 text-sm font-bold text-[#1f604a]">{vehicle.line}</span>
            <div>
              <h3 className="font-semibold">{vehicle.headsign ?? "Kierunek w trakcie aktualizacji"}</h3>
              <p className="mt-1 text-sm text-[#65736c]">Następny przystanek: {vehicle.nextStop ?? "brak danych"}</p>
            </div>
            <p className="col-start-2 mt-2 text-sm font-medium text-[#52615b] sm:col-start-auto sm:mt-0">{delayLabel(vehicle.delayMinutes)}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
