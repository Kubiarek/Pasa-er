"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap } from "leaflet";

type Vehicle = {
  id: number;
  fleetNumber: string | null;
  line: string;
  mode: "BUS" | "TRAM" | string | null;
  headsign: string | null;
  nextStop: string | null;
  delayMinutes: number | null;
  position: { latitude: number; longitude: number };
  updatedAt: string | null;
};

function delayLabel(delay: number | null) {
  if (delay === null || delay <= 0) return "bez zgłoszonego opóźnienia";
  if (delay === 1) return "1 min opóźnienia";
  return `${delay} min opóźnienia`;
}

export function VehiclePanel({ vehicleId }: { vehicleId: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      const response = await fetch("/api/zditm/vehicles");
      if (!response.ok) throw new Error("Request failed");
      const data: { vehicles: Vehicle[] } = await response.json();
      const found = data.vehicles.find((item) => item.id === Number(vehicleId)) ?? null;
      if (active) {
        setVehicle(found);
        setMissing(!found);
      }
    }
    void load().catch(() => active && setMissing(true));
    const interval = window.setInterval(() => void load().catch(() => undefined), 10_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [vehicleId]);

  useEffect(() => {
    if (!vehicle || !containerRef.current) return;
    let active = true;
    void import("leaflet").then((L) => {
      if (!active || !containerRef.current) return;
      mapRef.current?.remove();
      const map = L.map(containerRef.current, { center: [vehicle.position.latitude, vehicle.position.longitude], zoom: 15, zoomControl: false });
      L.control.zoom({ position: "topright" }).addTo(map);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(map);
      L.marker([vehicle.position.latitude, vehicle.position.longitude], {
        icon: L.divIcon({
          className: "",
          html: `<span class="vehicle-marker ${vehicle.mode === "TRAM" ? "vehicle-marker--tram" : ""} ${(vehicle.delayMinutes ?? 0) > 0 ? "vehicle-marker--delayed" : ""}">${vehicle.line}</span>`,
          iconSize: [32, 32],
          iconAnchor: [16, 16],
        }),
      }).addTo(map);
      requestAnimationFrame(() => map.invalidateSize());
      mapRef.current = map;
    });
    return () => { active = false; mapRef.current?.remove(); mapRef.current = null; };
  }, [vehicle]);

  if (missing) return <p className="mt-10 rounded-2xl border border-[#e8c7bb] bg-[#fff7f4] p-5 text-sm text-[#82371f]">Ten pojazd nie jest obecnie widoczny w danych ZDiTM. Mógł zakończyć kurs albo stracić sygnał GPS.</p>;
  if (!vehicle) return <p className="mt-10 text-[#65736c]">Pobieranie danych pojazdu…</p>;

  const modeLabel = vehicle.mode === "TRAM" ? "Tramwaj" : "Autobus";
  return (
    <section className="mt-8 grid gap-8 lg:grid-cols-[1fr_0.9fr]">
      <div>
        <p className="text-sm font-semibold text-[#29725a]">{modeLabel} · na żywo</p>
        <h1 className="mt-1 text-4xl font-semibold tracking-tight">Linia {vehicle.line}</h1>
        <p className="mt-2 text-lg text-[#52615b]">{vehicle.headsign ?? "Kierunek w trakcie aktualizacji"}</p>
        <dl className="mt-8 divide-y divide-[#dce3de] border-y border-[#dce3de]">
          <div className="flex justify-between gap-5 py-4"><dt className="text-[#65736c]">Numer pojazdu</dt><dd className="font-semibold">{vehicle.fleetNumber ?? "brak danych ZDiTM"}</dd></div>
          <div className="flex justify-between gap-5 py-4"><dt className="text-[#65736c]">Następny przystanek</dt><dd className="text-right font-semibold">{vehicle.nextStop ?? "brak danych"}</dd></div>
          <div className="flex justify-between gap-5 py-4"><dt className="text-[#65736c]">Status</dt><dd className="font-semibold">{delayLabel(vehicle.delayMinutes)}</dd></div>
        </dl>
        <Link className="mt-7 inline-flex rounded-xl bg-[#29725a] px-5 py-3 font-semibold text-white hover:bg-[#205a47]" href={`/linia/${encodeURIComponent(vehicle.line)}`}>Zobacz rozkład linii {vehicle.line}</Link>
      </div>
      <div>
        <p className="mb-3 text-sm font-semibold text-[#52615b]">Aktualna pozycja pojazdu</p>
        <div className="h-[420px] overflow-hidden rounded-3xl border border-[#dce3de] bg-white" ref={containerRef} />
        <p className="mt-3 text-xs text-[#65736c]">Pozycja pochodzi z GPS ZDiTM i jest odświeżana co około 10 sekund.</p>
      </div>
    </section>
  );
}
