"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { LayerGroup, Map as LeafletMap } from "leaflet";

type Vehicle = {
  id: number;
  fleetNumber: string | null;
  line: string;
  mode: string | null;
  headsign: string | null;
  delayMinutes: number | null;
  position: { latitude: number; longitude: number };
};

type Stop = { id: string; name: string; latitude: number; longitude: number };
type Network = { stops: Stop[]; shape: { line: string; points: [number, number][] } | null };

export function LiveMap() {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const leafletRef = useRef<typeof import("leaflet") | null>(null);
  const vehicleLayerRef = useRef<LayerGroup | null>(null);
  const stopLayerRef = useRef<LayerGroup | null>(null);
  const routeLayerRef = useRef<LayerGroup | null>(null);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [layerStatus, setLayerStatus] = useState("Ładowanie mapy…");
  const [showBuses, setShowBuses] = useState(true);
  const [showTrams, setShowTrams] = useState(true);
  const [showStops, setShowStops] = useState(false);
  const [line, setLine] = useState("");

  useEffect(() => {
    let active = true;

    async function createMap() {
      const L = await import("leaflet");
      if (!active || !containerRef.current || mapRef.current) return;

      const map = L.map(containerRef.current, {
        center: [53.4285, 14.5528],
        zoom: 12,
        minZoom: 10,
        maxZoom: 19,
        zoomControl: false,
      });
      L.control.zoom({ position: "topright" }).addTo(map);
      const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "© OpenStreetMap contributors",
      }).addTo(map);
      tiles.on("tileerror", () => setMapError(true));

      leafletRef.current = L;
      mapRef.current = map;
      vehicleLayerRef.current = L.layerGroup().addTo(map);
      stopLayerRef.current = L.layerGroup().addTo(map);
      routeLayerRef.current = L.layerGroup().addTo(map);
      requestAnimationFrame(() => map.invalidateSize());
      setReady(true);
    }

    void createMap();
    return () => {
      active = false;
      mapRef.current?.remove();
      mapRef.current = null;
      leafletRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready || !mapRef.current || !leafletRef.current || !vehicleLayerRef.current || !stopLayerRef.current || !routeLayerRef.current) return;
    let active = true;
    const normalizedLine = line.trim();

    async function refresh() {
      try {
        const [vehiclesResponse, networkResponse] = await Promise.all([
          fetch("/api/zditm/vehicles"),
          fetch(`/api/zditm/network${normalizedLine ? `?line=${encodeURIComponent(normalizedLine)}` : ""}`),
        ]);
        if (!active || !vehiclesResponse.ok || !networkResponse.ok) throw new Error("Nie udało się pobrać danych.");

        const payload: { vehicles: Vehicle[] } = await vehiclesResponse.json();
        const network: Network = await networkResponse.json();
        const vehicles = payload.vehicles.filter((vehicle) => {
          const modeMatches = (vehicle.mode === "BUS" && showBuses) || (vehicle.mode === "TRAM" && showTrams);
          return modeMatches && (!normalizedLine || vehicle.line === normalizedLine);
        });

        const L = leafletRef.current!;
        vehicleLayerRef.current!.clearLayers();
        stopLayerRef.current!.clearLayers();
        routeLayerRef.current!.clearLayers();

        if (network.shape) {
          L.polyline(network.shape.points.map(([longitude, latitude]) => [latitude, longitude] as [number, number]), {
            color: "#29725a",
            weight: 5,
            opacity: 0.8,
          }).addTo(routeLayerRef.current!);
        }

        for (const vehicle of vehicles) {
          const delayed = (vehicle.delayMinutes ?? 0) > 0;
          const tram = vehicle.mode === "TRAM";
          L.marker([vehicle.position.latitude, vehicle.position.longitude], {
            icon: L.divIcon({
              className: "",
              html: `<span class="vehicle-marker ${tram ? "vehicle-marker--tram" : ""} ${delayed ? "vehicle-marker--delayed" : ""}">${vehicle.line}</span>`,
              iconSize: [32, 32],
              iconAnchor: [16, 16],
            }),
          })
            .bindTooltip(`<strong>${tram ? "Tramwaj" : "Autobus"} ${vehicle.line}</strong> · ${vehicle.headsign ?? "brak kierunku"}${delayed ? ` · ${vehicle.delayMinutes} min opóźnienia` : ""}`, { direction: "top", offset: [0, -10] })
            .on("click", () => router.push(`/pojazd/${vehicle.id}`))
            .addTo(vehicleLayerRef.current!);
        }

        if (showStops) {
          for (const stop of network.stops) {
            L.circleMarker([stop.latitude, stop.longitude], {
              radius: 5,
              color: "#164d3c",
              weight: 2,
              fillColor: "#ffffff",
              fillOpacity: 1,
            })
              .bindTooltip(stop.name, { direction: "top" })
              .on("click", () => router.push(`/przystanek/${encodeURIComponent(stop.id)}`))
              .addTo(stopLayerRef.current!);
          }
        }

        if (active) setLayerStatus(`${vehicles.length} pojazdów${showStops ? ` · ${network.stops.length} przystanków` : ""}`);
      } catch {
        if (active) setLayerStatus("Nie udało się pobrać danych mapy.");
      }
    }

    void refresh();
    const interval = window.setInterval(() => void refresh(), 10_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [line, ready, router, showBuses, showStops, showTrams]);

  return (
    <div className="mt-10 overflow-hidden rounded-3xl border border-[#dce3de] bg-white shadow-[0_12px_35px_rgba(20,33,29,0.08)]">
      <div className="flex flex-col gap-4 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="font-semibold">Mapa komunikacji</p><p className="mt-1 text-xs text-[#65736c]">{layerStatus}</p></div>
          <p className="text-xs text-[#65736c]"><span className="mr-1 inline-block size-2 rounded-full bg-[#29725a]" />na czas <span className="ml-3 mr-1 inline-block size-2 rounded-full bg-[#c85c35]" />opóźnione</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-sm">
          <label className="flex items-center gap-2"><input checked={showBuses} onChange={(event) => setShowBuses(event.target.checked)} type="checkbox" />Autobusy</label>
          <label className="flex items-center gap-2"><input checked={showTrams} onChange={(event) => setShowTrams(event.target.checked)} type="checkbox" />Tramwaje</label>
          <label className="flex items-center gap-2"><input checked={showStops} onChange={(event) => setShowStops(event.target.checked)} type="checkbox" />Przystanki</label>
          <label className="flex items-center gap-2">Linia <input className="w-16 rounded-lg border border-[#cfd9d3] px-2 py-1.5 outline-none focus:border-[#29725a]" onChange={(event) => setLine(event.target.value)} placeholder="np. 7" value={line} /></label>
        </div>
      </div>
      {mapError ? <p className="border-t border-[#e8c7bb] bg-[#fff7f4] px-5 py-3 text-sm text-[#82371f]">Nie udało się pobrać części tła mapy. Sprawdź połączenie z internetem i odśwież stronę.</p> : null}
      <div aria-label="Mapa bieżących pojazdów komunikacji miejskiej w Szczecinie" className="h-[500px] w-full" ref={containerRef} />
    </div>
  );
}
