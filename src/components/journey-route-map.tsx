"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Circle, LayerGroup, Map as LeafletMap, Marker } from "leaflet";
import { Compass, LocateFixed } from "lucide-react";

import { escapeHtml, formatTransitMode } from "@/lib/format";
import {
  buildUserLocationMarkerHtml,
  extractCompassHeading,
  extractGpsMovementHeading,
  shortestAngleDelta,
  smoothHeading,
  unwrapAngle,
  type OrientationLikeEvent,
} from "@/lib/geo-heading";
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
    userLocation: LayerGroup;
  } | null>(null);
  const userMarkerRef = useRef<Marker | null>(null);
  const userAccuracyCircleRef = useRef<Circle | null>(null);
  const userPosRef = useRef<{ lat: number; lon: number; accuracy: number } | null>(null);
  const smoothedHeadingRef = useRef<number | null>(null);
  const continuousHeadingRef = useRef<number | null>(null);
  const coneVisibleRef = useRef(false);
  const compassActiveRef = useRef(false);
  const receivedAbsoluteCompassRef = useRef(false);
  const headingRafRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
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
  const [userLocStatus, setUserLocStatus] = useState<"idle" | "locating" | "active" | "denied" | "unavailable">("idle");
  const [compassStatus, setCompassStatus] = useState<"idle" | "needs-permission" | "active" | "denied">("idle");
  const [locNotice, setLocNotice] = useState<string | null>(null);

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
        userLocation: L.layerGroup().addTo(map),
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
      if (headingRafRef.current !== null) cancelAnimationFrame(headingRafRef.current);
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
      observer?.disconnect();
      userMarkerRef.current = null;
      userAccuracyCircleRef.current = null;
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

      // Pinezki startu i celu (ikony pinezek zamiast liter A/B, które w Szczecinie mylą się z autobusami pośpiesznymi A i B!)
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
            html: `<div style="width:28px;height:34px;filter:drop-shadow(0 3px 6px rgba(15,23,42,0.42));">
              <svg width="28" height="34" viewBox="0 0 28 34" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <path d="M14 2C7.925 2 3 6.925 3 13c0 7.65 9.1 17.55 10.22 18.74a1.06 1.06 0 0 0 1.56 0C15.9 30.55 25 20.65 25 13 25 6.925 20.075 2 14 2Z" fill="#059669" stroke="#ffffff" stroke-width="2.2"/>
                <circle cx="14" cy="13" r="4.5" fill="#ffffff"/>
              </svg>
            </div>`,
            iconSize: [28, 34],
            iconAnchor: [14, 32],
          }),
          zIndexOffset: 650,
        })
          .bindTooltip(`<strong>Start:</strong> ${escapeHtml(originLabel)}`, { direction: "top", offset: [0, -28] })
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
            html: `<div style="width:28px;height:34px;filter:drop-shadow(0 3px 6px rgba(15,23,42,0.48));">
              <svg width="28" height="34" viewBox="0 0 28 34" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <path d="M14 2C7.925 2 3 6.925 3 13c0 7.65 9.1 17.55 10.22 18.74a1.06 1.06 0 0 0 1.56 0C15.9 30.55 25 20.65 25 13 25 6.925 20.075 2 14 2Z" fill="#111827" stroke="#ffffff" stroke-width="2.2"/>
                <path d="M10.5 8.5v9.5M10.5 9.2h6.8l-1.4 2.4 1.4 2.4h-6.8" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </div>`,
            iconSize: [28, 34],
            iconAnchor: [14, 32],
          }),
          zIndexOffset: 650,
        })
          .bindTooltip(`<strong>Cel:</strong> ${escapeHtml(destinationLabel)}`, { direction: "top", offset: [0, -28] })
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
        const matchedByTrip = new Map<string, LiveVehicle>();
        for (const v of payload.vehicles) {
          if (!v.tripId || !tripIds.has(v.tripId)) continue;
          if (!matchedByTrip.has(v.tripId)) {
            matchedByTrip.set(v.tripId, v);
          }
        }
        const matched = [...matchedByTrip.values()];

        const { L, vehicles } = layersRef.current;
        vehicles.clearLayers();
        setIsFutureDate(false);
        setLiveCount(matched.length);
        setCheckedGps(true);

        for (const vehicle of matched) {
          const delayed = (vehicle.delayMinutes ?? 0) > 0;
          const tram = vehicle.mode === "TRAM";
          const fast = !tram && /^[A-G]$/i.test(vehicle.line.trim());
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
              html: `<span class="vehicle-marker ${tram ? "vehicle-marker--tram" : fast ? "vehicle-marker--fast" : ""} ${delayed ? "vehicle-marker--delayed" : ""}" style="position:relative;box-shadow:0 0 0 4px rgba(16,185,129,0.28),0 4px 12px rgba(15,23,42,0.42);">${safeLine}<span style="position:absolute;top:-3px;right:-3px;width:9px;height:9px;border-radius:999px;background:#10b981;border:1.5px solid #ffffff;"></span></span>`,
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

  const showTempNotice = useCallback((message: string) => {
    setLocNotice(message);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setLocNotice(null);
      noticeTimerRef.current = null;
    }, 4_000);
  }, []);

  const applyHeadingToMarker = useCallback((rawHeadingDeg: number) => {
    const prevSmoothed = smoothedHeadingRef.current;
    const nextSmoothed = smoothHeading(prevSmoothed, rawHeadingDeg, 0.28);
    const delta = prevSmoothed === null ? 999 : Math.abs(shortestAngleDelta(prevSmoothed, nextSmoothed));
    if (coneVisibleRef.current && delta < 1.2) return;

    smoothedHeadingRef.current = nextSmoothed;
    const continuous = unwrapAngle(continuousHeadingRef.current, nextSmoothed);
    continuousHeadingRef.current = continuous;

    if (headingRafRef.current !== null) cancelAnimationFrame(headingRafRef.current);
    headingRafRef.current = requestAnimationFrame(() => {
      headingRafRef.current = null;
      const el = userMarkerRef.current?.getElement();
      const cone = el?.querySelector<HTMLElement>("[data-user-heading-cone]");
      if (cone) {
        cone.style.transform = `rotate(${continuous.toFixed(1)}deg)`;
        cone.style.opacity = "1";
        coneVisibleRef.current = true;
      }
    });
  }, []);

  const renderUserPosition = useCallback(
    (lat: number, lon: number, accuracy: number) => {
      const layerState = layersRef.current;
      if (!layerState) return;
      const { L, userLocation } = layerState;
      const clampedAcc = Number.isFinite(accuracy) ? Math.min(Math.max(accuracy, 8), 250) : 25;
      const accLabel = Number.isFinite(accuracy) ? ` (±${Math.round(accuracy)} m)` : "";

      if (userAccuracyCircleRef.current) {
        userAccuracyCircleRef.current.setLatLng([lat, lon]).setRadius(clampedAcc);
      } else {
        userAccuracyCircleRef.current = L.circle([lat, lon], {
          radius: clampedAcc,
          color: "#3b82f6",
          weight: 1.5,
          opacity: 0.38,
          fillColor: "#3b82f6",
          fillOpacity: 0.14,
          interactive: false,
        }).addTo(userLocation);
      }

      if (userMarkerRef.current) {
        userMarkerRef.current.setLatLng([lat, lon]);
        userMarkerRef.current.setTooltipContent(`<strong>Twoja lokalizacja</strong>${escapeHtml(accLabel)}`);
      } else {
        const initialHeading = continuousHeadingRef.current ?? smoothedHeadingRef.current;
        coneVisibleRef.current = initialHeading !== null;
        userMarkerRef.current = L.marker([lat, lon], {
          zIndexOffset: 1000,
          icon: L.divIcon({
            className: "",
            html: buildUserLocationMarkerHtml(initialHeading),
            iconSize: [72, 72],
            iconAnchor: [36, 36],
          }),
        })
          .bindTooltip(`<strong>Twoja lokalizacja</strong>${escapeHtml(accLabel)}`, {
            direction: "top",
            offset: [0, -14],
          })
          .addTo(userLocation);
      }
    },
    [],
  );

  // 4. Bieżąca lokalizacja użytkownika (niebieska kropka + okrąg dokładności; nigdy nie resetuje widoku trasy)
  useEffect(() => {
    if (!ready) return;
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      const t = window.setTimeout(() => setUserLocStatus("unavailable"), 0);
      return () => window.clearTimeout(t);
    }

    let active = true;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (!active) return;
        const { latitude, longitude, accuracy, heading, speed } = pos.coords;
        userPosRef.current = { lat: latitude, lon: longitude, accuracy };
        setUserLocStatus("active");
        renderUserPosition(latitude, longitude, accuracy);

        // Gdy nie mamy aktywnego kompasu z czujnika telefonu, użyj kierunku marszu/jazdy z GPS
        if (!compassActiveRef.current) {
          const gpsHeading = extractGpsMovementHeading({ heading, speed });
          if (gpsHeading !== null) {
            applyHeadingToMarker(gpsHeading);
          }
        }
      },
      (err) => {
        if (!active) return;
        if (err.code === err.PERMISSION_DENIED) {
          setUserLocStatus("denied");
        }
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 12_000 },
    );

    return () => {
      active = false;
      navigator.geolocation.clearWatch(watchId);
    };
  }, [applyHeadingToMarker, ready, renderUserPosition]);

  // 5. Kompas / kierunek patrzenia telefonu (iOS webkitCompassHeading + Android deviceorientationabsolute)
  const attachCompassListeners = useCallback(() => {
    if (typeof window === "undefined") return () => {};

    const getScreenAngle = (): number => {
      const angle = window.screen?.orientation?.angle;
      if (typeof angle === "number" && Number.isFinite(angle)) return angle;
      const legacy = (window as Window & { orientation?: number }).orientation;
      return typeof legacy === "number" && Number.isFinite(legacy) ? legacy : 0;
    };

    const handleOrientation = (rawEvent: Event) => {
      const evt = rawEvent as DeviceOrientationEvent & OrientationLikeEvent;
      const isAbsoluteEvent = rawEvent.type === "deviceorientationabsolute";
      if (isAbsoluteEvent) {
        receivedAbsoluteCompassRef.current = true;
      } else if (receivedAbsoluteCompassRef.current && typeof evt.webkitCompassHeading !== "number") {
        // Unikaj podwójnego odczytu na Androidzie, gdy deviceorientationabsolute już działa
        return;
      }

      const heading = extractCompassHeading(
        {
          webkitCompassHeading: evt.webkitCompassHeading,
          webkitCompassAccuracy: evt.webkitCompassAccuracy,
          alpha: evt.alpha,
          absolute: isAbsoluteEvent ? true : evt.absolute,
        },
        getScreenAngle(),
      );
      if (heading === null) return;

      if (!compassActiveRef.current) {
        compassActiveRef.current = true;
        setCompassStatus("active");
      }
      applyHeadingToMarker(heading);
    };

    window.addEventListener("deviceorientationabsolute", handleOrientation, true);
    window.addEventListener("deviceorientation", handleOrientation, true);
    return () => {
      window.removeEventListener("deviceorientationabsolute", handleOrientation, true);
      window.removeEventListener("deviceorientation", handleOrientation, true);
    };
  }, [applyHeadingToMarker]);

  const compassCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!ready || typeof window === "undefined") return;
    const OrientationCtor = (
      window as Window & {
        DeviceOrientationEvent?: typeof DeviceOrientationEvent & {
          requestPermission?: () => Promise<"granted" | "denied">;
        };
      }
    ).DeviceOrientationEvent;

    if (!OrientationCtor) return;

    if (typeof OrientationCtor.requestPermission === "function") {
      // iOS 13+: zgoda na kompas wymaga kliknięcia użytkownika — pokazujemy kompaktowy przycisk „Kompas”
      const t = window.setTimeout(() => setCompassStatus("needs-permission"), 0);
      return () => {
        window.clearTimeout(t);
        compassCleanupRef.current?.();
        compassCleanupRef.current = null;
      };
    }

    const detach = attachCompassListeners();
    compassCleanupRef.current = detach;
    return () => {
      detach();
      compassCleanupRef.current = null;
    };
  }, [attachCompassListeners, ready]);

  const requestCompassPermission = useCallback(async () => {
    if (typeof window === "undefined") return;
    const OrientationCtor = (
      window as Window & {
        DeviceOrientationEvent?: typeof DeviceOrientationEvent & {
          requestPermission?: () => Promise<"granted" | "denied">;
        };
      }
    ).DeviceOrientationEvent;

    if (!OrientationCtor || typeof OrientationCtor.requestPermission !== "function") return;
    try {
      const result = await OrientationCtor.requestPermission();
      if (result === "granted") {
        compassCleanupRef.current?.();
        compassCleanupRef.current = attachCompassListeners();
        setCompassStatus("active");
      } else {
        setCompassStatus("denied");
        showTempNotice("Brak zgody na kompas (czujnik orientacji).");
      }
    } catch {
      showTempNotice("Nie udało się włączyć kompasu.");
    }
  }, [attachCompassListeners, showTempNotice]);

  const handleLocateMe = useCallback(() => {
    // Na iPhone jedno kliknięcie „Moja lokalizacja” od razu prosi też o kompas (wymagany gest użytkownika)
    if (compassStatus === "needs-permission") {
      void requestCompassPermission();
    }

    const map = mapRef.current;
    if (userPosRef.current && map) {
      map.flyTo([userPosRef.current.lat, userPosRef.current.lon], Math.max(map.getZoom(), 16), {
        duration: 0.55,
      });
      return;
    }

    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setUserLocStatus("unavailable");
      showTempNotice("Przeglądarka nie obsługuje geolokalizacji.");
      return;
    }

    setUserLocStatus("locating");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        userPosRef.current = { lat: latitude, lon: longitude, accuracy };
        setUserLocStatus("active");
        renderUserPosition(latitude, longitude, accuracy);
        if (mapRef.current) {
          mapRef.current.flyTo([latitude, longitude], Math.max(mapRef.current.getZoom(), 16), {
            duration: 0.55,
          });
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setUserLocStatus("denied");
          showTempNotice("Brak zgody na lokalizację GPS w przeglądarce.");
        } else {
          setUserLocStatus("idle");
          showTempNotice("Nie udało się ustalić Twojej pozycji GPS.");
        }
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 5_000 },
    );
  }, [compassStatus, renderUserPosition, requestCompassPermission, showTempNotice]);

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

        {/* Przyciski lokalizacji użytkownika i kompasu (lewy dolny róg — bez kolizji z „Pełna mapa” i zoomem) */}
        <div className="absolute bottom-3 left-3 z-400 flex flex-col items-start gap-1.5">
          {locNotice && (
            <span className="rounded-lg border border-(--warn-border) bg-(--bg-card)/95 px-2.5 py-1 text-[11px] font-medium text-(--warn-text) shadow-md backdrop-blur-xs">
              {locNotice}
            </span>
          )}
          <div className="flex items-center gap-1.5">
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
            {compassStatus === "needs-permission" && (
              <button
                type="button"
                onClick={() => void requestCompassPermission()}
                aria-label="Włącz strzałkę kierunku kompasu"
                title="Włącz strzałkę pokazującą kierunek, w który patrzysz"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-(--border-strong) bg-(--bg-card)/95 px-2.5 text-[11px] font-bold text-foreground shadow-md backdrop-blur-xs transition hover:border-[#3B82F6]"
              >
                <Compass className="size-3.5 text-[#60A5FA] light:text-[#1D4ED8]" strokeWidth={2.1} />
                <span>Kompas</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Zwięzła, czytelna legenda kolorów i przesiadek */}
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 px-1 text-[11px] text-(--text-secondary)">
        {userLocStatus === "active" && (
          <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
            <span className="inline-block size-2.5 rounded-full border-2 border-white bg-[#2563EB] shadow-xs" />
            Ty{compassStatus === "active" ? " (kompas)" : ""}
          </span>
        )}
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
