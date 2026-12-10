"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { LayerGroup, Map as LeafletMap } from "leaflet";

import { escapeHtml } from "@/lib/format";

export type StopPlatformInfo = {
  externalId: string;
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
      const hasTram = platform.lines.some((l) => l.mode === "TRAM");
      const hasBus = platform.lines.some((l) => l.mode !== "TRAM");
      const accent = isHighlighted
        ? "#14211d"
        : hasTram && !hasBus
          ? "#2563eb"
          : "#1f7a5a";

      const shortCode = platform.externalId.slice(-2);
      const safeId = escapeHtml(platform.externalId);
      const safeName = escapeHtml(platform.name);
      const linesBadges = platform.lines.length
        ? platform.lines
            .slice(0, 10)
            .map(
              (l) =>
                `<span style="display:inline-block;padding:1px 5px;border-radius:4px;margin:1px 2px 1px 0;font-weight:700;font-size:10px;background:${
                  l.mode === "TRAM" ? "#dbeafe;color:#1e40af" : "#dcfce7;color:#166534"
                };">${escapeHtml(l.line)}</span>`,
            )
            .join("")
        : `<span style="color:#64748b;font-size:10px;">tylko dla wysiadających / techniczny</span>`;
      const dirs = platform.headsigns.length
        ? `<div style="margin-top:3px;font-size:10px;color:#475569;">→ ${escapeHtml(platform.headsigns.slice(0, 3).join(", "))}</div>`
        : "";

      L.marker([platform.lat, platform.lon], {
        zIndexOffset: isHighlighted ? 600 : 300,
        icon: L.divIcon({
          className: "",
          html: `<div style="display:flex;align-items:center;justify-content:center;width:${isHighlighted ? 34 : 28}px;height:${isHighlighted ? 34 : 28}px;border-radius:999px;background:${accent};color:#fff;font-weight:800;font-size:${isHighlighted ? 11 : 10}px;border:${isHighlighted ? "3px solid #4ade80" : "2.5px solid #fff"};box-shadow:0 4px 12px rgba(20,33,29,0.34);cursor:pointer;">${escapeHtml(shortCode)}</div>`,
          iconSize: [isHighlighted ? 34 : 28, isHighlighted ? 34 : 28],
          iconAnchor: [isHighlighted ? 17 : 14, isHighlighted ? 17 : 14],
        }),
      })
        .bindTooltip(
          `<div style="min-width:150px;max-width:230px;white-space:normal;">
            <div style="font-weight:800;font-size:12px;color:#14211d;">${safeName} · stan. ${safeId}${isHighlighted ? " (wybrany)" : ""}</div>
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
    <div className="rounded-3xl border border-[#dce3de] bg-white p-4 shadow-[0_10px_30px_rgba(20,33,29,0.05)]">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-[#14211d]">
            {platforms.length > 1 ? `Stanowiska: ${stopName} (${platforms.length})` : `Lokalizacja: ${stopName}`}
          </h2>
          <p className="text-[11px] text-[#65736c]">
            {platforms.length > 1
              ? "Najedź lub kliknij słupek, żeby sprawdzić linie i przełączyć stanowisko."
              : "Położenie tego słupka przystankowego na mapie."}
          </p>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-[#dce3de] bg-[#eef3f0]">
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
              className={`rounded-xl border px-2.5 py-1.5 text-[11px] font-bold transition ${
                scope === "all"
                  ? "border-[#29725a] bg-[#29725a] text-white"
                  : "border-[#dce3de] bg-[#f8faf9] text-[#1f5c48] hover:border-[#29725a] hover:bg-[#edf6f1]"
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
                    ? "border-[#14211d] bg-[#14211d] font-bold text-white"
                    : "border-[#dce3de] bg-[#f8faf9] text-[#2d3e37] hover:border-[#29725a] hover:bg-[#edf6f1]"
                }`}
              >
                <span className="font-bold">stan. {platform.externalId}</span>
                {previewLines && (
                  <span className={isSelected ? "ml-1.5 text-[#a7e0c6]" : "ml-1.5 text-[#5b6c65]"}>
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
