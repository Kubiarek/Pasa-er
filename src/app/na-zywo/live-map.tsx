"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { LocateFixed } from "lucide-react";

import { escapeHtml, formatTransitMode } from "@/lib/format";
import { classifyZditmLine, lineColorHex } from "@/lib/line-style";
import { addDirectionArrows } from "@/lib/map-arrows";
import { useMapUserLocation } from "@/lib/use-map-user-location";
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
  const userLocationLayerRef = useRef<LayerGroup | null>(null);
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

  const {
    status: userLocStatus,
    compassStatus,
    locNotice,
    handleLocateMe,
  } = useMapUserLocation({
    mapRef,
    leafletRef,
    layerRef: userLocationLayerRef,
    ready,
    minFlyZoom: 15,
  });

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
      userLocationLayerRef.current = L.layerGroup().addTo(map);
      rafId = requestAnimationFrame(() => {
        if (active && mapRef.current === map) map.invalidateSize({ pan: false });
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
      userLocationLayerRef.current = null;
    };
  }, []);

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

  useEffect(() => {
    const normalizedLine = line.trim();
    if (!normalizedLine) return;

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

  useEffect(() => {
    if (!ready || !leafletRef.current || !routeLayerRef.current) return;
    const L = leafletRef.current;
    routeLayerRef.current.clearLayers();
    if (!normalizedLine || !shape) return;

    const lineVehicle = filteredVehicles.find((v) => v.line.toLowerCase() === normalizedLine);
    const color = lineColorHex(shape.line, lineVehicle?.mode ?? null);
    const latLngs = shape.points.map(([longitude, latitude]) => [latitude, longitude] as [number, number]);

    L.polyline(latLngs, { color: "#ffffff", weight: 8, opacity: 0.85, lineCap: "round", lineJoin: "round" }).addTo(
      routeLayerRef.current,
    );
    L.polyline(latLngs, { color, weight: 4.5, opacity: 0.92, lineCap: "round", lineJoin: "round" }).addTo(
      routeLayerRef.current,
    );
    addDirectionArrows(L, routeLayerRef.current, latLngs, color, { stepMeters: 600, maxArrows: 14 });
  }, [filteredVehicles, normalizedLine, ready, shape]);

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
        color: "#059669",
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
          html: `<span class="${cls}">${safeLine}</span>`,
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

  let layerStatus = "Ładowanie mapy...";
  if (vehiclesError) {
    layerStatus = "Nie udało się pobrać bieżących pojazdów ZDiTM.";
  } else if (ready && vehicles) {
    const stopsHint = !showStops
      ? ""
      : zoomTooLowForStops
        ? " · przybliż mapę, aby zobaczyć przystanki"
        : visibleStopsCount !== null
          ? ` · ${visibleStopsCount} przystanków w widoku`
          : " · ładowanie przystanków...";
    layerStatus = `${filteredVehicles.length} pojazdów${stopsHint}`;
  }

  return (
    <div className="mt-5 overflow-hidden rounded-2xl border border-(--border-subtle) bg-(--bg-card)">
      <div className="flex flex-col gap-3 px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-bold text-foreground">Mapa komunikacji</p>
            <p className="mt-0.5 text-xs text-(--text-secondary) tabular-nums">{layerStatus}</p>
          </div>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-(--text-secondary)">
            {userLocStatus === "active" && (
              <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                <span className="inline-block size-2.5 rounded-full border-2 border-white bg-[#2563EB] shadow-xs" />
                Ty{compassStatus === "active" ? " (kompas)" : ""}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <span className="inline-block size-2 rounded-full bg-[#059669]" />
              autobus
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block size-2 rounded-xs bg-[#2563EB]" />
              tramwaj
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block size-2 rounded-full bg-[#DC2626]" />
              pospieszna
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block size-2 rounded-full bg-[#D97706]" />
              opóźnione
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-foreground">
          <label className="flex items-center gap-1.5 font-medium">
            <input
              checked={showBuses}
              onChange={(event) => setShowBuses(event.target.checked)}
              type="checkbox"
              className="accent-(--accent)"
            />
            Autobusy
          </label>
          <label className="flex items-center gap-1.5 font-medium">
            <input
              checked={showTrams}
              onChange={(event) => setShowTrams(event.target.checked)}
              type="checkbox"
              className="accent-(--accent)"
            />
            Tramwaje
          </label>
          <label className="flex items-center gap-1.5 font-medium">
            <input
              checked={showStops}
              onChange={(event) => setShowStops(event.target.checked)}
              type="checkbox"
              className="accent-(--accent)"
            />
            Przystanki
          </label>
          <label className="flex items-center gap-2 font-medium">
            Linia
            <input
              className="w-20 rounded-lg border border-(--border-subtle) bg-(--bg-elevated) px-2.5 py-1 text-base text-foreground outline-none placeholder:text-(--text-muted) focus:border-(--accent-border) sm:text-xs"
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
        <p className="border-t border-(--danger-border) bg-(--danger-soft) px-4 py-2.5 text-xs text-(--danger-text)">
          Nie udało się pobrać części tła mapy. Sprawdź połączenie z internetem i odśwież stronę.
        </p>
      ) : null}

      <div className="relative">
        <div
          aria-label="Mapa bieżących pojazdów komunikacji miejskiej w Szczecinie"
          className="h-[56vh] min-h-85 w-full md:h-130"
          ref={containerRef}
        />

        <div className="absolute bottom-3 left-3 z-400 flex flex-col items-start gap-1.5">
          {locNotice && (
            <span className="rounded-lg border border-(--warn-border) bg-(--bg-card)/95 px-2.5 py-1 text-[11px] font-medium text-(--warn-text) shadow-md backdrop-blur-xs">
              {locNotice}
            </span>
          )}
          <button
            type="button"
            onClick={handleLocateMe}
            aria-label="Wycentruj mapę na mojej lokalizacji"
            title="Pokaż moją lokalizację na mapie"
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-bold shadow-md backdrop-blur-xs transition ${
              userLocStatus === "active"
                ? "border-[#3B82F6]/45 bg-(--bg-card)/95 text-[#60A5FA] light:text-[#1D4ED8] hover:border-[#3B82F6]"
                : "border-(--border-strong) bg-(--bg-card)/95 text-foreground hover:border-(--accent-border)"
            }`}
          >
            <LocateFixed
              className={`size-3.5 ${userLocStatus === "locating" ? "animate-pulse" : ""}`}
              strokeWidth={2.1}
            />
            <span>{userLocStatus === "locating" ? "Szukam…" : "Gdzie jestem"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
