"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import { Bus, ChevronRight, Clock, Globe, Info, Loader2, LocateFixed, RefreshCw, TrainFront, X } from "lucide-react";

import { escapeHtml } from "@/lib/format";
import { triggerHaptic } from "@/lib/native-bridge";
import { formatStopPlatformLabel, type RailCategory } from "@/lib/rail/config";
import { sanitizeCssHexColor } from "@/lib/security";
import { useMapUserLocation } from "@/lib/use-map-user-location";

export type RailStationSummary = {
  name: string;
  primaryStopId: string;
  lat: number;
  lon: number;
  platformsCount: number;
};

type RailCorridor = {
  points: [number, number][];
  isCrossBorderDe: boolean;
  isReplacementBus?: boolean;
};

type EstimatedTrain = {
  tripId: string;
  serviceDate?: string;
  line: string;
  routeLongName: string | null;
  headsign: string | null;
  destination: string;
  trainName: string | null;
  trainCode: string | null;
  carrier: string;
  category: RailCategory;
  colorHex: string;
  isReplacementBus: boolean;
  isCrossBorderDe: boolean;
  lat: number;
  lon: number;
  bearing: number | null;
  originStop: string;
  finalStop: string;
  previousStop: string;
  nextStop: string;
  nextArrivalTime: string;
  stopsTotal: number;
  stopsRemaining: number;
  progressPct: number;
  delayMinutes: number | null;
  status: "running" | "boarding";
  snappedToTrack?: boolean;
  speedKmh?: number | null;
  motionPhase?: "boarding" | "accelerating" | "cruising" | "braking";
  tractionLabel?: string | null;
};

type RailLiveResponse = {
  trains: EstimatedTrain[];
  corridors: RailCorridor[];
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
  serviceDate?: string;
  line: string;
  routeLongName: string | null;
  headsign: string | null;
  destination: string;
  trainName: string | null;
  trainCode: string | null;
  carrier: string;
  category: RailCategory;
  colorHex: string;
  isReplacementBus: boolean;
  isCrossBorderDe: boolean;
  originStation: string;
  finalStation: string;
  departureTime: string;
  arrivalTime: string;
  durationMinutes: number;
  stopsTotal: number;
  stopsRemaining: number;
  delayMinutes: number | null;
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

type OperatorFilter = "all" | "pr" | "ic" | "de";

export function RailMap({
  stations,
  onSelectStation,
}: {
  stations: RailStationSummary[];
  onSelectStation: (station: RailStationSummary) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const leafletRef = useRef<typeof import("leaflet") | null>(null);
  const userLocationLayerRef = useRef<LayerGroup | null>(null);
  const layersRef = useRef<{
    L: typeof import("leaflet");
    corridors: LayerGroup;
    selectedRoute: LayerGroup;
    stations: LayerGroup;
    trains: LayerGroup;
  } | null>(null);
  const onSelectStationRef = useRef(onSelectStation);
  useEffect(() => {
    onSelectStationRef.current = onSelectStation;
  }, [onSelectStation]);

  const [ready, setReady] = useState(false);
  const [operatorFilter, setOperatorFilter] = useState<OperatorFilter>("all");
  const [liveData, setLiveData] = useState<RailLiveResponse | null>(null);
  const [liveError, setLiveError] = useState("");
  const [loading, setLoading] = useState(true);

  const [selectedTrainId, setSelectedTrainId] = useState<string | null>(null);
  const [selectedServiceDate, setSelectedServiceDate] = useState<string | undefined>(undefined);
  const [selectedDetail, setSelectedDetail] = useState<RailTripDetail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [loadingDetail, setLoadingDetail] = useState(false);
  const liveAbortRef = useRef<AbortController | null>(null);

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
    minFlyZoom: 12,
  });

  useEffect(() => {
    let active = true;
    let observer: ResizeObserver | null = null;
    async function init() {
      const L = await import("leaflet");
      if (!active || !containerRef.current || mapRef.current) return;

      const el = containerRef.current;
      const map = L.map(el, {
        center: [53.46, 14.88],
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

      leafletRef.current = L;
      mapRef.current = map;
      userLocationLayerRef.current = L.layerGroup().addTo(map);
      layersRef.current = {
        L,
        corridors: L.layerGroup().addTo(map),
        selectedRoute: L.layerGroup().addTo(map),
        stations: L.layerGroup().addTo(map),
        trains: L.layerGroup().addTo(map),
      };

      // Automatyczne invalidateSize bez przesuwania środka mapy przy otwarciu/zamknięciu panelu bocznego (lg+)
      observer = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!active || !rect || rect.width < 20 || rect.height < 20 || mapRef.current !== map) return;
        map.invalidateSize({ pan: false });
      });
      observer.observe(el);

      requestAnimationFrame(() => {
        if (active && mapRef.current === map) map.invalidateSize({ pan: false });
      });
      setReady(true);
    }
    void init();
    return () => {
      active = false;
      observer?.disconnect();
      mapRef.current?.remove();
      mapRef.current = null;
      leafletRef.current = null;
      userLocationLayerRef.current = null;
      layersRef.current = null;
    };
  }, []);

  const fetchLive = async () => {
    liveAbortRef.current?.abort();
    const controller = new AbortController();
    liveAbortRef.current = controller;
    setLoading(true);
    try {
      const res = await fetch("/api/rail/live", { cache: "no-store", signal: controller.signal });
      if (controller.signal.aborted) return;
      if (res.ok) {
        const json = (await res.json()) as RailLiveResponse;
        setLiveData(json);
        setLiveError("");
      } else {
        setLiveError("Nie udało się zaktualizować pozycji pociągów.");
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setLiveError("Brak połączenia z serwerem mapy kolei.");
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    async function poll() {
      try {
        const res = await fetch("/api/rail/live", { cache: "no-store" });
        if (!active) return;
        if (res.ok) {
          const json = (await res.json()) as RailLiveResponse;
          setLiveData(json);
          setLiveError("");
        } else {
          setLiveError("Nie udało się załadować pozycji pociągów.");
        }
      } catch {
        if (active) setLiveError("Brak połączenia z serwerem mapy kolei.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void poll();
    const timer = window.setInterval(() => void poll(), 30_000);
    return () => {
      active = false;
      liveAbortRef.current?.abort();
      window.clearInterval(timer);
    };
  }, []);

  // ESC zamyka panel szczegółów pociągu
  useEffect(() => {
    if (!selectedTrainId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedTrainId(null);
        setSelectedServiceDate(undefined);
        setSelectedDetail(null);
        setDetailError("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedTrainId]);

  // Załaduj pełną trasę i stacje klikniętego pociągu (z odświeżaniem co 30 s i czyszczeniem starego widoku)
  useEffect(() => {
    if (!selectedTrainId) return;
    let active = true;
    let controller: AbortController | null = null;
    const trainId = selectedTrainId;
    const svcDate = selectedServiceDate;

    async function loadDetail(isInitial: boolean) {
      controller?.abort();
      controller = new AbortController();
      if (isInitial) {
        setSelectedDetail(null);
        setDetailError("");
        setLoadingDetail(true);
      }
      try {
        const qs = svcDate ? `?date=${encodeURIComponent(svcDate)}` : "";
        const res = await fetch(`/api/rail/trips/${encodeURIComponent(trainId)}${qs}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!active || controller.signal.aborted) return;
        if (res.ok) {
          const json = (await res.json()) as RailTripDetail;
          setSelectedDetail(json);
          setDetailError("");
        } else {
          setDetailError("Nie udało się wczytać rozkładu tego kursu.");
        }
      } catch (err) {
        if (active && (err as Error).name !== "AbortError") {
          setDetailError("Brak połączenia z serwerem szczegółów pociągu.");
        }
      } finally {
        if (active && !controller.signal.aborted) setLoadingDetail(false);
      }
    }
    void loadDetail(true);
    const timer = window.setInterval(() => void loadDetail(false), 30_000);
    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(timer);
    };
  }, [selectedServiceDate, selectedTrainId]);

  const corridorsList = liveData?.corridors;
  const hasSelectedDetail = Boolean(selectedDetail);

  // Rysuj WSZYSTKIE korytarze torów regionu (w tym korytarze przygraniczne PL <-> DE!) oraz stacje
  useEffect(() => {
    if (!ready || !layersRef.current) return;
    const { L, corridors, stations: stationsLayer } = layersRef.current;
    corridors.clearLayers();
    stationsLayer.clearLayers();

    // Rysuj czystą sieć rzeczywistych torów OSM (1 linia na fizyczny korytarz, bez nakładania)
    // Najpierw subtelne ciemne obramowanie dla czytelności nad mapą, potem właściwa linia toru
    const railCorridors: { pts: [number, number][]; isDe: boolean; isBus: boolean }[] = [];
    for (const cor of corridorsList ?? []) {
      const pts = Array.isArray(cor) ? (cor as unknown as [number, number][]) : cor.points;
      const isDe = !Array.isArray(cor) && cor.isCrossBorderDe;
      const isBus = !Array.isArray(cor) && Boolean(cor.isReplacementBus);
      if (!pts || pts.length < 2) continue;
      railCorridors.push({ pts, isDe, isBus });
    }

    for (const { pts, isBus } of railCorridors) {
      if (isBus) continue;
      L.polyline(pts, {
        color: "#0B0D10",
        weight: 4.4,
        opacity: hasSelectedDetail ? 0.08 : 0.28,
        lineCap: "round",
        lineJoin: "round",
        smoothFactor: 0.5,
        interactive: false,
      }).addTo(corridors);
    }

    for (const { pts, isDe, isBus } of railCorridors) {
      L.polyline(pts, {
        color: isBus ? "#6366F1" : isDe ? "#E11D48" : "#EA580C",
        weight: isBus ? 2.5 : 2.6,
        opacity: hasSelectedDetail ? 0.2 : isBus ? 0.78 : 0.85,
        dashArray: isBus ? "6 5" : undefined,
        lineCap: "round",
        lineJoin: "round",
        smoothFactor: 0.5,
        interactive: false,
      }).addTo(corridors);
    }

    for (const st of stations) {
      const isMajor =
        /^(Szczecin Główny|Szczecin Dąbie|Stargard|Goleniów|Nowogard|Gryfino|Świnoujście|Kołobrzeg|Koszalin|Choszczno|Pasewalk|Pasewalk Ost|Angermünde|Löcknitz|Tantow|Port Lotniczy Szczecin Goleniów)$/i.test(
          st.name,
        );
      L.circleMarker([st.lat, st.lon], {
        radius: isMajor ? 5.5 : 3.2,
        color: "#0B0D10",
        weight: isMajor ? 2 : 1.3,
        fillColor: isMajor ? "#F97316" : "#FFFFFF",
        fillOpacity: hasSelectedDetail ? 0.45 : 1,
      })
        .bindTooltip(`<strong>${escapeHtml(st.name)}</strong><br/>Kliknij, aby zobaczyć tablicę dworca`, {
          direction: "top",
          offset: [0, -6],
        })
        .on("click", () => onSelectStationRef.current(st))
        .addTo(stationsLayer);
    }
  }, [corridorsList, hasSelectedDetail, ready, stations]);

  // Podświetl pełną zakrzywioną trasę i stacje wybranego pociągu (bez przesuwania ani resetowania zoomu mapy!)
  useEffect(() => {
    if (!ready || !layersRef.current || !mapRef.current) return;
    const { L, selectedRoute } = layersRef.current;
    selectedRoute.clearLayers();
    if (!selectedDetail) return;

    const color = sanitizeCssHexColor(selectedDetail.colorHex, "#EA580C");
    if (selectedDetail.track.length >= 2) {
      L.polyline(selectedDetail.track, {
        color: "#FFFFFF",
        weight: 7,
        opacity: 0.92,
        lineCap: "round",
        lineJoin: "round",
        smoothFactor: 0.4,
        interactive: false,
      }).addTo(selectedRoute);
      L.polyline(selectedDetail.track, {
        color,
        weight: 4.2,
        opacity: 1,
        dashArray: selectedDetail.isReplacementBus ? "7 5" : undefined,
        lineCap: "round",
        lineJoin: "round",
        smoothFactor: 0.4,
        interactive: false,
      }).addTo(selectedRoute);
    }

    for (const st of selectedDetail.stops) {
      L.circleMarker([st.lat, st.lon], {
        radius: st.isNext ? 7 : 4.5,
        color: st.isNext ? "#FFFFFF" : "#0B0D10",
        weight: st.isNext ? 2.5 : 1.5,
        fillColor: st.cancelled ? "#EF4444" : st.passed ? "#6B7280" : st.isNext ? "#10B981" : color,
        fillOpacity: st.passed ? 0.7 : 1,
      })
        .bindTooltip(
          `<strong>${escapeHtml(st.name)}</strong> · ${escapeHtml(st.actualTime)}${st.cancelled ? " (odwołany)" : st.isNext ? " (następna)" : ""}`,
          { direction: "top", offset: [0, -7] },
        )
        .addTo(selectedRoute);
    }
  }, [ready, selectedDetail]);

  const filteredTrains = useMemo(
    () =>
      (liveData?.trains ?? []).filter((t) => {
        if (operatorFilter === "ic") return t.category === "ic";
        if (operatorFilter === "pr") return t.category === "regio" || t.category === "skm" || t.category === "zka";
        if (operatorFilter === "de") return t.isCrossBorderDe;
        return true;
      }),
    [liveData?.trains, operatorFilter],
  );

  // Rysuj aktywne pociągi z wyraźnymi kolorami kategorii + wycentrowanym kodem pociągu dokładnie na torach
  useEffect(() => {
    if (!ready || !layersRef.current) return;
    const { L, trains } = layersRef.current;
    trains.clearLayers();

    for (const train of filteredTrains) {
      const color = sanitizeCssHexColor(train.colorHex, "#EA580C");
      const isSelected = train.tripId === selectedTrainId;
      const delayBadge =
        train.delayMinutes === null
          ? "rozkładowo"
          : train.delayMinutes > 0
            ? `+${train.delayMinutes} min`
            : train.delayMinutes < 0
              ? `${train.delayMinutes} min`
              : "na czas";
      const delayColor =
        train.delayMinutes === null
          ? "#64748b"
          : train.delayMinutes >= 5
            ? "#dc2626"
            : train.delayMinutes > 0
              ? "#d97706"
              : "#059669";
      const badgeLabel = train.trainCode ? escapeHtml(train.trainCode) : escapeHtml(train.line);
      const safeDest = escapeHtml(train.destination || train.nextStop);
      const safeName = train.trainName ? ` · ${escapeHtml(train.trainName)}` : "";
      const safeNext = escapeHtml(train.nextStop);
      const phaseLabel =
        train.motionPhase === "boarding"
          ? "Postój przy peronie"
          : train.motionPhase === "accelerating"
            ? "Rozpędza się"
            : train.motionPhase === "braking"
              ? "Hamuje przed stacją"
              : "W trasie";
      const speedText =
        typeof train.speedKmh === "number" && train.speedKmh > 0 ? ` · ~${train.speedKmh} km/h` : "";

      L.marker([train.lat, train.lon], {
        zIndexOffset: isSelected ? 1000 : 700,
        icon: L.divIcon({
          className: "",
          html: `<div style="position:relative;display:inline-flex;align-items:center;justify-content:center;width:max-content;padding:2px 7px;border-radius:8px;background:${color};color:#fff;font-weight:800;font-size:10px;line-height:1.35;border:${isSelected ? "3px solid #10B981" : "2px solid #fff"};box-shadow:0 3px 10px rgba(0,0,0,0.45);white-space:nowrap;transform:translate(-50%,-50%)${isSelected ? " scale(1.14)" : ""};">${badgeLabel}</div>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        }),
      })
        .bindTooltip(
          `<div style="min-width:180px;">
            <div style="font-weight:800;font-size:12px;">${badgeLabel} → ${safeDest}${safeName}</div>
            <div style="font-size:10px;opacity:0.78;">${escapeHtml(train.tractionLabel || train.carrier)}</div>
            <div style="font-size:11px;margin-top:2px;">Następna: <strong>${safeNext}</strong> (${escapeHtml(train.nextArrivalTime)})</div>
            <div style="font-size:10px;margin-top:1px;opacity:0.86;">${escapeHtml(phaseLabel)}${escapeHtml(speedText)}</div>
            <div style="font-size:11px;margin-top:2px;color:${delayColor};font-weight:700;">${escapeHtml(delayBadge)} · kliknij szczegóły</div>
          </div>`,
          { direction: "top", offset: [0, -14] },
        )
        .on("click", () => {
          triggerHaptic("selection");
          setSelectedTrainId(train.tripId);
          setSelectedServiceDate(train.serviceDate);
        })
        .addTo(trains);
    }
  }, [filteredTrains, ready, selectedTrainId]);

  const handleCloseDetail = () => {
    setSelectedTrainId(null);
    setSelectedServiceDate(undefined);
    setSelectedDetail(null);
    setDetailError("");
  };

  const selectedTrainMeta = (liveData?.trains ?? []).find((t) => t.tripId === selectedTrainId) ?? null;

  const detailContent = selectedTrainId ? (
    <>
      <div className="flex items-start justify-between gap-2 border-b border-(--border-subtle) bg-(--bg-elevated) px-3.5 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              style={{ backgroundColor: selectedDetail?.colorHex ?? selectedTrainMeta?.colorHex ?? "#EA580C" }}
              className="rounded-md px-2 py-0.5 text-xs font-bold text-white"
            >
              {selectedDetail?.line ?? selectedTrainMeta?.line ?? "…"}
            </span>
            {(selectedDetail?.trainCode ?? selectedTrainMeta?.trainCode) && (
              <span className="rounded-md border border-(--border-strong) bg-(--bg-card) px-1.5 py-0.5 font-mono text-[11px] font-bold text-foreground">
                {selectedDetail?.trainCode ?? selectedTrainMeta?.trainCode}
              </span>
            )}
            <span className="inline-flex items-center gap-1 rounded-md border border-(--border-subtle) bg-(--bg-card) px-1.5 py-0.5 text-[10px] font-semibold text-(--text-secondary)">
              {selectedDetail?.isReplacementBus || selectedTrainMeta?.isReplacementBus ? (
                <Bus className="size-3 text-[#818CF8]" />
              ) : selectedDetail?.isCrossBorderDe || selectedTrainMeta?.isCrossBorderDe ? (
                <Globe className="size-3 text-[#FB7185]" />
              ) : (
                <TrainFront className="size-3 text-[#FB923C]" />
              )}
              <span>{selectedDetail?.carrier ?? selectedTrainMeta?.carrier ?? "Kolej"}</span>
            </span>
          </div>

          <h3 className="mt-1.5 truncate text-sm font-bold text-foreground">
            {selectedDetail?.destination ?? selectedTrainMeta?.destination ?? "Pociąg pasażerski"}
            {(selectedDetail?.trainName ?? selectedTrainMeta?.trainName) && (
              <span className="ml-1.5 font-medium text-(--text-secondary)">
                · {selectedDetail?.trainName ?? selectedTrainMeta?.trainName}
              </span>
            )}
          </h3>

          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-(--text-secondary) tabular-nums">
            {selectedDetail ? (
              <>
                <span>
                  {selectedDetail.originStation} ({selectedDetail.departureTime}) → {selectedDetail.finalStation} (
                  {selectedDetail.arrivalTime})
                </span>
                <span>· {selectedDetail.stopsTotal} stacji w regionie</span>
              </>
            ) : selectedTrainMeta ? (
              <span>
                Odcinek: <strong className="text-foreground">{selectedTrainMeta.previousStop}</strong> →{" "}
                <strong className="text-foreground">{selectedTrainMeta.nextStop}</strong>
              </span>
            ) : null}
          </div>

          {(() => {
            const delay = selectedDetail?.delayMinutes ?? selectedTrainMeta?.delayMinutes ?? null;
            const phase = selectedTrainMeta?.motionPhase;
            const speed = selectedTrainMeta?.speedKmh;
            const phasePill =
              phase === "boarding"
                ? "Postój przy peronie"
                : phase === "accelerating"
                  ? `Rozpędza się${typeof speed === "number" && speed > 0 ? ` · ~${speed} km/h` : ""}`
                  : phase === "braking"
                    ? `Hamuje przed stacją${typeof speed === "number" && speed > 0 ? ` · ~${speed} km/h` : ""}`
                    : phase === "cruising" && typeof speed === "number" && speed > 0
                      ? `W trasie · ~${speed} km/h`
                      : null;

            return (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-bold tabular-nums ${
                    delay === null
                      ? "bg-(--bg-card) text-(--text-secondary)"
                      : delay >= 5
                        ? "bg-(--danger-soft) text-(--danger-text)"
                        : delay > 0
                          ? "bg-(--warn-soft) text-(--warn-text)"
                          : "bg-(--accent-soft) text-(--accent-text)"
                  }`}
                >
                  <Clock className="size-3" />
                  <span>
                    {delay === null
                      ? "Wg rozkładu PKP PLK"
                      : delay > 0
                        ? `Opóźnienie +${delay} min (PLK)`
                        : delay < 0
                          ? `${delay} min przed czasem`
                          : "Na czas (PKP PLK)"}
                  </span>
                </span>
                {phasePill && (
                  <span className="rounded-md border border-(--border-subtle) bg-(--bg-card) px-1.5 py-0.5 font-semibold text-(--text-secondary) tabular-nums">
                    {phasePill}
                  </span>
                )}
                {selectedTrainMeta?.tractionLabel && (
                  <span className="rounded-md bg-(--bg-card) px-1.5 py-0.5 text-[10px] font-medium text-(--text-muted)">
                    {selectedTrainMeta.tractionLabel}
                  </span>
                )}
                {selectedDetail && selectedDetail.stopsRemaining > 0 && (
                  <span className="text-(--text-muted) tabular-nums">
                    Pozostało {selectedDetail.stopsRemaining} stacji
                  </span>
                )}
              </div>
            );
          })()}
        </div>
        <button
          type="button"
          onClick={handleCloseDetail}
          aria-label="Zamknij szczegóły pociągu"
          className="rounded-lg p-1.5 text-(--text-secondary) hover:bg-(--bg-hover) hover:text-foreground"
        >
          <X className="size-4" strokeWidth={2} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {loadingDetail && !selectedDetail ? (
          <p className="flex items-center gap-2 py-6 text-xs text-(--text-secondary)">
            <Loader2 className="size-4 animate-spin" />
            <span>Ładuję trasę i stacje pociągu…</span>
          </p>
        ) : !selectedDetail ? (
          <p className="py-4 text-xs text-(--danger-text)">
            {detailError || "Nie udało się wczytać rozkładu tego kursu."}
          </p>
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
                        handleCloseDetail();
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
                      style={
                        !st.cancelled && !st.isNext && !st.passed
                          ? { backgroundColor: selectedDetail.colorHex }
                          : undefined
                      }
                      className={`size-2.5 shrink-0 rounded-full ${
                        st.cancelled
                          ? "bg-[#EF4444]"
                          : st.isNext
                            ? "bg-(--accent)"
                            : st.passed
                              ? "bg-(--text-muted)"
                              : ""
                      }`}
                    />
                    <span className="w-11 shrink-0 font-bold text-foreground tabular-nums">{st.actualTime}</span>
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
    </>
  ) : null;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-(--border-subtle) bg-(--bg-card) p-1 text-xs font-semibold">
          {(
            [
              { id: "all", label: `Wszystkie (${liveData?.trains.length ?? 0})` },
              { id: "pr", label: "Polregio / SKM" },
              { id: "ic", label: "PKP IC" },
              { id: "de", label: "PL ↔ DE" },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setOperatorFilter(f.id)}
              className={`rounded-[7px] px-2.5 py-1 transition ${
                operatorFilter === f.id
                  ? f.id === "ic"
                    ? "bg-[#2563EB] text-white"
                    : f.id === "de"
                      ? "bg-[#E11D48] text-white"
                      : "bg-[#EA580C] text-white"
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

      {liveError && (
        <p className="rounded-xl border border-(--danger-border) bg-(--danger-soft) px-3 py-2 text-xs text-(--danger-text)">
          {liveError}
        </p>
      )}

      {/* Czytelna legenda kolorów na mapie kolei */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[11px] text-(--text-secondary)">
        {userLocStatus === "active" && (
          <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
            <span className="size-2.5 rounded-full border-2 border-white bg-[#2563EB] shadow-xs" />
            <span>Ty{compassStatus === "active" ? " (kompas)" : ""}</span>
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-[#EA580C]" />
          <span>Polregio</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-[#059669]" />
          <span>SKM Szczecin</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-[#2563EB]" />
          <span>PKP Intercity</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-[#E11D48]" />
          <span>PL ↔ DE (Niemcy)</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-[#6366F1]" />
          <span>ZKA (autobus zastępczy)</span>
        </span>
      </div>

      <div className={selectedTrainId ? "grid gap-3 lg:grid-cols-[minmax(0,1fr)_370px] lg:items-start" : ""}>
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
              ) : (liveData?.trains.length ?? 0) > 0 && operatorFilter !== "all" ? (
                <span>Brak aktywnych pociągów dla wybranego filtra przewoźnika</span>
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

          <div className="absolute bottom-3 left-3 z-400 flex flex-col items-start gap-1.5">
            {locNotice && (
              <span className="rounded-lg border border-(--warn-border) bg-(--bg-card)/95 px-2.5 py-1 text-[11px] font-medium text-(--warn-text) shadow-md backdrop-blur-xs">
                {locNotice}
              </span>
            )}
            <button
              type="button"
              onClick={handleLocateMe}
              aria-label="Wycentruj mapę pociągów na mojej lokalizacji"
              title="Pokaż moją lokalizację na mapie"
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-bold shadow-md backdrop-blur-xs transition ${
                userLocStatus === "active"
                  ? "border-[#3B82F6]/45 bg-(--bg-card)/95 text-[#60A5FA] light:text-[#1D4ED8] hover:border-[#3B82F6]"
                  : "border-(--border-strong) bg-(--bg-card)/95 text-foreground hover:border-[#EA580C]"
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

        {/* DESKTOP (lg+): boczny panel szczegółów klikniętego pociągu */}
        {selectedTrainId && (
          <aside className="hidden max-h-[62dvh] flex-col overflow-hidden rounded-2xl border border-(--border-strong) bg-(--bg-card) lg:flex">
            {detailContent}
          </aside>
        )}
      </div>

      {/* MOBILE (< lg): natywny wysuwany Bottom Sheet nad mapą — od razu widoczny BEZ żadnego scrollowania! */}
      {selectedTrainId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Szczegóły pociągu"
          className="pasazer-backdrop-in fixed inset-0 z-50 flex items-end bg-black/45 backdrop-blur-xs lg:hidden"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) handleCloseDetail();
          }}
        >
          <div className="pasazer-sheet-in flex max-h-[70dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-(--border-strong) bg-(--bg-card) shadow-2xl">
            <div className="flex justify-center pt-2 pb-1">
              <span className="h-1 w-10 rounded-full bg-(--border-strong)" />
            </div>
            {detailContent}
          </div>
        </div>
      )}

      <p className="flex items-start gap-1.5 px-1 text-[11px] text-(--text-muted)">
        <Info className="mt-0.5 size-3.5 shrink-0" strokeWidth={2} />
        <span>
          Sieć obejmuje woj. zachodniopomorskie i korytarze przygraniczne do Niemiec (Pasewalk / Angermünde). Pozycje
          wyznaczane są dokładnie po przebiegu torów z rozkładu PKP PLK i opóźnień GTFS-RT (odświeżane co 30 s).
        </span>
      </p>
    </div>
  );
}
