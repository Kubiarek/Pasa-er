"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { LayerGroup, Map as LeafletMap } from "leaflet";

import { escapeHtml, formatTransitMode } from "@/lib/format";

type Stop = { externalId: string; name: string; latitude: number; longitude: number; sequence: number };
type Vehicle = {
  id: number;
  line: string;
  mode: string | null;
  headsign: string | null;
  delayMinutes: number | null;
  position: { latitude: number; longitude: number };
};

export function LineMap({
  line,
  tripId,
  shapeId,
  stops,
}: {
  line: string;
  tripId: string;
  shapeId: string | null;
  stops: Stop[];
}) {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const layersRef = useRef<{
    L: typeof import("leaflet");
    route: LayerGroup;
    stops: LayerGroup;
    vehicles: LayerGroup;
  } | null>(null);
  const stopsRef = useRef<Stop[]>(stops);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    stopsRef.current = stops;
  }, [stops]);

  // 1. Jednorazowe utworzenie mapy (nigdy nie niszczymy jej co 30 s!)
  useEffect(() => {
    let active = true;
    async function initMap() {
      const L = await import("leaflet");
      if (!active || !containerRef.current || mapRef.current) return;

      const map = L.map(containerRef.current, {
        center: [53.4285, 14.5528],
        zoom: 12,
        zoomControl: false,
        minZoom: 10,
        maxZoom: 19,
      });
      L.control.zoom({ position: "topright" }).addTo(map);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "© OpenStreetMap contributors",
      }).addTo(map);

      mapRef.current = map;
      layersRef.current = {
        L,
        route: L.layerGroup().addTo(map),
        stops: L.layerGroup().addTo(map),
        vehicles: L.layerGroup().addTo(map),
      };
      requestAnimationFrame(() => map.invalidateSize());
      setReady(true);
    }

    void initMap();
    return () => {
      active = false;
      mapRef.current?.remove();
      mapRef.current = null;
      layersRef.current = null;
    };
  }, []);

  // 2. Aktualizacja trasy i przystanków tylko gdy zmieni się linia lub wariant kierunku (`tripId`/`shapeId`)
  useEffect(() => {
    if (!ready || !mapRef.current || !layersRef.current) return;
    let active = true;

    async function drawVariant() {
      const params = new URLSearchParams({ line, trip: tripId, stops: "0" });
      if (shapeId) params.set("shape", shapeId);

      const response = await fetch(`/api/zditm/network?${params.toString()}`).catch(() => null);
      if (!active || !mapRef.current || !layersRef.current) return;

      const network = response?.ok
        ? ((await response.json()) as { shape: { points: [number, number][] } | null })
        : { shape: null };

      const { L, route, stops: stopLayer } = layersRef.current;
      route.clearLayers();
      stopLayer.clearLayers();

      if (network.shape) {
        L.polyline(
          network.shape.points.map(([longitude, latitude]) => [latitude, longitude] as [number, number]),
          { color: "#29725a", weight: 5, opacity: 0.85 },
        ).addTo(route);
      }

      const currentStops = stopsRef.current;
      for (const stop of currentStops) {
        L.circleMarker([stop.latitude, stop.longitude], {
          radius: 5,
          color: "#164d3c",
          weight: 2,
          fillColor: "#ffffff",
          fillOpacity: 1,
        })
          .bindTooltip(escapeHtml(stop.name), { direction: "top" })
          .on("click", () => router.push(`/przystanek/${encodeURIComponent(stop.externalId)}`))
          .addTo(stopLayer);
      }

      const bounds = network.shape
        ? L.latLngBounds(network.shape.points.map(([longitude, latitude]) => [latitude, longitude]))
        : L.latLngBounds(currentStops.map((stop) => [stop.latitude, stop.longitude]));
      if (bounds.isValid()) {
        mapRef.current.fitBounds(bounds, { padding: [24, 24] });
      }
      requestAnimationFrame(() => mapRef.current?.invalidateSize());
    }

    void drawVariant();
    return () => {
      active = false;
    };
  }, [line, ready, router, shapeId, tripId]);

  // 3. Odświeżanie wyłącznie markerów pojazdów tej linii co 10 s (bez resetu zoomu)
  useEffect(() => {
    if (!ready || !layersRef.current) return;
    let active = true;

    async function refreshVehicles() {
      try {
        const response = await fetch("/api/zditm/vehicles", { cache: "no-store" });
        if (!active || !response.ok || !layersRef.current) return;
        const payload = (await response.json()) as { vehicles: Vehicle[] };
        const matching = payload.vehicles.filter((vehicle) => vehicle.line === line);

        const { L, vehicles: vehicleLayer } = layersRef.current;
        vehicleLayer.clearLayers();
        const safeLine = escapeHtml(line);

        for (const vehicle of matching) {
          const delayed = (vehicle.delayMinutes ?? 0) > 0;
          const tram = vehicle.mode === "TRAM";
          const safeMode = escapeHtml(formatTransitMode(vehicle.mode));
          const safeHeadsign = escapeHtml(vehicle.headsign ?? "brak kierunku");

          L.marker([vehicle.position.latitude, vehicle.position.longitude], {
            icon: L.divIcon({
              className: "",
              html: `<span class="vehicle-marker ${tram ? "vehicle-marker--tram" : ""} ${delayed ? "vehicle-marker--delayed" : ""}">${safeLine}</span>`,
              iconSize: [32, 32],
              iconAnchor: [16, 16],
            }),
          })
            .bindTooltip(`<strong>${safeMode} ${safeLine}</strong> · ${safeHeadsign}`, { direction: "top", offset: [0, -10] })
            .on("click", () => router.push(`/pojazd/${vehicle.id}`))
            .addTo(vehicleLayer);
        }
      } catch {
        // Ignoruj przejściowe błędy sieciowe dla warstwy pojazdów
      }
    }

    void refreshVehicles();
    const interval = window.setInterval(() => void refreshVehicles(), 10_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [line, ready, router]);

  return (
    <div className="mt-5 overflow-hidden rounded-2xl border border-[#dce3de]">
      <div className="h-64 w-full" ref={containerRef} aria-label={`Mapa linii ${line}`} />
    </div>
  );
}
