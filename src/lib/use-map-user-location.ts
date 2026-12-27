"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Circle, LayerGroup, Map as LeafletMap, Marker } from "leaflet";

import { escapeHtml } from "@/lib/format";
import {
  buildUserLocationMarkerHtml,
  extractCompassHeading,
  extractGpsMovementHeading,
  shortestAngleDelta,
  smoothHeading,
  unwrapAngle,
  type OrientationLikeEvent,
} from "@/lib/geo-heading";
import { triggerHaptic } from "@/lib/native-bridge";

export type MapUserLocStatus = "idle" | "locating" | "active" | "denied" | "unavailable";
export type MapCompassStatus = "idle" | "needs-permission" | "active" | "denied";

type UseMapUserLocationOptions = {
  mapRef: React.RefObject<LeafletMap | null>;
  leafletRef: React.RefObject<typeof import("leaflet") | null>;
  layerRef: React.RefObject<LayerGroup | null>;
  ready: boolean;
  /** Minimalny zoom przy wycentrowaniu mapy po kliknięciu „Gdzie jestem”. */
  minFlyZoom?: number;
};

/**
 * Wspólny hook autolokalizacji GPS + kompasu dla map Leaflet (niebieska pulsująca kropka ze stożkiem kierunku).
 * Uruchamia śledzenie na kliknięcie użytkownika („Gdzie jestem”), centruje widok bez niechcianych resetów
 * i sprząta watchPosition / nasłuchy kompasu przy odmontowaniu.
 */
export function useMapUserLocation({
  mapRef,
  leafletRef,
  layerRef,
  ready,
  minFlyZoom = 13,
}: UseMapUserLocationOptions) {
  const [status, setStatus] = useState<MapUserLocStatus>("idle");
  const [compassStatus, setCompassStatus] = useState<MapCompassStatus>("idle");
  const [locNotice, setLocNotice] = useState<string | null>(null);

  const userMarkerRef = useRef<Marker | null>(null);
  const userAccuracyCircleRef = useRef<Circle | null>(null);
  const userPosRef = useRef<{ lat: number; lon: number; accuracy: number } | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const pendingFlyRef = useRef(false);

  const smoothedHeadingRef = useRef<number | null>(null);
  const continuousHeadingRef = useRef<number | null>(null);
  const compassActiveRef = useRef(false);
  const receivedAbsoluteCompassRef = useRef(false);
  const coneVisibleRef = useRef(false);
  const headingRafRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const compassCleanupRef = useRef<(() => void) | null>(null);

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
      const L = leafletRef.current;
      const layer = layerRef.current;
      if (!L || !layer) return;

      const clampedAcc = Number.isFinite(accuracy) ? Math.min(Math.max(accuracy, 8), 350) : 25;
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
        }).addTo(layer);
      }

      if (userMarkerRef.current) {
        userMarkerRef.current.setLatLng([lat, lon]);
        userMarkerRef.current.setTooltipContent(`<strong>Twoja lokalizacja</strong>${escapeHtml(accLabel)}`);
      } else {
        const initialHeading = continuousHeadingRef.current ?? smoothedHeadingRef.current;
        coneVisibleRef.current = initialHeading !== null;
        userMarkerRef.current = L.marker([lat, lon], {
          zIndexOffset: 1100,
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
          .addTo(layer);
      }
    },
    [layerRef, leafletRef],
  );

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

  const startCompassIfPossible = useCallback(async () => {
    if (typeof window === "undefined" || compassCleanupRef.current) return;
    const OrientationCtor = (
      window as Window & {
        DeviceOrientationEvent?: typeof DeviceOrientationEvent & {
          requestPermission?: () => Promise<"granted" | "denied">;
        };
      }
    ).DeviceOrientationEvent;
    if (!OrientationCtor) return;

    if (typeof OrientationCtor.requestPermission === "function") {
      try {
        const result = await OrientationCtor.requestPermission();
        if (result === "granted") {
          compassCleanupRef.current = attachCompassListeners();
          setCompassStatus("active");
        } else {
          setCompassStatus("denied");
        }
      } catch {
        // Brak kompasu nie blokuje lokalizacji GPS
      }
      return;
    }

    compassCleanupRef.current = attachCompassListeners();
  }, [attachCompassListeners]);

  const startWatching = useCallback(() => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setStatus("unavailable");
      showTempNotice("Przeglądarka nie obsługuje geolokalizacji.");
      return;
    }
    if (watchIdRef.current !== null) return;

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, accuracy, heading, speed } = pos.coords;
        userPosRef.current = { lat: latitude, lon: longitude, accuracy };
        setStatus("active");
        renderUserPosition(latitude, longitude, accuracy);

        if (pendingFlyRef.current && mapRef.current) {
          pendingFlyRef.current = false;
          mapRef.current.flyTo([latitude, longitude], Math.max(mapRef.current.getZoom(), minFlyZoom), {
            duration: 0.6,
          });
        }

        if (!compassActiveRef.current) {
          const gpsHeading = extractGpsMovementHeading({ heading, speed });
          if (gpsHeading !== null) {
            applyHeadingToMarker(gpsHeading);
          }
        }
      },
      (err) => {
        pendingFlyRef.current = false;
        if (err.code === err.PERMISSION_DENIED) {
          setStatus("denied");
          showTempNotice("Brak zgody na lokalizację GPS w przeglądarce.");
          if (watchIdRef.current !== null) {
            navigator.geolocation.clearWatch(watchIdRef.current);
            watchIdRef.current = null;
          }
        } else if (!userPosRef.current) {
          setStatus("idle");
          showTempNotice("Nie udało się ustalić Twojej pozycji GPS.");
        }
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 12_000 },
    );
  }, [applyHeadingToMarker, mapRef, minFlyZoom, renderUserPosition, showTempNotice]);

  // Sprzątanie przy odmontowaniu lub restarcie mapy
  useEffect(() => {
    if (!ready) return;
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== "undefined" && "geolocation" in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      compassCleanupRef.current?.();
      compassCleanupRef.current = null;
      if (headingRafRef.current !== null) {
        cancelAnimationFrame(headingRafRef.current);
        headingRafRef.current = null;
      }
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
      userMarkerRef.current = null;
      userAccuracyCircleRef.current = null;
      pendingFlyRef.current = false;
    };
  }, [ready]);

  const handleLocateMe = useCallback(() => {
    triggerHaptic("light");
    void startCompassIfPossible();

    const map = mapRef.current;
    if (userPosRef.current && map) {
      renderUserPosition(userPosRef.current.lat, userPosRef.current.lon, userPosRef.current.accuracy);
      map.flyTo([userPosRef.current.lat, userPosRef.current.lon], Math.max(map.getZoom(), minFlyZoom), {
        duration: 0.6,
      });
      if (watchIdRef.current === null) {
        startWatching();
      }
      return;
    }

    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setStatus("unavailable");
      showTempNotice("Przeglądarka nie obsługuje geolokalizacji.");
      return;
    }

    setStatus("locating");
    pendingFlyRef.current = true;
    startWatching();
  }, [mapRef, minFlyZoom, renderUserPosition, showTempNotice, startCompassIfPossible, startWatching]);

  return {
    status,
    compassStatus,
    locNotice,
    handleLocateMe,
  };
}
