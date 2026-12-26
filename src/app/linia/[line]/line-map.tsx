"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { LayerGroup, Map as LeafletMap } from "leaflet";

import { escapeHtml, formatTransitMode } from "@/lib/format";
import { classifyZditmLine, lineColorHex } from "@/lib/line-style";
import { addDirectionArrows, type LatLngTuple } from "@/lib/map-arrows";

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
  mode,
  onDemand = false,
  tripId,
  shapeId,
  stops,
}: {
  line: string;
  mode: string;
  onDemand?: boolean;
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
  const [liveCount, setLiveCount] = useState(0);

  useEffect(() => {
    stopsRef.current = stops;
  }, [stops]);

  useEffect(() => {
    let active = true;
    let rafId: number | null = null;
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
      rafId = requestAnimationFrame(() => {
        if (active && mapRef.current === map) map.invalidateSize();
      });
      setReady(true);
    }

    void initMap();
    return () => {
      active = false;
      if (rafId !== null) cancelAnimationFrame(rafId);
      mapRef.current?.remove();
      mapRef.current = null;
      layersRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready || !mapRef.current || !layersRef.current) return;
    let active = true;

    const color = lineColorHex(line, mode, onDemand);
    const drawLayers = (shapeLatLng: LatLngTuple[] | null) => {
      if (!mapRef.current || !layersRef.current) return;
      const { L, route, stops: stopLayer } = layersRef.current;
      route.clearLayers();
      stopLayer.clearLayers();

      const currentStops = stopsRef.current;
      const pts: LatLngTuple[] =
        shapeLatLng && shapeLatLng.length >= 2
          ? shapeLatLng
          : currentStops.map((s) => [s.latitude, s.longitude]);

      if (pts.length >= 2) {
        L.polyline(pts, {
          color: "#ffffff",
          weight: 8,
          opacity: 0.85,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(route);

        L.polyline(pts, {
          color,
          weight: 5,
          opacity: 0.94,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(route);

        addDirectionArrows(L, route, pts, color, { stepMeters: 520, maxArrows: 16 });
      }

      currentStops.forEach((stop, idx) => {
        const isFirst = idx === 0;
        const isLast = idx === currentStops.length - 1;
        const safeName = escapeHtml(stop.name);

        if (isFirst || isLast) {
          L.marker([stop.latitude, stop.longitude], {
            zIndexOffset: 400,
            icon: L.divIcon({
              className: "",
              html: `<div style="display:flex;align-items:center;justify-content:center;padding:2px 6px;border-radius:999px;background:${isFirst ? color : "#111827"};color:#fff;font-weight:800;font-size:10px;border:2px solid #fff;box-shadow:0 3px 8px rgba(0,0,0,0.35);">${isFirst ? "START" : "KONIEC"}</div>`,
              iconSize: [50, 20],
              iconAnchor: [25, 10],
            }),
          })
            .bindTooltip(`<strong>${isFirst ? "Początek" : "Koniec"}:</strong> ${safeName}`, {
              direction: "top",
              offset: [0, -10],
            })
            .on("click", () => router.push(`/przystanek/${encodeURIComponent(stop.externalId)}`))
            .addTo(stopLayer);
          return;
        }

        L.circleMarker([stop.latitude, stop.longitude], {
          radius: 4.5,
          color,
          weight: 2,
          fillColor: "#ffffff",
          fillOpacity: 1,
        })
          .bindTooltip(safeName, { direction: "top", offset: [0, -5] })
          .on("click", () => router.push(`/przystanek/${encodeURIComponent(stop.externalId)}`))
          .addTo(stopLayer);
      });

      if (pts.length >= 2) {
        const bounds = L.latLngBounds(pts);
        if (bounds.isValid()) {
          mapRef.current.fitBounds(bounds, { padding: [28, 28], maxZoom: 15 });
        }
      }
      const currentMap = mapRef.current;
      requestAnimationFrame(() => {
        if (active && mapRef.current === currentMap) currentMap?.invalidateSize();
      });
    };

    drawLayers(null);

    async function loadShape() {
      const params = new URLSearchParams({ line, trip: tripId, stops: "0" });
      if (shapeId) params.set("shape", shapeId);

      const response = await fetch(`/api/zditm/network?${params.toString()}`).catch(() => null);
      if (!active || !response?.ok) return;
      const network = (await response.json()) as { shape: { points: [number, number][] } | null };
      if (!active || !network.shape?.points?.length) return;
      drawLayers(network.shape.points.map(([lon, lat]) => [lat, lon] as LatLngTuple));
    }

    void loadShape();
    return () => {
      active = false;
    };
  }, [line, mode, onDemand, ready, router, shapeId, tripId]);

  useEffect(() => {
    if (!ready || !layersRef.current) return;
    let active = true;

    async function refreshVehicles() {
      try {
        const response = await fetch("/api/zditm/vehicles", { cache: "no-store" });
        if (!active || !response.ok || !layersRef.current) return;
        const payload = (await response.json()) as { vehicles: Vehicle[] };
        const targetLine = line.trim().toUpperCase();
        const matching = payload.vehicles.filter((vehicle) => vehicle.line.trim().toUpperCase() === targetLine);
        setLiveCount(matching.length);

        const { L, vehicles: vehicleLayer } = layersRef.current;
        vehicleLayer.clearLayers();
        const safeLine = escapeHtml(line);

        for (const vehicle of matching) {
          const delay = vehicle.delayMinutes ?? 0;
          const cat = classifyZditmLine(vehicle.line, vehicle.mode);
          const cls = [
            "vehicle-marker",
            cat === "tram" ? "vehicle-marker--tram" : "",
            cat === "fast" ? "vehicle-marker--fast" : "",
            cat === "night" ? "vehicle-marker--night" : "",
            delay >= 5 ? "vehicle-marker--severe-delay" : delay > 0 ? "vehicle-marker--delayed" : "",
          ]
            .filter(Boolean)
            .join(" ");

          const safeMode = escapeHtml(formatTransitMode(vehicle.mode));
          const safeHeadsign = escapeHtml(vehicle.headsign ?? "brak kierunku");
          const delayText =
            vehicle.delayMinutes === null
              ? ""
              : vehicle.delayMinutes > 0
                ? ` · +${vehicle.delayMinutes} min`
                : vehicle.delayMinutes < 0
                  ? ` · ${vehicle.delayMinutes} min`
                  : " · na czas";

          L.marker([vehicle.position.latitude, vehicle.position.longitude], {
            zIndexOffset: 800,
            icon: L.divIcon({
              className: "",
              html: `<span class="${cls}">${safeLine}</span>`,
              iconSize: [32, 32],
              iconAnchor: [16, 16],
            }),
          })
            .bindTooltip(
              `<strong>${safeMode} ${safeLine}</strong> → ${safeHeadsign}${escapeHtml(delayText)}`,
              { direction: "top", offset: [0, -10] },
            )
            .on("click", () => router.push(`/pojazd/${vehicle.id}`))
            .addTo(vehicleLayer);
        }
      } catch {
        // Ignoruj przejściowe błędy sieciowe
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
    <div className="relative mt-4 overflow-hidden rounded-2xl border border-(--border-subtle) bg-(--bg-elevated)">
      <div className="h-72 w-full sm:h-80" ref={containerRef} aria-label={`Mapa linii ${line}`} />
      <div className="pointer-events-none absolute top-3 left-3 z-400 flex flex-wrap gap-1.5">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#0b0d10]/90 px-2.5 py-1 text-[11px] font-semibold text-[#f3f4f6] tabular-nums shadow-sm">
          <span className={`size-2 rounded-full ${liveCount > 0 ? "animate-pulse bg-[#34d399]" : "bg-[#6b7280]"}`} />
          {liveCount > 0
            ? `${liveCount} ${liveCount === 1 ? "pojazd" : liveCount < 5 ? "pojazdy" : "pojazdów"} linii ${line} na żywo`
            : `Brak aktywnych pojazdów linii ${line}`}
        </span>
      </div>
    </div>
  );
}
