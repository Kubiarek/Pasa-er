"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap, Marker as LeafletMarker } from "leaflet";
import { Check, MapPin, Navigation, X } from "lucide-react";

type PickedPoint = {
  label: string;
  subtitle: string;
  latitude: number;
  longitude: number;
};

export function MapPointPickerModal({
  initialCoord,
  title = "Wybierz punkt na mapie",
  onConfirm,
  onClose,
}: {
  initialCoord?: [number, number] | null;
  title?: string;
  onConfirm: (point: PickedPoint) => void;
  onClose: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<LeafletMarker | null>(null);

  const [selected, setSelected] = useState<[number, number]>(initialCoord ?? [53.4285, 14.5528]);
  const [nearest, setNearest] = useState<{ name: string; walkMinutes: number; meters: number } | null>(null);
  const [loadingNearest, setLoadingNearest] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoadingNearest(true);
      try {
        const res = await fetch(`/api/zditm/nearest-stop?lat=${selected[0]}&lon=${selected[1]}`, {
          signal: controller.signal,
        });
        if (res.ok && !controller.signal.aborted) {
          const payload = (await res.json()) as {
            nearest: { name: string; walkMinutes: number; meters: number } | null;
          };
          setNearest(payload.nearest ?? null);
        }
      } catch {
        // Ignoruj anulowane
      } finally {
        if (!controller.signal.aborted) setLoadingNearest(false);
      }
    }, 180);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [selected]);

  useEffect(() => {
    let active = true;
    let rafId: number | null = null;
    const startCoord = initialCoord ?? [53.4285, 14.5528];

    async function initMap() {
      const L = await import("leaflet");
      if (!active || !containerRef.current || mapRef.current) return;

      const map = L.map(containerRef.current, {
        center: startCoord,
        zoom: 14,
        zoomControl: false,
        minZoom: 10,
        maxZoom: 19,
      });
      L.control.zoom({ position: "topright" }).addTo(map);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "© OpenStreetMap contributors",
      }).addTo(map);

      const pinIcon = L.divIcon({
        className: "",
        html: `<div style="width:28px;height:28px;border-radius:999px;background:#10B981;border:3px solid #ffffff;box-shadow:0 4px 14px rgba(0,0,0,0.45);"></div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });

      const marker = L.marker(startCoord, { icon: pinIcon, draggable: true }).addTo(map);
      marker.on("dragend", () => {
        const pos = marker.getLatLng();
        setSelected([pos.lat, pos.lng]);
      });

      map.on("click", (e) => {
        marker.setLatLng(e.latlng);
        setSelected([e.latlng.lat, e.latlng.lng]);
      });

      mapRef.current = map;
      markerRef.current = marker;
      rafId = requestAnimationFrame(() => {
        if (active && mapRef.current === map) map.invalidateSize();
      });
    }

    void initMap();
    return () => {
      active = false;
      if (rafId !== null) cancelAnimationFrame(rafId);
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleConfirm = () => {
    const label = nearest ? `Okolice: ${nearest.name}` : `Punkt na mapie (${selected[0].toFixed(4)}, ${selected[1].toFixed(4)})`;
    const subtitle = nearest
      ? `ok. ${nearest.walkMinutes} min pieszo (${nearest.meters} m) od przystanku ${nearest.name}`
      : `${selected[0].toFixed(5)}, ${selected[1].toFixed(5)}`;
    onConfirm({
      label,
      subtitle,
      latitude: selected[0],
      longitude: selected[1],
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex h-[82dvh] max-h-[82dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex items-center gap-2">
            <MapPin className="size-4 text-[var(--accent)]" strokeWidth={2} />
            <h2 className="text-sm font-bold text-[var(--text-primary)]">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij wybór punktu"
            className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="size-4" strokeWidth={2} />
          </button>
        </div>

        <div className="relative min-h-0 flex-1 bg-[var(--bg-elevated)]">
          <div ref={containerRef} className="h-full w-full" />
          <div className="pointer-events-none absolute top-3 left-3 z-10 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)]/90 px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] backdrop-blur-xs">
            Kliknij na mapie lub przeciągnij znacznik
          </div>
        </div>

        <div className="flex flex-col gap-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5 pb-[max(0.9rem,env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 text-xs">
            {loadingNearest ? (
              <p className="text-[var(--text-secondary)]">Sprawdzam najbliższy przystanek…</p>
            ) : nearest ? (
              <>
                <p className="truncate font-semibold text-[var(--text-primary)]">
                  Najbliżej: {nearest.name}
                </p>
                <p className="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--text-secondary)] tabular-nums">
                  <Navigation className="size-3 text-[var(--accent)]" strokeWidth={2} />
                  <span>
                    ok. {nearest.walkMinutes} min pieszo ({nearest.meters} m)
                  </span>
                </p>
              </>
            ) : (
              <p className="text-[var(--text-secondary)] tabular-nums">
                {selected[0].toFixed(5)}, {selected[1].toFixed(5)}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleConfirm}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-bold text-white transition hover:bg-[var(--accent-hover)]"
          >
            <Check className="size-4" strokeWidth={2.2} />
            <span>Wybierz punkt</span>
          </button>
        </div>
      </div>
    </div>
  );
}
