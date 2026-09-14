"use client";

import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

type ApiVehicle = {
  id: number;
  line: string;
  mode: string | null;
  headsign: string | null;
  delayMinutes: number | null;
  position: { latitude: number; longitude: number };
};

type VehiclesResponse = { vehicles: ApiVehicle[] };

export function LiveMap() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      // Styl deweloperski. Produkcja otrzyma dostawcę z własnym kluczem i SLA.
      style: "https://tiles.openfreemap.org/styles/liberty",
      center: [14.5528, 53.4285],
      zoom: 12.2,
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    mapRef.current = map;

    async function updateVehicles() {
      const response = await fetch("/api/zditm/vehicles");
      if (!response.ok) return;
      const data: VehiclesResponse = await response.json();
      const geojson: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: data.vehicles.map((vehicle) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [vehicle.position.longitude, vehicle.position.latitude] },
          properties: {
            line: vehicle.line,
            headsign: vehicle.headsign ?? "Brak kierunku",
            delay: vehicle.delayMinutes ?? 0,
          },
        })),
      };

      const source = map.getSource("vehicles") as maplibregl.GeoJSONSource | undefined;
      if (source) source.setData(geojson);
    }

    map.on("load", () => {
      map.addSource("vehicles", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "vehicles",
        type: "circle",
        source: "vehicles",
        paint: {
          "circle-radius": 7,
          "circle-color": ["case", [">", ["get", "delay"], 0], "#c85c35", "#29725a"],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
        },
      });
      void updateVehicles();
    });

    const intervalId = window.setInterval(() => void updateVehicles(), 10_000);
    return () => {
      window.clearInterval(intervalId);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  return (
    <div className="mt-10 overflow-hidden rounded-3xl border border-[#dce3de] bg-white shadow-[0_12px_35px_rgba(20,33,29,0.08)]">
      <div className="flex items-center justify-between px-5 py-4">
        <p className="font-semibold">Pojazdy na mapie</p>
        <p className="text-xs text-[#65736c]"><span className="mr-1 inline-block size-2 rounded-full bg-[#29725a]" />na czas <span className="ml-3 mr-1 inline-block size-2 rounded-full bg-[#c85c35]" />opóźnione</p>
      </div>
      <div aria-label="Mapa bieżących pojazdów komunikacji miejskiej w Szczecinie" className="h-[440px] w-full" ref={containerRef} />
    </div>
  );
}
