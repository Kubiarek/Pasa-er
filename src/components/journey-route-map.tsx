"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { LayerGroup, Map as LeafletMap } from "leaflet";

import { escapeHtml, formatTransitMode } from "@/lib/format";
import { addDirectionArrows, routeColorForMode, type LatLngTuple } from "@/lib/map-arrows";
import { classifyRailTrain, parseRailHeadsign } from "@/lib/rail/config";
import type { DetailJourney } from "./journey-details-modal";

type GeometryResponse = {
  legs: { points: LatLngTuple[]; source: "gtfs-shape" | "stops" }[];
  walks: { points: LatLngTuple[]; routed: boolean }[];
};

type LiveVehicle = {
  id: number;
  line: string;
  mode: string | null;
  headsign: string | null;
  tripId: string | null;
  delayMinutes: number | null;
  position: { latitude: number; longitude: number };
};

type WalkMeta = {
  from: LatLngTuple;
  to: LatLngTuple;
  label: string;
};

export function JourneyRouteMap({
  journey,
  originCoord,
  destCoord,
  originLabel,
  destinationLabel,
  onNavigate,
  fillHeight = false,
}: {
  journey: DetailJourney;
  originCoord?: LatLngTuple | null;
  destCoord?: LatLngTuple | null;
  originLabel: string;
  destinationLabel: string;
  onNavigate?: () => void;
  fillHeight?: boolean;
}) {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const layersRef = useRef<{
    L: typeof import("leaflet");
    routes: LayerGroup;
    stops: LayerGroup;
    vehicles: LayerGroup;
  } | null>(null);
  const lastBoundsPtsRef = useRef<LatLngTuple[]>([]);
  const fittedWhileVisibleRef = useRef(false);
  const onNavigateRef = useRef(onNavigate);
  useEffect(() => {
    onNavigateRef.current = onNavigate;
  }, [onNavigate]);

  // Stabilne prymitywy zamiast referencji tablic/obiektów — mapa NIGDY nie miga ani nie resetuje zoomu przy tickach zegara/GPS rodzica!
  const originLat = originCoord?.[0] ?? null;
  const originLon = originCoord?.[1] ?? null;
  const destLat = destCoord?.[0] ?? null;
  const destLon = destCoord?.[1] ?? null;
  const stableJourneyRef = useRef(journey);
  const journeySignature = `${journey.serviceDate ?? ""}|${journey.totalDepartureSeconds}|${journey.totalArrivalSeconds}|${journey.legs.map((l) => `${l.tripExternalId}:${l.board.externalId}-${l.alight.externalId}`).join(",")}`;
  useEffect(() => {
    stableJourneyRef.current = journey;
  }, [journey]);

  const [ready, setReady] = useState(false);
  const [upgradingGeometry, setUpgradingGeometry] = useState(true);
  const [liveCount, setLiveCount] = useState(0);
  const [routedInfo, setRoutedInfo] = useState<{ hasGtfs: boolean; hasOsrmWalk: boolean }>({
    hasGtfs: false,
    hasOsrmWalk: false,
  });

  // 1. Jednorazowa inicjalizacja mapy + ResizeObserver (zero szarych kafelków przy zmianie zakładki lub obrotu tabletu!)
  useEffect(() => {
    let active = true;
    let observer: ResizeObserver | null = null;
    let rafId: number | null = null;

    async function initMap() {
      const L = await import("leaflet");
      if (!active || !containerRef.current || mapRef.current) return;

      const el = containerRef.current;
      const map = L.map(el, {
        center: [53.4285, 14.5528],
        zoom: 12,
        zoomControl: false,
        minZoom: 7,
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
        routes: L.layerGroup().addTo(map),
        stops: L.layerGroup().addTo(map),
        vehicles: L.layerGroup().addTo(map),
      };

      observer = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!active || !rect || rect.width < 20 || rect.height < 20 || mapRef.current !== map) return;
        map.invalidateSize();
        if (!fittedWhileVisibleRef.current && lastBoundsPtsRef.current.length >= 2) {
          fittedWhileVisibleRef.current = true;
          const b = L.latLngBounds(lastBoundsPtsRef.current);
          if (b.isValid()) {
            map.fitBounds(b, { padding: [36, 36], maxZoom: 16 });
          }
        }
      });
      observer.observe(el);

      rafId = requestAnimationFrame(() => {
        if (active && mapRef.current === map) map.invalidateSize();
      });
      setReady(true);
    }

    void initMap();
    return () => {
      active = false;
      if (rafId !== null) cancelAnimationFrame(rafId);
      observer?.disconnect();
      mapRef.current?.remove();
      mapRef.current = null;
      layersRef.current = null;
    };
  }, []);

  // 2. Natychmiastowe rysowanie (0 ms) + błyskawiczne ulepszenie do realnych ulic GTFS i chodników OSRM
  useEffect(() => {
    if (!ready || !mapRef.current || !layersRef.current) return;
    let active = true;
    const activeJourney = stableJourneyRef.current;
    fittedWhileVisibleRef.current = false;

    const walkSegments: WalkMeta[] = [];
    const firstLegMeta = activeJourney.legs[0];
    const lastLegMeta = activeJourney.legs[activeJourney.legs.length - 1];
    const firstStopMeta = firstLegMeta?.stops?.[0];
    if (originLat !== null && originLon !== null && firstStopMeta && firstLegMeta.board.walkMeters > 15) {
      walkSegments.push({
        from: [originLat, originLon],
        to: [firstStopMeta.lat, firstStopMeta.lon],
        label: `Dojście pieszo: ok. ${firstLegMeta.board.walkMinutes} min (${firstLegMeta.board.walkMeters} m) → ${firstLegMeta.board.name}`,
      });
    }
    for (let i = 1; i < activeJourney.legs.length; i += 1) {
      const prevLeg = activeJourney.legs[i - 1];
      const currLeg = activeJourney.legs[i];
      const prevEnd = prevLeg.stops?.[prevLeg.stops.length - 1];
      const currStart = currLeg.stops?.[0];
      if (prevEnd && currStart && (currLeg.transferWalkMeters ?? 0) > 15) {
        walkSegments.push({
          from: [prevEnd.lat, prevEnd.lon],
          to: [currStart.lat, currStart.lon],
          label: `Przejście na przesiadkę: ok. ${currLeg.transferWalkMinutes ?? 1} min (${currLeg.transferWalkMeters ?? 0} m) → ${currLeg.board.name}`,
        });
      }
    }
    const lastStopMeta = lastLegMeta?.stops?.[lastLegMeta.stops.length - 1];
    if (destLat !== null && destLon !== null && lastStopMeta && lastLegMeta.alight.walkMeters > 15) {
      walkSegments.push({
        from: [lastStopMeta.lat, lastStopMeta.lon],
        to: [destLat, destLon],
        label: `Dojście do celu: ok. ${lastLegMeta.alight.walkMinutes} min (${lastLegMeta.alight.walkMeters} m)`,
      });
    }

    const drawRoute = (geom: GeometryResponse | null, shouldFitBounds: boolean) => {
      if (!mapRef.current || !layersRef.current) return;
      const { L, routes, stops } = layersRef.current;
      routes.clearLayers();
      stops.clearLayers();

      const allPoints: LatLngTuple[] = [];

      // Odcinki piesze (realne chodniki z OSRM, przerywana linia)
      let anyOsrmWalk = false;
      walkSegments.forEach((walk, index) => {
        const res = geom?.walks?.[index];
        const pts = res && res.points.length >= 2 ? res.points : [walk.from, walk.to];
        if (res?.routed) anyOsrmWalk = true;
        pts.forEach((p) => allPoints.push(p));

        L.polyline(pts, {
          color: "#ffffff",
          weight: 7,
          opacity: 0.78,
          lineCap: "round",
        }).addTo(routes);

        L.polyline(pts, {
          color: "#3e544b",
          weight: 4,
          opacity: 0.92,
          dashArray: "6 8",
          lineCap: "round",
        })
          .bindTooltip(escapeHtml(walk.label), { sticky: true })
          .addTo(routes);
      });

      // Odcinki komunikacji (kolor wg typu pojazdu + mini-strzałki kierunku!)
      let anyGtfsShape = false;
      activeJourney.legs.forEach((leg, legIndex) => {
        const res = geom?.legs?.[legIndex];
        const fallbackPts: LatLngTuple[] = (leg.stops ?? []).map((s) => [s.lat, s.lon]);
        const pts = res && res.points.length >= 2 ? res.points : fallbackPts;
        if (res?.source === "gtfs-shape") anyGtfsShape = true;
        pts.forEach((p) => allPoints.push(p));

        const isTrain = leg.mode === "TRAIN";
        const parsedTrain = isTrain ? parseRailHeadsign(leg.direction) : null;
        const color = isTrain
          ? classifyRailTrain(
              leg.line,
              leg.direction,
              leg.stops?.map((s) => s.name),
            ).colorHex
          : routeColorForMode(leg.mode, Boolean(leg.onDemand));
        const safeLine = escapeHtml(parsedTrain?.trainCode ?? leg.line);
        const safeMode = escapeHtml(formatTransitMode(leg.mode));
        const safeDir = escapeHtml(parsedTrain?.destination ?? leg.direction ?? "");

        if (pts.length >= 2) {
          L.polyline(pts, {
            color: "#ffffff",
            weight: 9,
            opacity: 0.88,
            lineCap: "round",
            lineJoin: "round",
          }).addTo(routes);

          L.polyline(pts, {
            color,
            weight: 5,
            opacity: 0.96,
            lineCap: "round",
            lineJoin: "round",
          })
            .bindTooltip(`<strong>${safeMode} ${safeLine}</strong>${safeDir ? ` → ${safeDir}` : ""}`, { sticky: true })
            .addTo(routes);

          addDirectionArrows(L, routes, pts, color, { stepMeters: 480, maxArrows: 12 });
        }

        const legStops = leg.stops ?? [];
        legStops.forEach((stop, stopIdx) => {
          const isFirstStop = stopIdx === 0;
          const isLastStop = stopIdx === legStops.length - 1;
          const isEdge = isFirstStop || isLastStop;
          allPoints.push([stop.lat, stop.lon]);

          const safeStop = escapeHtml(stop.name);
          const safeTime = escapeHtml(stop.time);

          L.circleMarker([stop.lat, stop.lon], {
            radius: isEdge ? 6 : 3.8,
            color: isEdge ? "#14211d" : color,
            weight: isEdge ? 2.5 : 2,
            fillColor: "#ffffff",
            fillOpacity: 1,
          })
            .bindTooltip(
              `<strong>${safeStop}</strong> · ${safeTime}${isEdge ? ` (Linia ${safeLine})` : ""}`,
              { direction: "top", offset: [0, -6] },
            )
            .on("click", () => {
              onNavigateRef.current?.();
              router.push(`/przystanek/${encodeURIComponent(stop.externalId)}`);
            })
            .addTo(stops);
        });

        // Wyraźny marker PRZESIADKI (`⇄`) między odcinkami!
        if (legIndex > 0) {
          const prevLeg = activeJourney.legs[legIndex - 1];
          const currBoard = leg.stops?.[0];
          const prevAlight = prevLeg.stops?.[prevLeg.stops.length - 1];
          const transferPt: LatLngTuple | null = currBoard
            ? [currBoard.lat, currBoard.lon]
            : prevAlight
              ? [prevAlight.lat, prevAlight.lon]
              : null;

          if (transferPt) {
            const safePrev = escapeHtml(prevLeg.line);
            const safeCurr = escapeHtml(leg.line);
            const safeStopName = escapeHtml(leg.board.name);
            const waitMin = leg.transferWaitMinutes ?? 3;
            const walkInfo =
              leg.transferWalkMinutes && leg.transferWalkMinutes > 0
                ? ` · przejście ok. ${leg.transferWalkMinutes} min (${leg.transferWalkMeters ?? 0} m)`
                : " · z tego samego słupka";

            L.marker(transferPt, {
              zIndexOffset: 700,
              icon: L.divIcon({
                className: "",
                html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:999px;background:#d97706;color:#fff;font-weight:800;font-size:13px;border:2.5px solid #fff;box-shadow:0 4px 12px rgba(180,83,9,0.45);">⇄</div>`,
                iconSize: [28, 28],
                iconAnchor: [14, 14],
              }),
            })
              .bindTooltip(
                `<strong>⇄ Przesiadka: ${safePrev} → ${safeCurr}</strong><br/>${safeStopName} · ${waitMin} min${escapeHtml(walkInfo)}`,
                { direction: "top", offset: [0, -14] },
              )
              .on("click", () => {
                onNavigateRef.current?.();
                router.push(`/przystanek/${encodeURIComponent(leg.board.externalId)}`);
              })
              .addTo(stops);
          }
        }
      });

      // Pinezki startu (A) i celu (B)
      const firstStop = activeJourney.legs[0]?.stops?.[0];
      const startPt: LatLngTuple | null =
        originLat !== null && originLon !== null
          ? [originLat, originLon]
          : firstStop
            ? [firstStop.lat, firstStop.lon]
            : null;
      if (startPt) {
        allPoints.push(startPt);
        L.marker(startPt, {
          icon: L.divIcon({
            className: "",
            html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:999px;background:#1f7a5a;color:#fff;font-weight:800;font-size:12px;border:2.5px solid #fff;box-shadow:0 4px 12px rgba(20,33,29,0.34);">A</div>`,
            iconSize: [28, 28],
            iconAnchor: [14, 14],
          }),
          zIndexOffset: 650,
        })
          .bindTooltip(`<strong>Start:</strong> ${escapeHtml(originLabel)}`, { direction: "top", offset: [0, -12] })
          .addTo(stops);
      }

      const lastLeg = activeJourney.legs[activeJourney.legs.length - 1];
      const lastStop = lastLeg?.stops?.[lastLeg.stops.length - 1];
      const endPt: LatLngTuple | null =
        destLat !== null && destLon !== null
          ? [destLat, destLon]
          : lastStop
            ? [lastStop.lat, lastStop.lon]
            : null;
      if (endPt) {
        allPoints.push(endPt);
        L.marker(endPt, {
          icon: L.divIcon({
            className: "",
            html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:999px;background:#14211d;color:#fff;font-weight:800;font-size:12px;border:2.5px solid #fff;box-shadow:0 4px 12px rgba(20,33,29,0.38);">B</div>`,
            iconSize: [28, 28],
            iconAnchor: [14, 14],
          }),
          zIndexOffset: 650,
        })
          .bindTooltip(`<strong>Cel:</strong> ${escapeHtml(destinationLabel)}`, { direction: "top", offset: [0, -12] })
          .addTo(stops);
      }

      lastBoundsPtsRef.current = allPoints;
      const el = containerRef.current;
      const isVisible = Boolean(el && el.clientWidth > 20 && el.clientHeight > 20);
      if (shouldFitBounds && isVisible && allPoints.length > 0) {
        fittedWhileVisibleRef.current = true;
        const bounds = L.latLngBounds(allPoints);
        if (bounds.isValid()) {
          mapRef.current.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
        }
      }

      setRoutedInfo({ hasGtfs: anyGtfsShape, hasOsrmWalk: anyOsrmWalk });
      const currentMap = mapRef.current;
      requestAnimationFrame(() => {
        if (active && mapRef.current === currentMap) currentMap?.invalidateSize();
      });
    };

    // 1. Natychmiastowy podgląd w 0 ms (użytkownik nigdy nie patrzy na pustą mapę!)
    drawRoute(null, true);

    // 2. Pobranie dokładnej geometrii ulic (GTFS shapes) i chodników (OSRM foot)
    async function upgradeGeometry() {
      setUpgradingGeometry(true);
      const body = {
        legs: activeJourney.legs.map((leg) => ({
          line: leg.line,
          tripId: leg.tripExternalId,
          mode: leg.mode,
          stops: (leg.stops ?? []).map((stop) => ({ lat: stop.lat, lon: stop.lon })),
        })),
        walks: walkSegments.map((w) => ({ from: w.from, to: w.to })),
      };

      try {
        const response = await fetch("/api/plan/geometry", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (active && response.ok) {
          const geom = (await response.json()) as GeometryResponse;
          if (active) drawRoute(geom, !fittedWhileVisibleRef.current);
        }
      } catch {
        // Zostaje natychmiastowy podgląd po przystankach
      } finally {
        if (active) setUpgradingGeometry(false);
      }
    }

    void upgradeGeometry();
    return () => {
      active = false;
    };
  }, [destLat, destLon, destinationLabel, journeySignature, originLat, originLon, originLabel, ready, router]);

  // 3. Pozycja GPS pojazdów tej konkretnej trasy na żywo (WYŁĄCZNIE dla dzisiejszej daty — nigdy na przyszłe dni!)
  const [isFutureDate, setIsFutureDate] = useState(false);
  const [checkedGps, setCheckedGps] = useState(false);

  useEffect(() => {
    if (!ready || !layersRef.current) return;
    let active = true;

    const todayKey = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Warsaw",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    const currentJourney = stableJourneyRef.current;
    const svcDate = currentJourney.serviceDate;
    const isTodayRoute = !svcDate || svcDate === todayKey;
    const hasZditmLegs = currentJourney.legs.some((l) => l.mode !== "TRAIN");

    if (!isTodayRoute || !hasZditmLegs) {
      layersRef.current.vehicles.clearLayers();
      const t = window.setTimeout(() => {
        if (active) {
          setIsFutureDate(!isTodayRoute);
          setLiveCount(0);
          setCheckedGps(true);
        }
      }, 0);
      return () => {
        active = false;
        window.clearTimeout(t);
      };
    }

    const tripIds = new Set(currentJourney.legs.filter((l) => l.mode !== "TRAIN").map((leg) => leg.tripExternalId));

    async function refreshVehicles() {
      try {
        const response = await fetch("/api/zditm/vehicles", { cache: "no-store" });
        if (!active || !response.ok || !layersRef.current) return;
        const payload = (await response.json()) as { vehicles: LiveVehicle[] };
        const matched = payload.vehicles.filter((v) => v.tripId && tripIds.has(v.tripId));

        const { L, vehicles } = layersRef.current;
        vehicles.clearLayers();
        setIsFutureDate(false);
        setLiveCount(matched.length);
        setCheckedGps(true);

        for (const vehicle of matched) {
          const delayed = (vehicle.delayMinutes ?? 0) > 0;
          const tram = vehicle.mode === "TRAM";
          const safeLine = escapeHtml(vehicle.line);
          const safeMode = escapeHtml(formatTransitMode(vehicle.mode));
          const safeHeadsign = escapeHtml(vehicle.headsign ?? "");
          const delayText =
            vehicle.delayMinutes === null
              ? ""
              : vehicle.delayMinutes > 0
                ? ` · +${vehicle.delayMinutes} min`
                : vehicle.delayMinutes < 0
                  ? ` · ${vehicle.delayMinutes} min`
                  : " · na czas";

          L.marker([vehicle.position.latitude, vehicle.position.longitude], {
            icon: L.divIcon({
              className: "",
              html: `<span class="vehicle-marker ${tram ? "vehicle-marker--tram" : ""} ${delayed ? "vehicle-marker--delayed" : ""}" style="box-shadow:0 0 0 4px rgba(41,114,90,0.28),0 4px 12px rgba(20,33,29,0.35);">${safeLine}</span>`,
              iconSize: [34, 34],
              iconAnchor: [17, 17],
            }),
            zIndexOffset: 900,
          })
            .bindTooltip(
              `<strong>● NA ŻYWO: ${safeMode} ${safeLine}</strong>${safeHeadsign ? ` → ${safeHeadsign}` : ""}${escapeHtml(delayText)}`,
              { direction: "top", offset: [0, -14] },
            )
            .on("click", () => {
              onNavigateRef.current?.();
              router.push(`/pojazd/${vehicle.id}`);
            })
            .addTo(vehicles);
        }
      } catch {
        // Ignoruj chwilowe błędy sieciowe warstwy GPS
      }
    }

    void refreshVehicles();
    const timer = window.setInterval(() => void refreshVehicles(), 10_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [journeySignature, ready, router]);

  const hasTransfers = journey.legs.length > 1;
  const hasBus = journey.legs.some((l) => !l.onDemand && l.mode !== "TRAM" && l.mode !== "TRAIN");
  const hasTram = journey.legs.some((l) => l.mode === "TRAM");
  const hasTrain = journey.legs.some((l) => l.mode === "TRAIN");
  const hasOnDemand = journey.legs.some((l) => Boolean(l.onDemand));
  const hasWalks =
    Boolean(originLat !== null && journey.legs[0]?.board.walkMeters > 15) ||
    Boolean(destLat !== null && journey.legs[journey.legs.length - 1]?.alight.walkMeters > 15) ||
    journey.legs.slice(1).some((l) => (l.transferWalkMeters ?? 0) > 15);

  return (
    <div className={fillHeight ? "flex h-full min-h-0 flex-col gap-1.5 sm:gap-2.5" : "space-y-3"}>
      <div
        className={`relative overflow-hidden rounded-xl border border-(--border-subtle) bg-(--bg-elevated) ${
          fillHeight ? "min-h-0 flex-1" : ""
        }`}
      >
        <div
          ref={containerRef}
          className={fillHeight ? "h-full w-full" : "h-95 w-full sm:h-110"}
          aria-label={`Mapa trasy ${originLabel} – ${destinationLabel}`}
        />
        <div className="pointer-events-none absolute top-3 left-3 z-400 flex flex-wrap gap-1.5">
          {!isFutureDate && liveCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0B0D10]/90 px-2.5 py-1 text-[11px] font-bold text-white shadow-sm">
              <span className="size-2 animate-pulse rounded-full bg-[#10B981]" />
              {liveCount === 1 ? "Pojazd na żywo (GPS)" : `${liveCount} pojazdy na żywo`}
            </span>
          ) : !isFutureDate && checkedGps && !hasTrain ? (
            <span className="rounded-full border border-(--border-subtle) bg-(--bg-card)/92 px-2.5 py-1 text-[11px] font-medium text-(--text-secondary) shadow-sm">
              Pojazd nie posiada aktywnej lokalizacji GPS
            </span>
          ) : isFutureDate ? (
            <span className="rounded-full border border-(--border-subtle) bg-(--bg-card)/92 px-2.5 py-1 text-[11px] font-medium text-(--text-secondary) shadow-sm">
              Kurs planowany (rozkład)
            </span>
          ) : null}
          <span className="rounded-full border border-(--border-subtle) bg-(--bg-card)/92 px-2.5 py-1 text-[11px] font-medium text-(--text-secondary) shadow-sm">
            {upgradingGeometry
              ? hasTrain
                ? "Dociągam tory i ulice…"
                : "Dociągam ulice i chodniki…"
              : routedInfo.hasGtfs
                ? `${hasTrain ? "Tory PKP / ulice ZDiTM" : "Ulice ZDiTM"}${routedInfo.hasOsrmWalk ? " · chodniki OSM" : ""}`
                : "Trasa po przystankach"}
          </span>
        </div>
      </div>

      {/* Zwięzła, czytelna legenda kolorów i przesiadek */}
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 px-1 text-[11px] text-(--text-secondary)">
        {hasBus && (
          <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
            <span className="inline-block h-2 w-4 rounded-full bg-[#059669]" />
            Autobus
          </span>
        )}
        {hasTram && (
          <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
            <span className="inline-block h-2 w-4 rounded-full bg-[#2563EB]" />
            Tramwaj
          </span>
        )}
        {hasTrain && (
          <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
            <span className="inline-block h-2 w-4 rounded-full bg-[#EA580C]" />
            Pociąg
          </span>
        )}
        {hasOnDemand && (
          <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
            <span className="inline-block h-2 w-4 rounded-full bg-[#7C3AED]" />
            Na żądanie
          </span>
        )}
        {hasTransfers && (
          <span className="inline-flex items-center gap-1.5 font-semibold text-(--warn-text)">
            <span className="inline-flex size-4 items-center justify-center rounded-full bg-[#D97706] text-[9px] font-bold text-white">
              ⇄
            </span>
            Przesiadka
          </span>
        )}
        {hasWalks && (
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-4 border-t-2 border-dashed border-(--text-muted)" />
            Pieszo (chodniki)
          </span>
        )}
      </div>
    </div>
  );
}
