"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { Bus, ChevronRight, Info, Loader2, RefreshCw, TrainFront, X } from "lucide-react";

import { escapeHtml } from "@/lib/format";
import { lineColorHex, lineSolidBadgeClass } from "@/lib/line-style";
import { triggerHaptic } from "@/lib/native-bridge";
import { formatStopPlatformLabel } from "@/lib/rail/config";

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
  carrier: string;
  isReplacementBus: boolean;
  lat: number;
  lon: number;
  bearing: number | null;
  previousStop: string;
  nextStop: string;
  nextArrivalTime: string;
  delayMinutes: number | null;
  status: "running" | "boarding";
  snappedToTrack?: boolean;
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

type RailTripDetail = {
  tripId: string;
  line: string;
  routeLongName: string | null;
  headsign: string | null;
  carrier: string;
  isReplacementBus: boolean;
  realtimeAvailable: boolean;
  track: [number, number][];
  nextStopIndex: number;
  stops: {
    sequence: number;
    stopId: string;
    name: string;
    lat: number;
    lon: number;
    platformCode?: string | null;
    scheduledTime: string;
    actualTime: string;
    delayMinutes: number | null;
    cancelled: boolean;
    passed: boolean;
    isNext: boolean;
  }[];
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
    selectedRoute: LayerGroup;
    stations: LayerGroup;
    trains: LayerGroup;
  } | null>(null);

  const [ready, setReady] = useState(false);
  const [operatorFilter, setOperatorFilter] = useState<"all" | "pr" | "ic">("all");
  const [liveData, setLiveData] = useState<RailLiveResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // Kliknięty pociąg -> rysowanie pełnej trasy torów + panel szczegółów i przystanków (jak autobusy na /na-zywo!)
  const [selectedTrainId, setSelectedTrainId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<RailTripDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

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
        selectedRoute: L.layerGroup().addTo(map),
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

  // Załaduj pełną trasę i stacje klikniętego pociągu
  useEffect(() => {
    if (!selectedTrainId) return;
    let active = true;
    async function loadDetail() {
      setLoadingDetail(true);
      try {
        const res = await fetch(`/api/rail/trips/${encodeURIComponent(selectedTrainId!)}`, { cache: "no-store" });
        if (active && res.ok) {
          const json = (await res.json()) as RailTripDetail;
          setSelectedDetail(json);
        }
      } catch {
        // Ignoruj
      } finally {
        if (active) setLoadingDetail(false);
      }
    }
    void loadDetail();
    return () => {
      active = false;
    };
  }, [selectedTrainId]);

  // Rysuj korytarze torów i stacje regionu
  useEffect(() => {
    if (!ready || !layersRef.current) return;
    const { L, corridors, stations: stationsLayer } = layersRef.current;
    corridors.clearLayers();
    stationsLayer.clearLayers();

    for (const poly of liveData?.corridors ?? []) {
      L.polyline(poly, {
        color: "#EA580C",
        weight: 2.5,
        opacity: selectedDetail ? 0.22 : 0.5,
      }).addTo(corridors);
    }

    for (const st of stations) {
      const isMajor =
        /^(Szczecin Główny|Szczecin Dąbie|Stargard|Goleniów|Nowogard|Gryfino|Świnoujście|Kołobrzeg|Koszalin|Choszczno)$/i.test(
          st.name,
        );
      L.circleMarker([st.lat, st.lon], {
        radius: isMajor ? 5.5 : 3.2,
        color: "#0B0D10",
        weight: isMajor ? 2 : 1.3,
        fillColor: isMajor ? "#F97316" : "#FFFFFF",
        fillOpacity: selectedDetail ? 0.45 : 1,
      })
        .bindTooltip(`<strong>${escapeHtml(st.name)}</strong><br/>Kliknij, aby zobaczyć tablicę dworca`, {
          direction: "top",
          offset: [0, -6],
        })
        .on("click", () => onSelectStation(st))
        .addTo(stationsLayer);
    }
  }, [liveData?.corridors, onSelectStation, ready, selectedDetail, stations]);

  // Podświetl pełną zakrzywioną trasę i stacje wybranego pociągu
  useEffect(() => {
    if (!ready || !layersRef.current || !mapRef.current) return;
    const { L, selectedRoute } = layersRef.current;
    selectedRoute.clearLayers();
    if (!selectedDetail) return;

    const color = lineColorHex(selectedDetail.line, "TRAIN", false);
    if (selectedDetail.track.length >= 2) {
      L.polyline(selectedDetail.track, {
        color: "#FFFFFF",
        weight: 7,
        opacity: 0.9,
      }).addTo(selectedRoute);
      const mainLine = L.polyline(selectedDetail.track, {
        color,
        weight: 4.5,
        opacity: 1,
      }).addTo(selectedRoute);
      mapRef.current.fitBounds(mainLine.getBounds(), { padding: [36, 36], maxZoom: 12 });
    }

    for (const st of selectedDetail.stops) {
      L.circleMarker([st.lat, st.lon], {
        radius: st.isNext ? 7 : 4.5,
        color: st.isNext ? "#FFFFFF" : "#0B0D10",
        weight: st.isNext ? 2.5 : 1.5,
        fillColor: st.passed ? "#6B7280" : st.isNext ? "#10B981" : color,
        fillOpacity: st.passed ? 0.7 : 1,
      })
        .bindTooltip(
          `<strong>${escapeHtml(st.name)}</strong> · ${escapeHtml(st.actualTime)}${st.isNext ? " (następna)" : ""}`,
          { direction: "top", offset: [0, -7] },
        )
        .addTo(selectedRoute);
    }
  }, [ready, selectedDetail]);

  const filteredTrains = useMemo(
    () =>
      (liveData?.trains ?? []).filter((t) => {
        const isIc = /^(IC|TLK|EIC|EIP|EC)\b/i.test(t.line);
        if (operatorFilter === "ic") return isIc;
        if (operatorFilter === "pr") return !isIc;
        return true;
      }),
    [liveData?.trains, operatorFilter],
  );

  // Rysuj aktywne pociągi (klikalne -> otwierają trasę i szczegóły!)
  useEffect(() => {
    if (!ready || !layersRef.current) return;
    const { L, trains } = layersRef.current;
    trains.clearLayers();

    for (const train of filteredTrains) {
      const color = train.isReplacementBus ? "#6366F1" : lineColorHex(train.line, "TRAIN", false);
      const isSelected = train.tripId === selectedTrainId;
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
        zIndexOffset: isSelected ? 1000 : 700,
        icon: L.divIcon({
          className: "",
          html: `<div style="display:flex;align-items:center;justify-content:center;padding:2px 7px;border-radius:8px;background:${color};color:#fff;font-weight:800;font-size:10px;border:${isSelected ? "3px solid #10B981" : "2px solid #fff"};box-shadow:0 3px 10px rgba(0,0,0,0.45);white-space:nowrap;transform:${isSelected ? "scale(1.12)" : "scale(1)"};">${safeLine}</div>`,
          iconSize: [44, 24],
          iconAnchor: [22, 12],
        }),
      })
        .bindTooltip(
          `<div style="min-width:160px;">
            <div style="font-weight:800;font-size:12px;">${safeLine} → ${safeHeadsign}</div>
            <div style="font-size:10px;opacity:0.75;">${escapeHtml(train.carrier)}</div>
            <div style="font-size:11px;margin-top:2px;">Następna: <strong>${safeNext}</strong> (${escapeHtml(train.nextArrivalTime)})</div>
            <div style="font-size:11px;margin-top:2px;color:${(train.delayMinutes ?? 0) >= 5 ? "#dc2626" : "#059669"};font-weight:700;">${escapeHtml(delayBadge)} · kliknij szczegóły</div>
          </div>`,
          { direction: "top", offset: [0, -12] },
        )
        .on("click", () => {
          triggerHaptic("selection");
          setSelectedTrainId(train.tripId);
        })
        .addTo(trains);
    }
  }, [filteredTrains, ready, selectedTrainId]);

  const handleCloseDetail = () => {
    setSelectedTrainId(null);
    setSelectedDetail(null);
  };

  const selectedTrainMeta = filteredTrains.find((t) => t.tripId === selectedTrainId) ?? null;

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

      <div className={selectedTrainId ? "grid gap-3 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start" : ""}>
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
                <span>{filteredTrains.length} aktywnych kursów kolejowych w regionie</span>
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

        {/* Panel szczegółów klikniętego pociągu (analogiczny do panelu pojazdu na /na-zywo!) */}
        {selectedTrainId && (
          <aside className="flex max-h-[62dvh] flex-col overflow-hidden rounded-2xl border border-(--border-strong) bg-(--bg-card)">
            <div className="flex items-start justify-between gap-2 border-b border-(--border-subtle) bg-(--bg-elevated) px-3.5 py-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded-md px-2 py-0.5 text-xs font-bold ${lineSolidBadgeClass(
                      selectedDetail?.line ?? selectedTrainMeta?.line ?? "REG",
                      "TRAIN",
                    )}`}
                  >
                    {selectedDetail?.line ?? selectedTrainMeta?.line ?? "…"}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md border border-(--border-subtle) bg-(--bg-card) px-1.5 py-0.5 text-[10px] font-semibold text-(--text-secondary)">
                    {selectedDetail?.isReplacementBus || selectedTrainMeta?.isReplacementBus ? (
                      <Bus className="size-3 text-[#818CF8]" />
                    ) : (
                      <TrainFront className="size-3 text-[#FB923C]" />
                    )}
                    <span>{selectedDetail?.carrier ?? selectedTrainMeta?.carrier ?? "Kolej"}</span>
                  </span>
                </div>
                <h3 className="mt-1 truncate text-sm font-bold text-foreground">
                  {selectedDetail?.headsign ?? selectedTrainMeta?.headsign ?? "Pociąg pasażerski"}
                </h3>
                {selectedTrainMeta && (
                  <p className="mt-0.5 text-[11px] text-(--text-secondary) tabular-nums">
                    {selectedTrainMeta.status === "boarding" ? "Na stacji:" : "Odcinek:"}{" "}
                    <strong className="text-foreground">{selectedTrainMeta.previousStop}</strong> →{" "}
                    <strong className="text-foreground">{selectedTrainMeta.nextStop}</strong>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={handleCloseDetail}
                aria-label="Zamknij szczegóły pociągu"
                className="rounded-lg p-1 text-(--text-secondary) hover:bg-(--bg-hover) hover:text-foreground"
              >
                <X className="size-4" strokeWidth={2} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {loadingDetail && !selectedDetail ? (
                <p className="flex items-center gap-2 py-6 text-xs text-(--text-secondary)">
                  <Loader2 className="size-4 animate-spin" />
                  <span>Ładuję trasę i stacje pociągu…</span>
                </p>
              ) : !selectedDetail ? (
                <p className="py-4 text-xs text-(--text-secondary)">Nie udało się wczytać rozkładu tego kursu.</p>
              ) : (
                <ol className="space-y-1">
                  {selectedDetail.stops.map((st) => {
                    const matchedSummary = stations.find((s) => s.name.toLowerCase() === st.name.toLowerCase());
                    const plat = formatStopPlatformLabel(st.stopId, st.platformCode);
                    return (
                      <li key={`${st.sequence}-${st.stopId}`}>
                        <button
                          type="button"
                          onClick={() => {
                            if (matchedSummary) {
                              triggerHaptic("selection");
                              onSelectStation(matchedSummary);
                            }
                          }}
                          className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                            st.isNext
                              ? "border border-(--accent-border) bg-(--accent-soft)"
                              : st.passed
                                ? "opacity-55 hover:bg-(--bg-elevated)"
                                : "hover:bg-(--bg-elevated)"
                          }`}
                        >
                          <span
                            className={`size-2.5 shrink-0 rounded-full ${
                              st.cancelled
                                ? "bg-[#EF4444]"
                                : st.isNext
                                  ? "bg-(--accent)"
                                  : st.passed
                                    ? "bg-(--text-muted)"
                                    : "bg-[#EA580C]"
                            }`}
                          />
                          <span className="w-11 shrink-0 font-bold text-foreground tabular-nums">
                            {st.actualTime}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p
                              className={`truncate font-semibold ${
                                st.cancelled ? "text-(--danger-text) line-through" : "text-foreground"
                              }`}
                            >
                              {st.name}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-(--text-secondary)">
                              {plat && <span className="font-mono">{plat}</span>}
                              {st.delayMinutes !== null && st.delayMinutes > 0 && (
                                <span className="font-bold text-(--danger-text)">+{st.delayMinutes} min</span>
                              )}
                              {st.isNext && <span className="font-bold text-(--accent-text)">Następna stacja</span>}
                            </div>
                          </div>
                          {matchedSummary && <ChevronRight className="size-3.5 shrink-0 text-(--text-muted)" />}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </aside>
        )}
      </div>

      <p className="flex items-start gap-1.5 px-1 text-[11px] text-(--text-muted)">
        <Info className="mt-0.5 size-3.5 shrink-0" strokeWidth={2} />
        <span>
          PKP PLK nie udostępnia publicznego GPS pociągów — pozycje wyznaczane są dokładnie po przebiegu torów na bazie
          rozkładu i rzeczywistych opóźnień GTFS-RT (odświeżane co 30 s). Kliknij pociąg, aby zobaczyć pełną trasę i
          stacje, lub kliknij dworzec, aby otworzyć tablicę odjazdów.
        </span>
      </p>
    </div>
  );
}
