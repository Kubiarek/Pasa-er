"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { LayerGroup, Map as LeafletMap, Marker as LeafletMarker } from "leaflet";
import { AlertTriangle, ArrowRight, Crosshair, Map as MapIcon } from "lucide-react";

import { escapeHtml, formatOccupancy, formatTicketMachine, formatTransitMode } from "@/lib/format";
import { classifyZditmLine, lineColorHex } from "@/lib/line-style";
import { addDirectionArrows, type LatLngTuple } from "@/lib/map-arrows";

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
  tripId: string | null;
  delayMinutes: number | null;
  stuck: boolean;
  position: { latitude: number; longitude: number; bearing: number | null; velocity: number | null };
  updatedAt: string | null;
};

type TripStop = {
  externalId: string;
  name: string;
  lat: number;
  lon: number;
  sequence: number;
  time: string | null;
};

type VehicleTripPayload = {
  vehicle: Vehicle;
  trip: {
    tripId: string;
    headsign: string | null;
    startStopName: string | null;
    endStopName: string | null;
    staleTripEndTime?: string | null;
    stops: TripStop[];
  } | null;
  shape: {
    points: LatLngTuple[];
    source: "gtfs-shape" | "stops";
  };
};

function delayLabel(delay: number | null) {
  if (delay === null) return "brak danych o opóźnieniu";
  if (delay < 0) return `${Math.abs(delay)} min przed czasem`;
  if (delay === 0) return "na czas";
  if (delay === 1) return "1 min opóźnienia";
  return `${delay} min opóźnienia`;
}

function normalizeName(v: string | null | undefined): string {
  return (v ?? "")
    .trim()
    .toLocaleLowerCase("pl-PL")
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function VehiclePanel({ vehicleId }: { vehicleId: string }) {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<LeafletMarker | null>(null);
  const layersRef = useRef<{
    L: typeof import("leaflet");
    route: LayerGroup;
    stops: LayerGroup;
  } | null>(null);
  const fittedTripRef = useRef<string | null>(null);
  const followVehicleRef = useRef(false);

  const [payload, setPayload] = useState<VehicleTripPayload | null>(null);
  const [missing, setMissing] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [followVehicle, setFollowVehicle] = useState(false);

  useEffect(() => {
    followVehicleRef.current = followVehicle;
  }, [followVehicle]);

  useEffect(() => {
    let active = true;

    async function loadDetail() {
      try {
        const response = await fetch(`/api/zditm/vehicles/${encodeURIComponent(vehicleId)}`, { cache: "no-store" });
        if (!active) return;
        if (response.status === 404 || response.status === 400) {
          setMissing(true);
          setPayload(null);
          return;
        }
        if (!response.ok) throw new Error("Request failed");
        const next = (await response.json()) as VehicleTripPayload;
        if (!active) return;
        setPayload(next);
        setMissing(false);
      } catch {
        if (active) setMissing(true);
      }
    }

    void loadDetail();

    let consecutiveMisses = 0;
    const interval = window.setInterval(async () => {
      try {
        const res = await fetch("/api/zditm/vehicles", { cache: "no-store" });
        if (!active || !res.ok) return;
        const list = (await res.json()) as { vehicles: Vehicle[] };
        const found = list.vehicles.find((v) => v.id === Number(vehicleId)) ?? null;
        if (!found) {
          consecutiveMisses += 1;
          if (consecutiveMisses >= 2) {
            setMissing(true);
            setPayload(null);
          }
          return;
        }
        consecutiveMisses = 0;
        setPayload((prev) => {
          if (!prev) return prev;
          if (prev.vehicle.tripId !== found.tripId) {
            void loadDetail();
          }
          return { ...prev, vehicle: found };
        });
      } catch {
        // Ignoruj przejściowe błędy sieciowe
      }
    }, 10_000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [vehicleId]);

  const hasVehicle = Boolean(payload?.vehicle);

  useEffect(() => {
    if (!hasVehicle) {
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
      layersRef.current = null;
      fittedTripRef.current = null;
      return;
    }
    if (mapRef.current || !containerRef.current) return;

    let active = true;
    let rafId: number | null = null;
    async function initMap() {
      const L = await import("leaflet");
      if (!active || !containerRef.current || mapRef.current) return;

      const map = L.map(containerRef.current, {
        center: [53.4285, 14.5528],
        zoom: 13,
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
      };
      rafId = requestAnimationFrame(() => {
        if (active && mapRef.current === map) map.invalidateSize();
      });
      setMapReady(true);
    }

    void initMap();
    return () => {
      active = false;
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [hasVehicle]);

  useEffect(() => {
    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
      layersRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapReady || !payload || !mapRef.current || !layersRef.current) return;

    const { L, route, stops: stopLayer } = layersRef.current;
    route.clearLayers();
    stopLayer.clearLayers();

    const { vehicle, trip, shape } = payload;
    const color = lineColorHex(vehicle.line, vehicle.mode);
    const pts = shape.points.length >= 2 ? shape.points : [];

    if (pts.length >= 2) {
      L.polyline(pts, {
        color: "#ffffff",
        weight: 9,
        opacity: 0.85,
        lineCap: "round",
        lineJoin: "round",
      }).addTo(route);

      L.polyline(pts, {
        color,
        weight: 5,
        opacity: 0.95,
        lineCap: "round",
        lineJoin: "round",
      }).addTo(route);

      addDirectionArrows(L, route, pts, color, { stepMeters: 500, maxArrows: 16 });
    }

    const tripStops = trip?.stops ?? [];
    const nextStopNorm = normalizeName(vehicle.nextStop);
    const nextStopIdx = nextStopNorm
      ? tripStops.findIndex((s) => normalizeName(s.name) === nextStopNorm)
      : -1;

    tripStops.forEach((stop, idx) => {
      const isFirst = idx === 0;
      const isLast = idx === tripStops.length - 1;
      const isPassed = nextStopIdx > 0 && idx < nextStopIdx;
      const isNext = idx === nextStopIdx;
      const safeName = escapeHtml(stop.name);
      const safeTime = stop.time ? ` · ${escapeHtml(stop.time)}` : "";

      if (isFirst || isLast) {
        L.marker([stop.lat, stop.lon], {
          zIndexOffset: 450,
          icon: L.divIcon({
            className: "",
            html: `<div style="display:flex;align-items:center;justify-content:center;padding:2px 7px;border-radius:999px;background:${isFirst ? color : "#111827"};color:#fff;font-weight:800;font-size:10px;border:2px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.38);white-space:nowrap;">${isFirst ? "START" : "KONIEC"}</div>`,
            iconSize: [52, 22],
            iconAnchor: [26, 11],
          }),
        })
          .bindTooltip(
            `<strong>${isFirst ? "Początek kursu" : "Koniec kursu"}:</strong> ${safeName}${safeTime}`,
            { direction: "top", offset: [0, -10] },
          )
          .on("click", () => router.push(`/przystanek/${encodeURIComponent(stop.externalId)}`))
          .addTo(stopLayer);
        return;
      }

      L.circleMarker([stop.lat, stop.lon], {
        radius: isNext ? 6.5 : 4.2,
        color: isNext ? "#d97706" : isPassed ? "#6b7280" : color,
        weight: isNext ? 3 : 2,
        fillColor: isNext ? "#fef3c7" : "#ffffff",
        fillOpacity: isPassed ? 0.6 : 1,
      })
        .bindTooltip(
          `<strong>${safeName}</strong>${safeTime}${isNext ? " · <em>następny przystanek</em>" : isPassed ? " · <em>minięty</em>" : ""}`,
          { direction: "top", offset: [0, -6] },
        )
        .on("click", () => router.push(`/przystanek/${encodeURIComponent(stop.externalId)}`))
        .addTo(stopLayer);
    });

    const tripKey = trip?.tripId ?? `pos-${vehicle.id}`;
    if (fittedTripRef.current !== tripKey) {
      fittedTripRef.current = tripKey;
      const allPts: LatLngTuple[] = [
        ...pts,
        [vehicle.position.latitude, vehicle.position.longitude],
      ];
      if (allPts.length >= 2) {
        const bounds = L.latLngBounds(allPts);
        if (bounds.isValid()) {
          mapRef.current.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
        }
      } else {
        mapRef.current.setView([vehicle.position.latitude, vehicle.position.longitude], 15);
      }
      const currentMap = mapRef.current;
      requestAnimationFrame(() => {
        if (mapRef.current === currentMap) currentMap?.invalidateSize();
      });
    }
  }, [mapReady, payload, router]);

  useEffect(() => {
    if (!mapReady || !payload || !mapRef.current || !layersRef.current) return;
    const { L } = layersRef.current;
    const { vehicle } = payload;

    const coords: LatLngTuple = [vehicle.position.latitude, vehicle.position.longitude];
    const safeLine = escapeHtml(vehicle.line);
    const safeMode = escapeHtml(formatTransitMode(vehicle.mode));
    const safeHeadsign = escapeHtml(vehicle.headsign ?? "");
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

    const icon = L.divIcon({
      className: "",
      html: `<span class="${cls}" style="box-shadow:0 0 0 5px rgba(16,185,129,0.28),0 5px 14px rgba(0,0,0,0.45);">${safeLine}</span>`,
      iconSize: [34, 34],
      iconAnchor: [17, 17],
    });

    if (!markerRef.current) {
      markerRef.current = L.marker(coords, { icon, zIndexOffset: 900 })
        .bindTooltip(`<strong>● ${safeMode} ${safeLine}</strong>${safeHeadsign ? ` → ${safeHeadsign}` : ""}`, {
          direction: "top",
          offset: [0, -14],
        })
        .addTo(mapRef.current);
    } else {
      markerRef.current.setLatLng(coords).setIcon(icon);
    }

    if (followVehicleRef.current) {
      mapRef.current.panTo(coords, { animate: true });
    }
  }, [mapReady, payload]);

  const focusOnVehicle = () => {
    if (!payload || !mapRef.current) return;
    setFollowVehicle(true);
    mapRef.current.setView([payload.vehicle.position.latitude, payload.vehicle.position.longitude], 15, {
      animate: true,
    });
  };

  const fitFullRoute = () => {
    if (!payload || !mapRef.current || !layersRef.current) return;
    setFollowVehicle(false);
    const pts: LatLngTuple[] = [
      ...payload.shape.points,
      [payload.vehicle.position.latitude, payload.vehicle.position.longitude],
    ];
    if (pts.length >= 2) {
      mapRef.current.fitBounds(layersRef.current.L.latLngBounds(pts), { padding: [36, 36], maxZoom: 15 });
    }
  };

  if (missing) {
    return (
      <p className="mt-6 rounded-2xl border border-[var(--danger-border)] bg-[var(--danger-soft)] p-4 text-sm text-[var(--danger-text)]">
        Ten pojazd nie jest obecnie widoczny w danych ZDiTM. Mógł zakończyć kurs albo stracić sygnał GPS.
      </p>
    );
  }
  if (!payload) return <p className="mt-6 text-sm text-[var(--text-secondary)]">Pobieranie pozycji i trasy pojazdu...</p>;

  const { vehicle, trip } = payload;
  const modeLabel = formatTransitMode(vehicle.mode);
  const occupancy = formatOccupancy(vehicle.occupancyStatus);
  const ticketMachineLabel = formatTicketMachine(vehicle.ticketMachine);
  const updatedTime = vehicle.updatedAt
    ? new Intl.DateTimeFormat("pl-PL", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(
        new Date(vehicle.updatedAt),
      )
    : null;

  const tripStops = trip?.stops ?? [];
  const nextStopNorm = normalizeName(vehicle.nextStop);
  const nextStopIdx = nextStopNorm
    ? tripStops.findIndex((s) => normalizeName(s.name) === nextStopNorm)
    : -1;
  const modeColor = lineColorHex(vehicle.line, vehicle.mode);
  const delay = vehicle.delayMinutes;

  return (
    <section className="mt-4 space-y-5">
      <div className="grid gap-5 lg:grid-cols-[0.95fr_1.15fr] lg:items-start">
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="rounded-lg px-2.5 py-1 text-sm font-bold text-white tabular-nums"
              style={{ backgroundColor: modeColor }}
            >
              Linia {vehicle.line}
            </span>
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--accent-text)]">
              {modeLabel} · na żywo
            </span>
          </div>

          <h1 className="mt-2.5 text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            {trip?.endStopName ? `Kierunek: ${trip.endStopName}` : (vehicle.headsign ?? "Kierunek w aktualizacji")}
          </h1>

          {trip?.startStopName && trip?.endStopName && (
            <p className="mt-1.5 text-xs font-medium text-[var(--text-secondary)]">
              Trasa kursu: <strong className="text-[var(--text-primary)]">{trip.startStopName}</strong> →{" "}
              <strong className="text-[var(--text-primary)]">{trip.endStopName}</strong> ({tripStops.length}{" "}
              przystanków)
            </p>
          )}

          {trip?.staleTripEndTime && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-[var(--warn-border)] bg-[var(--warn-soft)] px-3.5 py-2.5 text-xs leading-5 text-[var(--warn-text)]">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.9} />
              <p>
                <strong>Możliwy błąd nadajnika GPS ZDiTM:</strong> kurs planowo zakończył się o{" "}
                <strong className="tabular-nums">{trip.staleTripEndTime}</strong> — pojazd prawdopodobnie stoi już na
                zajezdni lub pętli.
              </p>
            </div>
          )}

          {vehicle.stuck && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--danger-text)]">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.9} />
              <p>Pojazd stoi w miejscu (możliwy korek lub utrudnienie na trasie).</p>
            </div>
          )}

          <dl className="mt-4 divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)] text-sm">
            <div className="flex justify-between gap-4 py-2.5">
              <dt className="text-[var(--text-secondary)]">Następny przystanek</dt>
              <dd className="text-right font-semibold text-[var(--text-primary)]">{vehicle.nextStop ?? "brak danych"}</dd>
            </div>
            <div className="flex justify-between gap-4 py-2.5">
              <dt className="text-[var(--text-secondary)]">Punktualność</dt>
              <dd
                className={`font-semibold tabular-nums ${
                  delay !== null && delay >= 4
                    ? "text-[var(--danger-text)]"
                    : delay !== null && delay > 0
                      ? "text-[var(--warn-text)]"
                      : "text-[var(--accent-text)]"
                }`}
              >
                {delayLabel(vehicle.delayMinutes)}
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-2.5">
              <dt className="text-[var(--text-secondary)]">Numer taborowy</dt>
              <dd className="font-semibold text-[var(--text-primary)] tabular-nums">
                {vehicle.fleetNumber ?? "brak danych"}
              </dd>
            </div>
            {vehicle.model && (
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[var(--text-secondary)]">Pojazd</dt>
                <dd className="text-right font-semibold text-[var(--text-primary)]">
                  {vehicle.model}
                  {vehicle.lowFloor === true ? " · niskopodłogowy" : ""}
                </dd>
              </div>
            )}
            {occupancy && (
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[var(--text-secondary)]">Zatłoczenie (na żywo)</dt>
                <dd className="font-semibold text-[var(--text-primary)]">{occupancy.label}</dd>
              </div>
            )}
            {ticketMachineLabel && (
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[var(--text-secondary)]">Biletomat</dt>
                <dd className="font-semibold text-[var(--text-primary)]">{ticketMachineLabel}</dd>
              </div>
            )}
            {vehicle.operator && (
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[var(--text-secondary)]">Przewoźnik</dt>
                <dd className="text-right font-semibold text-[var(--text-primary)]">{vehicle.operator}</dd>
              </div>
            )}
          </dl>

          <div className="mt-4 flex flex-wrap gap-2">
            <Link
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[var(--accent-hover)]"
              href={`/linia/${encodeURIComponent(vehicle.line)}`}
            >
              <span>Wszystkie kursy linii {vehicle.line}</span>
              <ArrowRight className="size-3.5" strokeWidth={2} />
            </Link>
            <Link
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2.5 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--accent-border)]"
              href="/na-zywo"
            >
              Mapa całego miasta
            </Link>
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div>
              <p className="text-sm font-bold text-[var(--text-primary)]">Mapa pojazdu i trasy kursu</p>
              <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                GPS ZDiTM{updatedTime ? ` · ${updatedTime}` : ""} · odświeżanie co 10 s
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={focusOnVehicle}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  followVehicle
                    ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                    : "border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--accent-border)]"
                }`}
              >
                <Crosshair className="size-3.5" strokeWidth={2} />
                <span>Skup na pojeździe</span>
              </button>
              <button
                type="button"
                onClick={fitFullRoute}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:border-[var(--accent-border)] hover:text-[var(--text-primary)]"
              >
                <MapIcon className="size-3.5" strokeWidth={2} />
                <span>Cała trasa</span>
              </button>
            </div>
          </div>

          <div className="relative overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
            <div
              className="h-90 w-full sm:h-108 lg:h-116"
              ref={containerRef}
              aria-label={`Mapa pojazdu linii ${vehicle.line}`}
            />
          </div>

          {tripStops.length > 0 && (
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[var(--text-primary)] tabular-nums">
                  Przystanki kursu ({tripStops.length})
                </h2>
                <span className="text-[11px] text-[var(--text-secondary)]">Kliknij przystanek, aby otworzyć tablicę</span>
              </div>
              <ol className="mt-3 max-h-64 space-y-1 overflow-y-auto pr-1 text-xs">
                {tripStops.map((stop, idx) => {
                  const isPassed = nextStopIdx > 0 && idx < nextStopIdx;
                  const isNext = idx === nextStopIdx;
                  const isEdge = idx === 0 || idx === tripStops.length - 1;
                  return (
                    <li
                      key={`${stop.sequence}-${stop.externalId}`}
                      className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 transition ${
                        isNext ? "bg-[var(--warn-soft)] ring-1 ring-[var(--warn-border)]" : "hover:bg-[var(--bg-elevated)]"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="size-2.5 shrink-0 rounded-full"
                          style={{
                            backgroundColor: isNext ? "#d97706" : isPassed ? "#6b7280" : modeColor,
                            opacity: isPassed ? 0.55 : 1,
                          }}
                        />
                        <Link
                          href={`/przystanek/${encodeURIComponent(stop.externalId)}`}
                          className={`truncate transition hover:text-[var(--accent-text)] hover:underline ${
                            isNext
                              ? "font-bold text-[var(--warn-text)]"
                              : isPassed
                                ? "text-[var(--text-muted)]"
                                : isEdge
                                  ? "font-bold text-[var(--text-primary)]"
                                  : "font-medium text-[var(--text-primary)]"
                          }`}
                        >
                          {stop.name}
                        </Link>
                        {isNext && (
                          <span className="shrink-0 rounded-md bg-[var(--warn-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--warn-text)]">
                            następny
                          </span>
                        )}
                      </div>
                      <span className="shrink-0 font-semibold text-[var(--text-secondary)] tabular-nums">
                        {stop.time ?? ""}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
