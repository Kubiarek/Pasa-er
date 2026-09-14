"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import { useRouter } from "next/navigation";
import "maplibre-gl/dist/maplibre-gl.css";

type Vehicle = {
  id: number;
  line: string;
  mode: string | null;
  headsign: string | null;
  delayMinutes: number | null;
  position: { latitude: number; longitude: number };
};

type Stop = { id: string; name: string; latitude: number; longitude: number };
type Network = { stops: Stop[]; shape: { line: string; points: [number, number][] } | null };
type PointCollection = GeoJSON.FeatureCollection<GeoJSON.Point>;

function pointCollection(features: GeoJSON.Feature<GeoJSON.Point>[]): PointCollection {
  return { type: "FeatureCollection", features };
}

export function LiveMap() {
  const router = useRouter();
  const routerRef = useRef(router);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [showBuses, setShowBuses] = useState(true);
  const [showTrams, setShowTrams] = useState(true);
  const [showStops, setShowStops] = useState(false);
  const [line, setLine] = useState("");

  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      // Stabilna, czytelna warstwa rozwojowa. Przed publikacją podmienimy URL
      // przez zmienną środowiskową na dostawcę z własnym kluczem i SLA.
      style: {
        version: 8,
        sources: {
          openstreetmap: {
            type: "raster",
            tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
            tileSize: 256,
            attribution: "© OpenStreetMap contributors",
          },
        },
        layers: [{ id: "openstreetmap", type: "raster", source: "openstreetmap" }],
      },
      center: [14.5528, 53.4285],
      zoom: 12.2,
      minZoom: 10,
      maxZoom: 19,
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(containerRef.current);
    map.on("load", () => {
      // Zapobiega renderowi w nieprawidłowym rozmiarze po wejściu na stronę.
      requestAnimationFrame(() => {
        map.resize();
        map.jumpTo({ center: [14.5528, 53.4285], zoom: 12.2 });
      });
      map.addSource("route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "route", type: "line", source: "route", paint: { "line-color": "#2c7960", "line-width": 5, "line-opacity": 0.75 } });
      map.addSource("stops", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "stops", type: "circle", source: "stops", paint: { "circle-radius": 4, "circle-color": "#ffffff", "circle-stroke-color": "#164d3c", "circle-stroke-width": 2 } });
      map.addSource("vehicles", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "vehicles", type: "circle", source: "vehicles",
        paint: { "circle-radius": 7, "circle-color": ["case", [">", ["get", "delay"], 0], "#c85c35", "#29725a"], "circle-stroke-width": 2, "circle-stroke-color": "#ffffff" },
      });
      map.on("click", "stops", (event) => {
        const stopId = event.features?.[0]?.properties?.id;
        if (typeof stopId === "string") routerRef.current.push(`/przystanek/${encodeURIComponent(stopId)}`);
      });
      map.on("mouseenter", "stops", () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", "stops", () => { map.getCanvas().style.cursor = ""; });
      setReady(true);
    });
    map.on("error", () => setMapError(true));
    mapRef.current = map;
    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    let active = true;
    const normalizedLine = line.trim();

    async function refresh() {
      const [vehiclesResponse, networkResponse] = await Promise.all([
        fetch("/api/zditm/vehicles"),
        fetch(`/api/zditm/network${normalizedLine ? `?line=${encodeURIComponent(normalizedLine)}` : ""}`),
      ]);
      if (!active || !vehiclesResponse.ok || !networkResponse.ok || !mapRef.current) return;
      const vehiclesPayload: { vehicles: Vehicle[] } = await vehiclesResponse.json();
      const network: Network = await networkResponse.json();
      const matches = vehiclesPayload.vehicles.filter((vehicle) => {
        const modeMatches = (vehicle.mode === "BUS" && showBuses) || (vehicle.mode === "TRAM" && showTrams);
        return modeMatches && (!normalizedLine || vehicle.line === normalizedLine);
      });
      const vehicleFeatures = matches.map((vehicle) => ({
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: [vehicle.position.longitude, vehicle.position.latitude] },
        properties: { line: vehicle.line, headsign: vehicle.headsign ?? "Brak kierunku", delay: vehicle.delayMinutes ?? 0 },
      }));
      const stopFeatures = showStops ? network.stops.map((stop) => ({
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: [stop.longitude, stop.latitude] },
        properties: { id: stop.id, name: stop.name },
      })) : [];
      const routeFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = network.shape ? [{
        type: "Feature", geometry: { type: "LineString", coordinates: network.shape.points }, properties: { line: network.shape.line },
      }] : [];

      (mapRef.current.getSource("vehicles") as maplibregl.GeoJSONSource).setData(pointCollection(vehicleFeatures));
      (mapRef.current.getSource("stops") as maplibregl.GeoJSONSource).setData(pointCollection(stopFeatures));
      (mapRef.current.getSource("route") as maplibregl.GeoJSONSource).setData({ type: "FeatureCollection", features: routeFeatures });
    }

    void refresh();
    const interval = window.setInterval(() => void refresh(), 10_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [line, ready, showBuses, showStops, showTrams]);

  return (
    <div className="mt-10 overflow-hidden rounded-3xl border border-[#dce3de] bg-white shadow-[0_12px_35px_rgba(20,33,29,0.08)]">
      <div className="flex flex-col gap-4 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="font-semibold">Mapa komunikacji</p>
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
