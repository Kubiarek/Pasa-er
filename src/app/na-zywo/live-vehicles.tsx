"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { VehicleAmenities } from "@/components/vehicle-amenities";
import { formatTransitMode } from "@/lib/format";
import type { LiveVehiclesPayload } from "./live-dashboard";

function delayLabel(minutes: number | null) {
  if (minutes === null) return "brak danych o opóźnieniu";
  if (minutes < 0) return `${Math.abs(minutes)} min przed czasem`;
  if (minutes === 0) return "na czas";
  if (minutes === 1) return "1 min opóźnienia";
  return `${minutes} min opóźnienia`;
}

export function LiveVehicles({
  data,
  error,
}: {
  data: LiveVehiclesPayload | null;
  error: boolean;
}) {
  const [lineFilter, setLineFilter] = useState("");

  const visibleVehicles = useMemo(() => {
    const normalizedFilter = lineFilter.trim().toLowerCase();
    if (!data) return [];
    if (!normalizedFilter) return data.vehicles.slice(0, 30);
    return data.vehicles.filter((vehicle) => vehicle.line.toLowerCase().includes(normalizedFilter)).slice(0, 30);
  }, [data, lineFilter]);

  if (error) {
    return (
      <p className="mt-10 rounded-2xl border border-[#e8c7bb] bg-[#fff7f4] p-5 text-sm text-[#82371f]">
        Nie udało się odświeżyć danych. Spróbuj ponownie za chwilę.
      </p>
    );
  }

  return (
    <section className="mt-10">
      <div className="flex flex-col justify-between gap-5 border-b border-[#dce3de] pb-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-sm font-medium text-[#29725a]">Aktualne dane ZDiTM</p>
          <h2 className="mt-1 text-3xl font-semibold tracking-tight">Co jeździ teraz po Szczecinie</h2>
          <p className="mt-2 text-sm text-[#65736c]">
            {data
              ? `${data.vehicles.length} pojazdów · odświeżono ${new Intl.DateTimeFormat("pl-PL", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                }).format(new Date(data.fetchedAt))}`
              : "Pobieranie bieżących informacji…"}
          </p>
        </div>
        <label className="text-sm font-medium">
          Szukaj linii
          <input
            className="ml-3 w-24 rounded-lg border border-[#cfd9d3] bg-white px-3 py-2 outline-none focus:border-[#29725a]"
            value={lineFilter}
            onChange={(event) => setLineFilter(event.target.value)}
            placeholder="np. 7"
          />
        </label>
      </div>

      <div className="divide-y divide-[#e4e9e6]">
        {data && visibleVehicles.length === 0 ? (
          <p className="py-8 text-sm text-[#65736c]">Brak aktywnych pojazdów pasujących do filtra linii.</p>
        ) : (
          visibleVehicles.map((vehicle) => {
            const delayed = (vehicle.delayMinutes ?? 0) > 0;
            return (
              <article
                className="grid grid-cols-[auto_1fr] gap-x-4 py-5 sm:grid-cols-[auto_1fr_auto] sm:items-center"
                key={vehicle.id}
              >
                <Link
                  href={`/linia/${encodeURIComponent(vehicle.line)}`}
                  title={`Zobacz rozkład linii ${vehicle.line}`}
                  className={`flex h-11 min-w-11 items-center justify-center rounded-xl px-2 text-sm font-bold transition ${
                    vehicle.mode === "TRAM"
                      ? "bg-[#e3ecf9] text-[#234a85] hover:bg-[#d2e2f7]"
                      : "bg-[#e2f0e9] text-[#1f604a] hover:bg-[#cfe7db]"
                  }`}
                >
                  {vehicle.line}
                </Link>
                <Link href={`/pojazd/${vehicle.id}`} className="group min-w-0">
                  <h3 className="font-semibold transition group-hover:text-[#29725a]">
                    {vehicle.headsign ?? "Kierunek w trakcie aktualizacji"}
                  </h3>
                  <p className="mt-1 text-sm text-[#65736c]">
                    {formatTransitMode(vehicle.mode)} · Następny przystanek: {vehicle.nextStop ?? "brak danych"}
                  </p>
                  <VehicleAmenities
                    compact
                    info={{
                      lowFloor: vehicle.lowFloor,
                      occupancyStatus: vehicle.occupancyStatus,
                      ticketMachine: vehicle.ticketMachine,
                      stuck: vehicle.stuck,
                    }}
                  />
                </Link>
                <p
                  className={`col-start-2 mt-2 text-sm font-medium sm:col-start-auto sm:mt-0 ${
                    delayed ? "text-[#a34a31]" : "text-[#52615b]"
                  }`}
                >
                  {delayLabel(vehicle.delayMinutes)}
                </p>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
