"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap, Marker as LeafletMarker } from "leaflet";

import { escapeHtml, formatOccupancy, formatTicketMachine, formatTransitMode } from "@/lib/format";

type Vehicle = {
  id: number;
  fleetNumber: string | null;
  line: string;
  mode: string | null;
  model: string | null;
  lowFloor: boolean | null;
  ticketMachine: { cards: boolean; coins: boolean } | null;
  occupancyStatus: string | null;
  operator: string | null;
  headsign: string | null;
  nextStop: string | null;
  previousStop: string | null;
  delayMinutes: number | null;
  stuck: boolean;
  position: { latitude: number; longitude: number; velocity: number | null };
  updatedAt: string | null;
};

function delayLabel(delay: number | null) {
  if (delay === null) return "brak danych o opóźnieniu";
  if (delay < 0) return `${Math.abs(delay)} min przed czasem`;
  if (delay === 0) return "na czas";
  if (delay === 1) return "1 min opóźnienia";
  return `${delay} min opóźnienia`;
}

export function VehiclePanel({ vehicleId }: { vehicleId: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<LeafletMarker | null>(null);
  const leafletRef = useRef<typeof import("leaflet") | null>(null);
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    const parsedId = Number(vehicleId);
    if (!Number.isFinite(parsedId)) {
      const timer = window.setTimeout(() => setMissing(true), 0);
      return () => window.clearTimeout(timer);
    }

    let active = true;
    async function load() {
      const response = await fetch("/api/zditm/vehicles", { cache: "no-store" });
      if (!response.ok) throw new Error("Request failed");
      const data: { vehicles: Vehicle[] } = await response.json();
      const found = data.vehicles.find((item) => item.id === parsedId) ?? null;
      if (active) {
        setVehicle(found);
        setMissing(!found);
      }
    }
    void load().catch(() => active && setMissing(true));
    const interval = window.setInterval(() => void load().catch(() => undefined), 10_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [vehicleId]);

  // Czyszczenie mapy przy odmontowaniu LUB gdy pojazd chwilowo zniknie z GPS (zapobiega martwej referencji DOM po powrocie sygnału).
  useEffect(() => {
    if (!vehicle) {
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
    }
  }, [vehicle]);

  useEffect(() => {
    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
      leafletRef.current = null;
    };
  }, []);

  // Aktualizacja pozycji istniejącego markera zamiast niszczenia mapy co 10 s.
  useEffect(() => {
    if (!vehicle || !containerRef.current) return;
    let active = true;

    async function syncMap() {
      const L = leafletRef.current ?? (await import("leaflet"));
      if (!active || !containerRef.current) return;
      leafletRef.current = L;

      const coords: [number, number] = [vehicle!.position.latitude, vehicle!.position.longitude];
      const safeLine = escapeHtml(vehicle!.line);
      const icon = L.divIcon({
        className: "",
        html: `<span class="vehicle-marker ${vehicle!.mode === "TRAM" ? "vehicle-marker--tram" : ""} ${(vehicle!.delayMinutes ?? 0) > 0 ? "vehicle-marker--delayed" : ""}">${safeLine}</span>`,
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      });

      if (!mapRef.current) {
        const map = L.map(containerRef.current, { center: coords, zoom: 15, zoomControl: false });
        L.control.zoom({ position: "topright" }).addTo(map);
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: "© OpenStreetMap contributors",
        }).addTo(map);
        markerRef.current = L.marker(coords, { icon }).addTo(map);
        mapRef.current = map;
        requestAnimationFrame(() => map.invalidateSize());
      } else {
        markerRef.current?.setLatLng(coords).setIcon(icon);
        mapRef.current.panTo(coords, { animate: true });
      }
    }

    void syncMap();
    return () => {
      active = false;
    };
  }, [vehicle]);

  if (missing) {
    return (
      <p className="mt-10 rounded-2xl border border-[#e8c7bb] bg-[#fff7f4] p-5 text-sm text-[#82371f]">
        Ten pojazd nie jest obecnie widoczny w danych ZDiTM. Mógł zakończyć kurs albo stracić sygnał GPS.
      </p>
    );
  }
  if (!vehicle) return <p className="mt-10 text-[#65736c]">Pobieranie danych pojazdu…</p>;

  const modeLabel = formatTransitMode(vehicle.mode);
  const occupancy = formatOccupancy(vehicle.occupancyStatus);
  const ticketMachineLabel = formatTicketMachine(vehicle.ticketMachine);
  const updatedTime = vehicle.updatedAt
    ? new Intl.DateTimeFormat("pl-PL", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(
        new Date(vehicle.updatedAt),
      )
    : null;

  return (
    <section className="mt-8 grid gap-8 lg:grid-cols-[1fr_0.9fr]">
      <div>
        <p className="text-sm font-semibold text-[#29725a]">{modeLabel} · na żywo</p>
        <h1 className="mt-1 text-4xl font-semibold tracking-tight">Linia {vehicle.line}</h1>
        <p className="mt-2 text-lg text-[#52615b]">{vehicle.headsign ?? "Kierunek w trakcie aktualizacji"}</p>
        {vehicle.stuck && (
          <p className="mt-4 rounded-xl border border-[#e8c7bb] bg-[#fff7f4] px-4 py-3 text-sm text-[#82371f]">
            Pojazd stoi w miejscu (możliwy korek lub utrudnienie na trasie).
          </p>
        )}
        <dl className="mt-8 divide-y divide-[#dce3de] border-y border-[#dce3de]">
          <div className="flex justify-between gap-5 py-4">
            <dt className="text-[#65736c]">Numer taborowy</dt>
            <dd className="font-semibold">{vehicle.fleetNumber ?? "brak danych ZDiTM"}</dd>
          </div>
          {vehicle.model && (
            <div className="flex justify-between gap-5 py-4">
              <dt className="text-[#65736c]">Pojazd</dt>
              <dd className="text-right font-semibold">
                {vehicle.model}
                {vehicle.lowFloor === true ? " · niskopodłogowy" : ""}
              </dd>
            </div>
          )}
          <div className="flex justify-between gap-5 py-4">
            <dt className="text-[#65736c]">Następny przystanek</dt>
            <dd className="text-right font-semibold">{vehicle.nextStop ?? "brak danych"}</dd>
          </div>
          <div className="flex justify-between gap-5 py-4">
            <dt className="text-[#65736c]">Status</dt>
            <dd className="font-semibold">{delayLabel(vehicle.delayMinutes)}</dd>
          </div>
          {occupancy && (
            <div className="flex justify-between gap-5 py-4">
              <dt className="text-[#65736c]">Zatłoczenie (na żywo)</dt>
              <dd className="font-semibold">{occupancy.label}</dd>
            </div>
          )}
          {ticketMachineLabel && (
            <div className="flex justify-between gap-5 py-4">
              <dt className="text-[#65736c]">Biletomat</dt>
              <dd className="font-semibold">{ticketMachineLabel}</dd>
            </div>
          )}
          {vehicle.operator && (
            <div className="flex justify-between gap-5 py-4">
              <dt className="text-[#65736c]">Przewoźnik</dt>
              <dd className="text-right font-semibold">{vehicle.operator}</dd>
            </div>
          )}
        </dl>
        <Link
          className="mt-7 inline-flex rounded-xl bg-[#29725a] px-5 py-3 font-semibold text-white hover:bg-[#205a47]"
          href={`/linia/${encodeURIComponent(vehicle.line)}`}
        >
          Zobacz rozkład linii {vehicle.line}
        </Link>
      </div>
      <div>
        <p className="mb-3 text-sm font-semibold text-[#52615b]">Aktualna pozycja pojazdu</p>
        <div className="h-[55vh] min-h-[320px] overflow-hidden rounded-3xl border border-[#dce3de] bg-white lg:h-[420px]" ref={containerRef} />
        <p className="mt-3 text-xs text-[#65736c]">
          Pozycja pochodzi z GPS ZDiTM{updatedTime ? ` (ostatni sygnał ${updatedTime})` : ""} i jest odświeżana co około
          10 sekund.
        </p>
      </div>
    </section>
  );
}
