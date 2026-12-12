"use client";

import { useEffect, useRef, useState } from "react";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { Info, Loader2, RefreshCw } from "lucide-react";

import { escapeHtml } from "@/lib/format";
import { lineColorHex } from "@/lib/line-style";

export type RailStationSummary = {
  name: string;
  primaryStopId: string;
  lat: number;
  lon: number;
  platformsCount: number;
};

type EstimatedTrain = {
  tripId: string;
  line: string;
  headsign: string | null;
  lat: number;
  lon: number;
  bearing: number | null;
  previousStop: string;
  nextStop: string;
  nextArrivalTime: string;
  delayMinutes: number | null;
  status: "running" | "boarding";
};

type RailLiveResponse = {
  trains: EstimatedTrain[];
  corridors: [number, number][][];
  nextTrain?: {
    line: string;
    headsign: string | null;
    station: string;
    departureTime: string;
  } | null;
  clockTime?: string;
  realtimeAvailable?: boolean;
  fetchedAt?: string;
};

export function RailMap({
  stations,
  onSelectStation,
}: {
  stations: RailStationSummary[];
  onSelectStation: (station: RailStationSummary) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const layersRef = useRef<{
    L: typeof import("leaflet");
    corridors: LayerGroup;
    stations: LayerGroup;
    trains: LayerGroup;
  } | null>(null);

  const [ready, setReady] = useState(false);
  const [operatorFilter, setOperatorFilter] = useState<"all" | "pr" | "ic">("all");
  const [liveData, setLiveData] = useState<RailLiveResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function init() {
      const L = await import("leaflet");
      if (!active || !containerRef.current || mapRef.current) return;

      const map = L.map(containerRef.current, {
        center: [53.44, 14.9],
        zoom: 9,
        minZoom: 7,
        maxZoom: 16,
        zoomControl: false,
      });
      L.control.zoom({ position: "topright" }).addTo(map);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "© OpenStreetMap contributors",
      }).addTo(map);

      mapRef.current = map;
      layersRef.current = {
        L,
        corridors: L.layerGroup().addTo(map),
        stations: L.layerGroup().addTo(map),
        trains: L.layerGroup().addTo(map),
      };
      requestAnimationFrame(() => {
        if (active && mapRef.current === map) map.invalidateSize();
      });
      setReady(true);
    }
    void init();
    return () => {
      active = false;
      mapRef.current?.remove();
      mapRef.current = null;
      layersRef.current = null;
    };
  }, []);

  const fetchLive = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/rail/live", { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as RailLiveResponse;
        setLiveData(json);
      }
    } catch {
      // Ignoruj chwilowy błąd sieci
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    async function poll() {
      try {
        const res = await fetch("/api/rail/live", { cache: "no-store" });
        if (active && res.ok) {
          const json = (await res.json()) as RailLiveResponse;
          setLiveData(json);
        }
      } catch {
        // Ignoruj chwilowy błąd sieci
      } finally {
        if (active) setLoading(false);
      }
    }
    void poll();
    const timer = window.setInterval(() => void poll(), 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  // Rysuj korytarze torów i stacje
  useEffect(() => {
    if (!ready || !layersRef.current) return;
    const { L, corridors, stations: stationsLayer } = layersRef.current;
    corridors.clearLayers();
    stationsLayer.clearLayers();

    for (const poly of liveData?.corridors ?? []) {
      L.polyline(poly, {
        color: "#EA580C",
        weight: 2.5,
        opacity: 0.5,
      }).addTo(corridors);
    }

    for (const st of stations) {
      const isMajor =
        /^(Szczecin Główny|Szczecin Dąbie|Stargard|Goleniów|Nowogard|Gryfino|Świnoujście|Kołobrzeg|Koszalin|Choszczno)$/i.test(
          st.name,
        );
      L.circleMarker([st.lat, st.lon], {
        radius: isMajor ? 5.5 : 3.5,
        color: "#0B0D10",
        weight: isMajor ? 2 : 1.5,
        fillColor: isMajor ? "#F97316" : "#FFFFFF",
        fillOpacity: 1,
      })
        .bindTooltip(`<strong>${escapeHtml(st.name)}</strong><br/>Kliknij, aby zobaczyć tablicę dworca`, {
          direction: "top",
          offset: [0, -6],
        })
        .on("click", () => onSelectStation(st))
        .addTo(stationsLayer);
    }
  }, [liveData?.corridors, onSelectStation, ready, stations]);

  // Rysuj aktywne pociągi
  const filteredTrains = (liveData?.trains ?? []).filter((t) => {
    const isIc = /^(IC|TLK|EIC|EIP|EC)\b/i.test(t.line);
    if (operatorFilter === "ic") return isIc;
    if (operatorFilter === "pr") return !isIc;
    return true;
  });

  useEffect(() => {
    if (!ready || !layersRef.current) return;
    const { L, trains } = layersRef.current;
    trains.clearLayers();

    for (const train of filteredTrains) {
      const color = lineColorHex(train.line, "TRAIN", false);
      const delayBadge =
        train.delayMinutes === null
          ? "rozkładowo"
          : train.delayMinutes > 0
            ? `+${train.delayMinutes} min`
            : train.delayMinutes < 0
              ? `${train.delayMinutes} min`
              : "na czas";
      const safeLine = escapeHtml(train.line);
      const safeHeadsign = escapeHtml(train.headsign ?? train.nextStop);
      const safeNext = escapeHtml(train.nextStop);

      L.marker([train.lat, train.lon], {
        zIndexOffset: 700,
        icon: L.divIcon({
          className: "",
          html: `<div style="display:flex;align-items:center;justify-content:center;padding:2px 6px;border-radius:8px;background:${color};color:#fff;font-weight:800;font-size:10px;border:2px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.45);white-space:nowrap;">${safeLine}</div>`,
          iconSize: [38, 22],
          iconAnchor: [19, 11],
        }),
      })
        .bindTooltip(
          `<div style="min-width:150px;">
            <div style="font-weight:800;font-size:12px;">${safeLine} → ${safeHeadsign}</div>
            <div style="font-size:11px;margin-top:2px;">Następna stacja: <strong>${safeNext}</strong> (${escapeHtml(train.nextArrivalTime)})</div>
            <div style="font-size:11px;margin-top:2px;color:${(train.delayMinutes ?? 0) >= 5 ? "#dc2626" : "#059669"};font-weight:700;">${escapeHtml(delayBadge)}</div>
          </div>`,
          { direction: "top", offset: [0, -12] },
        )
        .addTo(trains);
    }
  }, [filteredTrains, ready]);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-xl border border-(--border-subtle) bg-(--bg-card) p-1 text-xs font-semibold">
          {(
            [
              { id: "all", label: `Wszystkie (${liveData?.trains.length ?? 0})` },
              { id: "pr", label: "Polregio / SKM" },
              { id: "ic", label: "PKP Intercity" },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setOperatorFilter(f.id)}
              className={`rounded-lg px-2.5 py-1 transition ${
                operatorFilter === f.id
                  ? "bg-[#EA580C] text-white"
                  : "text-(--text-secondary) hover:text-foreground"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void fetchLive()}
          className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-(--border-subtle) bg-(--bg-card) px-2.5 text-xs font-semibold text-(--text-secondary) hover:border-(--border-strong) hover:text-foreground disabled:opacity-50"
        >
          {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          <span>Aktualizuj</span>
        </button>
      </div>

      <div className="relative overflow-hidden rounded-2xl border border-(--border-subtle) bg-(--bg-card)">
        <div
          ref={containerRef}
          className="h-[62dvh] min-h-96 w-full"
          aria-label="Mapa pociągów województwa zachodniopomorskiego"
        />
        <div className="pointer-events-none absolute top-3 left-3 right-14 z-400 flex flex-wrap gap-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-(--border-subtle) bg-(--bg-card)/92 px-2.5 py-1 text-[11px] font-semibold text-foreground shadow-sm">
            <span
              className={`size-2 shrink-0 rounded-full ${filteredTrains.length > 0 ? "bg-[#EA580C]" : "bg-(--text-muted)"}`}
            />
            {filteredTrains.length > 0 ? (
              <span>{filteredTrains.length} aktywnych pociągów w regionie</span>
            ) : liveData?.nextTrain ? (
              <span>
                Przerwa w ruchu ({liveData.clockTime ?? "teraz"}) · następny:{" "}
                <strong>{liveData.nextTrain.line}</strong> o {liveData.nextTrain.departureTime} (
                {liveData.nextTrain.station})
              </span>
            ) : (
              <span>Brak pociągów na trasie w tej chwili</span>
            )}
          </span>
        </div>
      </div>

      <p className="flex items-start gap-1.5 px-1 text-[11px] text-(--text-muted)">
        <Info className="mt-0.5 size-3.5 shrink-0" strokeWidth={2} />
        <span>
          Pozycje pociągów wyznaczane są z bieżącego rozkładu PKP PLK i rzeczywistych opóźnień GTFS-RT (odświeżane co
          30 s). Kliknij stację na mapie, aby otworzyć tablicę odjazdów dworca.
        </span>
      </p>
    </div>
  );
}
