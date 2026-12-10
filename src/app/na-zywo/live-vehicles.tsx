"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { VehicleAmenities } from "@/components/vehicle-amenities";
import { formatTransitMode } from "@/lib/format";
import { lineSolidBadgeClass } from "@/lib/line-style";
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
      <p className="mt-6 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] p-4 text-sm text-[var(--danger-text)]">
        Nie udało się odświeżyć danych. Spróbuj ponownie za chwilę.
      </p>
    );
  }

  return (
    <section className="mt-7">
      <div className="flex flex-col justify-between gap-4 border-b border-[var(--border-subtle)] pb-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-semibold text-[var(--accent-text)]">Aktualne dane ZDiTM</p>
          <h2 className="mt-0.5 text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
            Aktywne pojazdy w Szczecinie
          </h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
            {data
              ? `${data.vehicles.length} pojazdów · odświeżono ${new Intl.DateTimeFormat("pl-PL", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                }).format(new Date(data.fetchedAt))}`
              : "Pobieranie bieżących informacji..."}
          </p>
        </div>
        <label className="text-xs font-semibold text-[var(--text-secondary)]">
          Filtr linii
          <input
            className="ml-2.5 w-24 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent-border)]"
            value={lineFilter}
            onChange={(event) => setLineFilter(event.target.value)}
            placeholder="np. 7"
          />
        </label>
      </div>

      <div className="mt-3 divide-y divide-[var(--border-subtle)] overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
        {data && visibleVehicles.length === 0 ? (
          <p className="px-4 py-6 text-sm text-[var(--text-secondary)]">
            Brak aktywnych pojazdów pasujących do filtra linii.
          </p>
        ) : (
          visibleVehicles.map((vehicle) => {
            const delay = vehicle.delayMinutes;
            const delayColor =
              delay !== null && delay >= 4
                ? "text-[var(--danger-text)]"
                : delay !== null && delay > 0
                  ? "text-[var(--warn-text)]"
                  : delay !== null && delay <= 0
                    ? "text-[var(--accent-text)]"
                    : "text-[var(--text-secondary)]";

            return (
              <article
                className="grid grid-cols-[auto_1fr] gap-x-3.5 px-4 py-3.5 sm:grid-cols-[auto_1fr_auto] sm:items-center"
                key={vehicle.id}
              >
                <Link
                  href={`/linia/${encodeURIComponent(vehicle.line)}`}
                  title={`Zobacz rozkład linii ${vehicle.line}`}
                  className={`flex h-10 min-w-10 items-center justify-center rounded-xl px-2 text-sm font-bold tabular-nums transition ${lineSolidBadgeClass(
                    vehicle.line,
                    vehicle.mode,
                  )}`}
                >
                  {vehicle.line}
                </Link>
                <Link href={`/pojazd/${vehicle.id}`} className="group min-w-0">
                  <h3 className="truncate text-sm font-semibold text-[var(--text-primary)] transition group-hover:text-[var(--accent-text)]">
                    {vehicle.headsign ?? "Kierunek w trakcie aktualizacji"}
                  </h3>
                  <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                    {formatTransitMode(vehicle.mode)} · Następny: {vehicle.nextStop ?? "brak danych"}
                  </p>
                  <VehicleAmenities
                    compact
                    info={{
                      lowFloor: vehicle.lowFloor,
                      occupancyStatus: vehicle.occupancyStatus,
                      ticketMachine: vehicle.ticketMachine,
                      stuck: vehicle.stuck,
                      fleetNumber: vehicle.fleetNumber,
                    }}
                  />
                </Link>
                <p
                  className={`col-start-2 mt-1.5 text-xs font-semibold tabular-nums sm:col-start-auto sm:mt-0 ${delayColor}`}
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
