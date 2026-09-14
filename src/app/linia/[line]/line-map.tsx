"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import type { LayerGroup, Map as LeafletMap } from "leaflet";

type Stop = { externalId: string; name: string; sequence: number };
type NetworkStop = { id: string; name: string; latitude: number; longitude: number };
type Vehicle = { id: number; line: string; mode: string | null; delayMinutes: number | null; position: { latitude: number; longitude: number } };

export function LineMap({ line, stops }: { line: string; stops: Stop[] }) {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const layersRef = useRef<{ L: typeof import("leaflet"); route: LayerGroup; stops: LayerGroup; vehicles: LayerGroup } | null>(null);

  useEffect(() => {
    let active = true;
    async function renderMap() {
      const L = await import("leaflet");
      if (!active || !containerRef.current || mapRef.current) return;
      const map = L.map(containerRef.current, { zoomControl: false, minZoom: 10, maxZoom: 19 });
      L.control.zoom({ position: "topright" }).addTo(map);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(map);
      mapRef.current = map;
      layersRef.current = { L, route: L.layerGroup().addTo(map), stops: L.layerGroup().addTo(map), vehicles: L.layerGroup().addTo(map) };
      const [networkResponse, vehiclesResponse] = await Promise.all([fetch(`/api/zditm/network?line=${encodeURIComponent(line)}`), fetch("/api/zditm/vehicles")]);
      if (!active || !networkResponse.ok || !vehiclesResponse.ok || !layersRef.current) return;
      const network = await networkResponse.json() as { shape: { points: [number, number][] } | null; stops: NetworkStop[] };
      const vehicles = (await vehiclesResponse.json() as { vehicles: Vehicle[] }).vehicles.filter((vehicle) => vehicle.line === line);
      const selectedStops = network.stops.filter((stop) => stops.some((item) => item.externalId === stop.id));
      const { route, stops: stopLayer, vehicles: vehicleLayer } = layersRef.current;
      if (network.shape) L.polyline(network.shape.points.map(([longitude, latitude]) => [latitude, longitude] as [number, number]), { color: "#29725a", weight: 5, opacity: 0.85 }).addTo(route);
      for (const stop of selectedStops) L.circleMarker([stop.latitude, stop.longitude], { radius: 5, color: "#164d3c", weight: 2, fillColor: "#ffffff", fillOpacity: 1 }).on("click", () => router.push(`/przystanek/${encodeURIComponent(stop.id)}`)).addTo(stopLayer);
      for (const vehicle of vehicles) {
        const delayed = (vehicle.delayMinutes ?? 0) > 0;
        const tram = vehicle.mode === "TRAM";
        L.marker([vehicle.position.latitude, vehicle.position.longitude], { icon: L.divIcon({ className: "", html: `<span class="vehicle-marker ${tram ? "vehicle-marker--tram" : ""} ${delayed ? "vehicle-marker--delayed" : ""}">${line}</span>`, iconSize: [32, 32], iconAnchor: [16, 16] }) }).on("click", () => router.push(`/pojazd/${vehicle.id}`)).addTo(vehicleLayer);
      }
      const bounds = network.shape ? L.latLngBounds(network.shape.points.map(([longitude, latitude]) => [latitude, longitude])) : L.latLngBounds(selectedStops.map((stop) => [stop.latitude, stop.longitude]));
      if (bounds.isValid()) map.fitBounds(bounds, { padding: [24, 24] });
      requestAnimationFrame(() => map.invalidateSize());
    }
    void renderMap();
    return () => { active = false; mapRef.current?.remove(); mapRef.current = null; layersRef.current = null; };
  }, [line, router, stops]);

  return <div className="mt-5 overflow-hidden rounded-2xl border border-[#dce3de]"><div className="h-64 w-full" ref={containerRef} aria-label={`Mapa linii ${line}`} /></div>;
}
