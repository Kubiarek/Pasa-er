"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { LayerGroup, Map as LeafletMap } from "leaflet";

import { escapeHtml } from "@/lib/format";
import { formatStopPlatformLabel, isRailStopId, parseRailHeadsign } from "@/lib/rail/config";

export type StopPlatformInfo = {
  externalId: string;
  platformCode?: string | null;
  name: string;
  lat: number;
  lon: number;
  isCurrent: boolean;
  lines: { line: string; mode: string }[];
  headsigns: string[];
};

export function StopPlatformsMap({
  stopName,
  platforms,
  scope = "single",
  onSelectAll,
  onSelectPlatform,
}: {
  stopName: string;
  platforms: StopPlatformInfo[];
  scope?: "all" | "single";
  onSelectAll?: () => void;
  onSelectPlatform?: (externalId: string) => void;
}) {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const layerRef = useRef<{ L: typeof import("leaflet"); markers: LayerGroup } | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    let rafId: number | null = null;
    async function initMap() {
      const L = await import("leaflet");
      if (!active || !containerRef.current || mapRef.current) return;

      const current = platforms.find((p) => p.isCurrent) ?? platforms[0];
      const map = L.map(containerRef.current, {
        center: current ? [current.lat, current.lon] : [53.4285, 14.5528],
        zoom: 17,
        zoomControl: false,
        minZoom: 13,
        maxZoom: 19,
      });
      L.control.zoom({ position: "topright" }).addTo(map);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "© OpenStreetMap contributors",
      }).addTo(map);

      mapRef.current = map;
      layerRef.current = { L, markers: L.layerGroup().addTo(map) };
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
      layerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ready || !mapRef.current || !layerRef.current || platforms.length === 0) return;
    const { L, markers } = layerRef.current;
    markers.clearLayers();

    const pts: [number, number][] = [];

    for (const platform of platforms) {
      pts.push([platform.lat, platform.lon]);
      const isHighlighted = scope === "single" && platform.isCurrent;
      const isRail = isRailStopId(platform.externalId);
      const hasTram = platform.lines.some((l) => l.mode === "TRAM");
      const hasBus = platform.lines.some((l) => l.mode !== "TRAM" && l.mode !== "TRAIN");
      const accent = isHighlighted
        ? "#111827"
        : isRail
          ? "#EA580C"
          : hasTram && !hasBus
            ? "#2563EB"
            : "#059669";

      const platLabel = formatStopPlatformLabel(platform.externalId, platform.platformCode);
      const shortCode = isRail
        ? platform.platformCode
          ? `P${platform.platformCode.split(/\s+/)[0]}`
          : "PKP"
        : platform.externalId.slice(-2);
      const safePlatLabel = escapeHtml(platLabel ?? "stacja kolejowa");
      const safeName = escapeHtml(platform.name);
      const linesBadges = platform.lines.length
        ? platform.lines
            .slice(0, 10)
            .map(
              (l) =>
                `<span style="display:inline-block;padding:1px 5px;border-radius:4px;margin:1px 2px 1px 0;font-weight:700;font-size:10px;background:${
                  l.mode === "TRAIN"
                    ? "#ffedd5;color:#9a3412"
                    : l.mode === "TRAM"
                      ? "#dbeafe;color:#1e40af"
                      : "#d1fae5;color:#065f46"
                };">${escapeHtml(l.line)}</span>`,
            )
            .join("")
        : `<span style="color:#64748b;font-size:10px;">tylko dla wysiadających / techniczny</span>`;
      const cleanHeadsigns = isRail
        ? [...new Set(platform.headsigns.map((h) => parseRailHeadsign(h).destination))]
        : platform.headsigns;
      const dirs = cleanHeadsigns.length
        ? `<div style="margin-top:3px;font-size:10px;color:#475569;">→ ${escapeHtml(cleanHeadsigns.slice(0, 3).join(", "))}</div>`
        : "";

      L.marker([platform.lat, platform.lon], {
        zIndexOffset: isHighlighted ? 600 : 300,
        icon: L.divIcon({
          className: "",
          html: `<div style="display:flex;align-items:center;justify-content:center;width:${isHighlighted ? 34 : 28}px;height:${isHighlighted ? 34 : 28}px;border-radius:999px;background:${accent};color:#fff;font-weight:800;font-size:${isHighlighted ? 11 : 10}px;border:${isHighlighted ? "3px solid #34d399" : "2px solid #fff"};box-shadow:0 3px 10px rgba(0,0,0,0.4);cursor:pointer;">${escapeHtml(shortCode)}</div>`,
          iconSize: [isHighlighted ? 34 : 28, isHighlighted ? 34 : 28],
          iconAnchor: [isHighlighted ? 17 : 14, isHighlighted ? 17 : 14],
        }),
      })
        .bindTooltip(
          `<div style="min-width:150px;max-width:230px;white-space:normal;">
            <div style="font-weight:800;font-size:12px;color:#111827;">${safeName} · ${safePlatLabel}${isHighlighted ? " (wybrany)" : ""}</div>
            <div style="margin-top:4px;">${linesBadges}</div>
            ${dirs}
          </div>`,
          { direction: "top", offset: [0, -14] },
        )
        .on("click", () => {
          if (onSelectPlatform) {
            onSelectPlatform(platform.externalId);
          } else {
            router.replace(`/przystanek/${encodeURIComponent(platform.externalId)}`);
          }
        })
        .addTo(markers);
    }

    if (pts.length === 1) {
      mapRef.current.setView(pts[0], 17);
    } else if (pts.length > 1) {
      const bounds = L.latLngBounds(pts);
      if (bounds.isValid()) {
        mapRef.current.fitBounds(bounds, { padding: [36, 36], maxZoom: 17 });
      }
    }
    const currentMap = mapRef.current;
    const rafId = requestAnimationFrame(() => {
      if (mapRef.current === currentMap) currentMap?.invalidateSize();
    });
    return () => cancelAnimationFrame(rafId);
  }, [onSelectPlatform, platforms, ready, router, scope]);

  if (platforms.length === 0) return null;

  return (
    <div className="rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-4">
      <div className="mb-3">
        <h2 className="text-sm font-bold text-foreground">
          {platforms.length > 1 ? `Stanowiska: ${stopName} (${platforms.length})` : `Lokalizacja: ${stopName}`}
        </h2>
        <p className="text-[11px] text-(--text-secondary)">
          {platforms.length > 1
            ? "Kliknij słupek na mapie lub poniżej, żeby przełączyć stanowisko."
            : "Położenie tego słupka przystankowego na mapie."}
        </p>
      </div>

      <div className="overflow-hidden rounded-xl border border-(--border-subtle) bg-(--bg-elevated)">
        <div
          ref={containerRef}
          className="h-60 w-full sm:h-72"
          aria-label={`Mapa stanowisk przystanku ${stopName}`}
        />
      </div>

      {platforms.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {onSelectAll && (
            <button
              type="button"
              onClick={onSelectAll}
              className={`rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                scope === "all"
                  ? "border-(--accent) bg-(--accent) text-white"
                  : "border-(--border-subtle) bg-(--bg-elevated) text-foreground hover:border-(--accent-border)"
              }`}
            >
              Wszystkie ({platforms.length})
            </button>
          )}
          {platforms.map((platform) => {
            const previewLines = platform.lines.slice(0, 5).map((l) => l.line).join(", ");
            const extraCount = platform.lines.length > 5 ? ` +${platform.lines.length - 5}` : "";
            const isSelected = scope === "single" && platform.isCurrent;
            return (
              <Link
                key={platform.externalId}
                href={`/przystanek/${encodeURIComponent(platform.externalId)}`}
                replace
                onClick={(e) => {
                  if (onSelectPlatform) {
                    e.preventDefault();
                    onSelectPlatform(platform.externalId);
                  }
                }}
                className={`rounded-xl border px-2.5 py-1.5 text-[11px] transition ${
                  isSelected
                    ? "border-foreground bg-foreground font-bold text-background"
                    : "border-(--border-subtle) bg-(--bg-elevated) text-foreground hover:border-(--accent-border)"
                }`}
              >
                <span className="font-bold tabular-nums">
                  {formatStopPlatformLabel(platform.externalId, platform.platformCode) ?? "stacja"}
                </span>
                {previewLines && (
                  <span className={isSelected ? "ml-1.5 opacity-80" : "ml-1.5 text-(--text-secondary)"}>
                    {previewLines}
                    {extraCount}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
