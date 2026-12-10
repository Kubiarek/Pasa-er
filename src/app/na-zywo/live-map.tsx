"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { LayerGroup, Map as LeafletMap } from "leaflet";

import { escapeHtml, formatTransitMode } from "@/lib/format";
import { addDirectionArrows, routeColorForMode } from "@/lib/map-arrows";
import type { LiveVehicleItem } from "./live-dashboard";

type Stop = { id: string; name: string; latitude: number; longitude: number };
type RouteShape = { line: string; points: [number, number][] } | null;

const MIN_STOPS_ZOOM = 14;

export function LiveMap({
  vehicles,
  vehiclesError,
}: {
  vehicles: LiveVehicleItem[] | null;
  vehiclesError: boolean;
}) {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const leafletRef = useRef<typeof import("leaflet") | null>(null);
  const vehicleLayerRef = useRef<LayerGroup | null>(null);
  const stopLayerRef = useRef<LayerGroup | null>(null);
  const routeLayerRef = useRef<LayerGroup | null>(null);
  const stopsCacheRef = useRef<Stop[] | null>(null);

  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [showBuses, setShowBuses] = useState(true);
  const [showTrams, setShowTrams] = useState(true);
  const [showStops, setShowStops] = useState(false);
  const [line, setLine] = useState("");
  const [shape, setShape] = useState<RouteShape>(null);
  const [allStops, setAllStops] = useState<Stop[] | null>(null);
  const [visibleStopsCount, setVisibleStopsCount] = useState<number | null>(null);
  const [zoomTooLowForStops, setZoomTooLowForStops] = useState(false);

  // 1. Jednorazowe utworzenie mapy Leaflet
  useEffect(() => {
    let active = true;
    let rafId: number | null = null;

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
      rafId = requestAnimationFrame(() => {
        if (active && mapRef.current === map) map.invalidateSize();
      });
      setReady(true);
    }

    void createMap();
    return () => {
      active = false;
      if (rafId !== null) cancelAnimationFrame(rafId);
      mapRef.current?.remove();
      mapRef.current = null;
      leafletRef.current = null;
      vehicleLayerRef.current = null;
      stopLayerRef.current = null;
      routeLayerRef.current = null;
    };
  }, []);

  // 2. Jednorazowe pobranie listy przystanków dopiero wtedy, gdy użytkownik włączy warstwę "Przystanki"
  useEffect(() => {
    if (!showStops || stopsCacheRef.current) return;
    let active = true;

    async function loadStops() {
      try {
        const response = await fetch("/api/zditm/network");
        if (!response.ok) return;
        const network = (await response.json()) as { stops: Stop[] };
        if (active) {
          stopsCacheRef.current = network.stops;
          setAllStops(network.stops);
        }
      } catch {
        // Mapa pojazdów nadal działa niezależnie od przystanków.
      }
    }

    void loadStops();
    return () => {
      active = false;
    };
  }, [showStops]);

  // 3. Pobieranie kształtu trasy tylko przy zmianie filtra linii (z krótkim debounce, bez przystanków!)
  useEffect(() => {
    const normalizedLine = line.trim();
    if (!normalizedLine) {
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/zditm/network?line=${encodeURIComponent(normalizedLine)}&stops=0`, {
          signal: controller.signal,
        });
        if (!response.ok || controller.signal.aborted) return;
        const network = (await response.json()) as { shape: RouteShape };
        if (!controller.signal.aborted) setShape(network.shape);
      } catch {
        // Ignoruj przerwane zapytania
      }
    }, 250);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [line]);

  // 6. Aktualizacja wyłącznie warstwy pojazdów po każdym odświeżeniu danych lub zmianie filtrów
  const normalizedLine = line.trim().toLowerCase();
  const filteredVehicles = useMemo(
    () =>
      (vehicles ?? []).filter((vehicle) => {
        const mode = vehicle.mode?.toUpperCase();
        const modeMatches =
          (mode === "BUS" && showBuses) ||
          (mode === "TRAM" && showTrams) ||
          (mode !== "BUS" && mode !== "TRAM" && (showBuses || showTrams));
        return modeMatches && (!normalizedLine || vehicle.line.toLowerCase() === normalizedLine);
      }),
    [normalizedLine, showBuses, showTrams, vehicles],
  );

  // 4. Rysowanie kształtu trasy (z kolorem odpowiednim dla trybu i strzałkami kierunku!)
  useEffect(() => {
    if (!ready || !leafletRef.current || !routeLayerRef.current) return;
    const L = leafletRef.current;
    routeLayerRef.current.clearLayers();
    if (!normalizedLine || !shape) return;

    const lineVehicle = filteredVehicles.find((v) => v.line.toLowerCase() === normalizedLine);
    const color = routeColorForMode(lineVehicle?.mode ?? null);
    const latLngs = shape.points.map(([longitude, latitude]) => [latitude, longitude] as [number, number]);

    L.polyline(latLngs, { color: "#ffffff", weight: 8, opacity: 0.85, lineCap: "round", lineJoin: "round" }).addTo(
      routeLayerRef.current,
    );
    L.polyline(latLngs, { color, weight: 4.5, opacity: 0.92, lineCap: "round", lineJoin: "round" }).addTo(
      routeLayerRef.current,
    );
    addDirectionArrows(L, routeLayerRef.current, latLngs, color, { stepMeters: 600, maxArrows: 14 });
  }, [filteredVehicles, normalizedLine, ready, shape]);

  // 5. Renderowanie widocznych przystanków (tylko w aktualnym oknie mapy i od zoom >= 14)
  const renderVisibleStops = useCallback(() => {
    if (!ready || !mapRef.current || !leafletRef.current || !stopLayerRef.current) return;
    const map = mapRef.current;
    const L = leafletRef.current;
    const layer = stopLayerRef.current;
    layer.clearLayers();

    if (!showStops || !allStops) {
      setVisibleStopsCount(null);
      setZoomTooLowForStops(false);
      return;
    }

    if (map.getZoom() < MIN_STOPS_ZOOM) {
      setVisibleStopsCount(0);
      setZoomTooLowForStops(true);
      return;
    }

    setZoomTooLowForStops(false);
    const bounds = map.getBounds();
    let count = 0;

    for (const stop of allStops) {
      if (!bounds.contains([stop.latitude, stop.longitude])) continue;
      count += 1;
      L.circleMarker([stop.latitude, stop.longitude], {
        radius: 5,
        color: "#164d3c",
        weight: 2,
        fillColor: "#ffffff",
        fillOpacity: 1,
      })
        .bindTooltip(escapeHtml(stop.name), { direction: "top" })
        .on("click", () => router.push(`/przystanek/${encodeURIComponent(stop.id)}`))
        .addTo(layer);
    }
    setVisibleStopsCount(count);
  }, [allStops, ready, router, showStops]);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const map = mapRef.current;
    const frameId = requestAnimationFrame(() => renderVisibleStops());
    map.on("moveend zoomend", renderVisibleStops);
    return () => {
      cancelAnimationFrame(frameId);
      map.off("moveend zoomend", renderVisibleStops);
    };
  }, [ready, renderVisibleStops]);

  useEffect(() => {
    if (!ready || !leafletRef.current || !vehicleLayerRef.current) return;
    const L = leafletRef.current;
    const layer = vehicleLayerRef.current;
    layer.clearLayers();

    for (const vehicle of filteredVehicles) {
      const delayed = (vehicle.delayMinutes ?? 0) > 0;
      const tram = vehicle.mode === "TRAM";
      const safeLine = escapeHtml(vehicle.line);
      const safeHeadsign = escapeHtml(vehicle.headsign ?? "brak kierunku");
      const safeMode = escapeHtml(formatTransitMode(vehicle.mode));
      const delaySuffix =
        vehicle.delayMinutes === null
          ? " · brak danych o opóźnieniu"
          : vehicle.delayMinutes > 0
            ? ` · +${vehicle.delayMinutes} min`
            : vehicle.delayMinutes < 0
              ? ` · ${Math.abs(vehicle.delayMinutes)} min przed czasem`
              : " · na czas";

      L.marker([vehicle.position.latitude, vehicle.position.longitude], {
        icon: L.divIcon({
          className: "",
          html: `<span class="vehicle-marker ${tram ? "vehicle-marker--tram" : ""} ${delayed ? "vehicle-marker--delayed" : ""}">${safeLine}</span>`,
          iconSize: [32, 32],
          iconAnchor: [16, 16],
        }),
      })
        .bindTooltip(`<strong>${safeMode} ${safeLine}</strong> · ${safeHeadsign}${delaySuffix}`, {
          direction: "top",
          offset: [0, -10],
        })
        .on("click", () => router.push(`/pojazd/${vehicle.id}`))
        .addTo(layer);
    }
  }, [filteredVehicles, ready, router]);

  let layerStatus = "Ładowanie mapy…";
  if (vehiclesError) {
    layerStatus = "Nie udało się pobrać bieżących pojazdów ZDiTM.";
  } else if (ready && vehicles) {
    const stopsHint = !showStops
      ? ""
      : zoomTooLowForStops
        ? " · przybliż mapę, aby zobaczyć przystanki"
        : visibleStopsCount !== null
          ? ` · ${visibleStopsCount} przystanków w widoku`
          : " · ładowanie przystanków…";
    layerStatus = `${filteredVehicles.length} pojazdów${stopsHint}`;
  }

  return (
    <div className="mt-10 overflow-hidden rounded-3xl border border-[#dce3de] bg-white shadow-[0_12px_35px_rgba(20,33,29,0.08)]">
      <div className="flex flex-col gap-4 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold">Mapa komunikacji</p>
            <p className="mt-1 text-xs text-[#65736c]">{layerStatus}</p>
          </div>
          <p className="text-xs text-[#65736c]">
            <span className="mr-1 inline-block size-2 rounded-full bg-[#29725a]" />
            autobus{" "}
            <span className="ml-3 mr-1 inline-block size-2 rounded-xs bg-[#2563eb]" />
            tramwaj{" "}
            <span className="ml-3 mr-1 inline-block size-2 rounded-full bg-[#c85c35]" />
            opóźnione
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-sm">
          <label className="flex items-center gap-2">
            <input checked={showBuses} onChange={(event) => setShowBuses(event.target.checked)} type="checkbox" />
            Autobusy
          </label>
          <label className="flex items-center gap-2">
            <input checked={showTrams} onChange={(event) => setShowTrams(event.target.checked)} type="checkbox" />
            Tramwaje
          </label>
          <label className="flex items-center gap-2">
            <input checked={showStops} onChange={(event) => setShowStops(event.target.checked)} type="checkbox" />
            Przystanki
          </label>
          <label className="flex items-center gap-2">
            Linia{" "}
            <input
              className="w-20 rounded-lg border border-[#cfd9d3] px-2 py-1.5 text-base outline-none focus:border-[#29725a] sm:text-sm"
              onChange={(event) => {
                setLine(event.target.value);
                if (!event.target.value.trim()) setShape(null);
              }}
              placeholder="np. 7"
              value={line}
            />
          </label>
        </div>
      </div>
      {mapError ? (
        <p className="border-t border-[#e8c7bb] bg-[#fff7f4] px-5 py-3 text-sm text-[#82371f]">
          Nie udało się pobrać części tła mapy. Sprawdź połączenie z internetem i odśwież stronę.
        </p>
      ) : null}
      <div
        aria-label="Mapa bieżących pojazdów komunikacji miejskiej w Szczecinie"
        className="h-[58vh] min-h-[340px] w-full md:h-[520px]"
        ref={containerRef}
      />
    </div>
  );
}
