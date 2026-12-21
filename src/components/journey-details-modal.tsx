"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  CalendarCheck,
  CalendarClock,
  ChevronRight,
  Clock,
  Compass,
  Footprints,
  Maximize2,
  Minimize2,
  Navigation,
  PhoneCall,
  RefreshCw,
  ShieldAlert,
  Ticket,
  Users,
  X,
} from "lucide-react";

import { lineColorHex, lineSolidBadgeClass } from "@/lib/line-style";
import { triggerHaptic } from "@/lib/native-bridge";
import { classifyRailTrain, formatStopPlatformLabel, parseRailHeadsign } from "@/lib/rail/config";
import {
  canStartActiveTripNow,
  isJourneyPlanned,
  journeyIdentityKey,
  readActiveTrip,
  removePlannedTrip,
  savePlannedTrip,
  startActiveTrip,
  stopActiveTrip,
  subscribeActiveTrip,
  subscribePlannedTrips,
  type TrackerEndpointPoint,
} from "@/lib/trip-tracker";
import { JourneyRouteMap } from "./journey-route-map";
import { TicketAssistantModal } from "./ticket-assistant-modal";
import { CrossfadeIcon } from "./ui-craft";
import { VehicleAmenities, type VehicleInfoBadgeData } from "./vehicle-amenities";

export type DetailLegStop = {
  name: string;
  externalId: string;
  time: string;
  scheduledTime: string;
  lat: number;
  lon: number;
};

export type DetailStopPoint = {
  id: string;
  externalId: string;
  name: string;
  walkMinutes: number;
  walkMeters: number;
  platformCode?: string | null;
};

export type DetailLeg = {
  line: string;
  routeExternalId: string;
  tripExternalId: string;
  mode: string;
  direction: string | null;
  board: DetailStopPoint;
  alight: DetailStopPoint;
  stopsCount: number;
  stops?: DetailLegStop[];
  scheduledDepartureSeconds: number;
  scheduledArrivalSeconds: number;
  departureSeconds: number;
  arrivalSeconds: number;
  delayMinutes: number | null;
  realtimeApplied: boolean;
  transferWalkMinutes?: number;
  transferWalkMeters?: number;
  transferWalkDirection?: string;
  transferWaitMinutes?: number;
  scheduledTransferWaitMinutes?: number;
  transferRisk?: "ok" | "tight" | "threatened";
  tightTransfer?: boolean;
  onDemand?: {
    phone: string;
    leadMinutes: number;
    orderByTime: string;
    tooLateToOrder: boolean;
  };
  vehicleInfo?: VehicleInfoBadgeData;
};

export type DetailJourney = {
  journeyKey?: string;
  serviceDate?: string;
  departureDate?: string;
  arrivalDate?: string;
  legs: DetailLeg[];
  totalDurationMinutes: number;
  totalDepartureSeconds: number;
  totalArrivalSeconds: number;
  isFastest: boolean;
  isEarliestArrival?: boolean;
  isBestArriveMatch?: boolean;
  isDirect: boolean;
  hasTightTransfer: boolean;
  hasTransferRisk?: boolean;
  lowArriveMargin?: boolean;
  earlierByMinutes?: number;
  arriveBeforeMinutes?: number;
  arriveLateByMinutes?: number;
  bunchingNote?: string;
  alerts: {
    id: string;
    header: string;
    description: string;
    effectLabel: string;
    severity: "high" | "medium" | "info";
    url: string | null;
  }[];
};

type PlanBAlternative = {
  journeyKey: string;
  departureTime: string;
  arrivalTime: string;
  durationMinutes: number;
  lines: { line: string; mode: string; onDemand: boolean }[];
  boardStopName: string;
  boardStopId: string;
  direction: string | null;
  delayMinutes: number | null;
  transfers: number;
};

const toClock = (seconds: number) => {
  const normalized = ((Math.round(seconds) % 86_400) + 86_400) % 86_400;
  return `${String(Math.floor(normalized / 3600)).padStart(2, "0")}:${String(Math.floor((normalized % 3600) / 60)).padStart(2, "0")}`;
};

export function JourneyDetailsModal({
  journey,
  originLabel,
  destinationLabel,
  originPoint,
  destinationPoint,
  originCoord,
  destCoord,
  initialTab = "stops",
  mode,
  cancelledTripIds,
  onClose,
}: {
  journey: DetailJourney;
  originLabel: string;
  destinationLabel: string;
  originPoint?: TrackerEndpointPoint;
  destinationPoint?: TrackerEndpointPoint;
  originCoord?: [number, number] | null;
  destCoord?: [number, number] | null;
  initialTab?: "stops" | "map";
  mode: "optimal" | "rush" | "relaxed";
  cancelledTripIds?: string[];
  onClose: () => void;
}) {
  const [mapExpanded, setMapExpanded] = useState(initialTab === "map");
  const [ticketOpen, setTicketOpen] = useState(false);
  const [isTrackingThis, setIsTrackingThis] = useState(false);
  const [confirmStopOpen, setConfirmStopOpen] = useState(false);
  const [isPlannedThis, setIsPlannedThis] = useState(false);
  const [liveCancelledIds, setLiveCancelledIds] = useState<string[]>([]);
  const [startEligibility, setStartEligibility] = useState<
    { allowed: true; inProgress: boolean } | { allowed: false; reason: "too-early" | "expired"; minutesUntil: number }
  >({ allowed: true, inProgress: false });
  const [planBState, setPlanBState] = useState<
    Record<number, { loading: boolean; items: PlanBAlternative[]; error?: string }>
  >({});

  useEffect(() => {
    const sync = () => {
      const active = readActiveTrip();
      const key = journeyIdentityKey(journey);
      setIsTrackingThis(Boolean(active && journeyIdentityKey(active.journey) === key));
      setIsPlannedThis(isJourneyPlanned(journey));
      setStartEligibility(canStartActiveTripNow(journey));
    };
    const t = window.setTimeout(sync, 0);
    const u1 = subscribeActiveTrip(sync);
    const u2 = subscribePlannedTrips(sync);
    return () => {
      window.clearTimeout(t);
      u1();
      u2();
    };
  }, [journey]);

  // Sprawdzamy na żywo w GTFS-RT, czy któryś z etapów tej konkretnej trasy został odwołany
  useEffect(() => {
    if (journey.legs.length === 0) return;
    let active = true;
    const controller = new AbortController();
    fetch("/api/zditm/trip-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        trips: journey.legs.map((l) => ({
          tripId: l.tripExternalId,
          mode: l.mode,
          serviceDate: journey.serviceDate,
        })),
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { statuses?: Record<string, { cancelled?: boolean }> } | null) => {
        if (!active || !payload?.statuses) return;
        const cancelled = Object.entries(payload.statuses)
          .filter(([, st]) => Boolean(st?.cancelled))
          .map(([id]) => id);
        setLiveCancelledIds(cancelled);
      })
      .catch(() => {
        // Ignoruj chwilowy brak sieci
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [journey.legs, journey.serviceDate]);

  const cancelledTripSet = new Set<string>([...(cancelledTripIds ?? []), ...liveCancelledIds]);
  const cancelledLegs = journey.legs.filter((l) => cancelledTripSet.has(l.tripExternalId));

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !ticketOpen) onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose, ticketOpen]);

  const loadPlanB = async (legIndex: number, leg: DetailLeg) => {
    const prevLeg = journey.legs[legIndex - 1];
    if (!prevLeg) return;
    setPlanBState((prev) => ({ ...prev, [legIndex]: { loading: true, items: [] } }));
    try {
      const res = await fetch("/api/plan/plan-b", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transferStopName: leg.board.name,
          transferStopId: leg.board.externalId,
          destination: destinationPoint ?? {
            label: destinationLabel,
            latitude: destCoord?.[0],
            longitude: destCoord?.[1],
          },
          date: journey.serviceDate,
          earliestDepartureSeconds: prevLeg.arrivalSeconds + Math.max(1, leg.transferWalkMinutes ?? 0) * 60 + 60,
          excludeTripId: leg.tripExternalId,
          mode,
        }),
      });
      if (!res.ok) throw new Error("Plan B failed");
      const payload = (await res.json()) as { alternatives?: PlanBAlternative[] };
      setPlanBState((prev) => ({
        ...prev,
        [legIndex]: { loading: false, items: payload.alternatives ?? [] },
      }));
    } catch {
      setPlanBState((prev) => ({
        ...prev,
        [legIndex]: { loading: false, items: [], error: "Nie udało się pobrać Planu B." },
      }));
    }
  };

  const firstLeg = journey.legs[0];
  const lastLeg = journey.legs[journey.legs.length - 1];

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Szczegóły połączenia ${originLabel} – ${destinationLabel}`}
        className="pasazer-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs sm:items-center sm:p-4"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div className="pasazer-sheet-in sm:pasazer-popover-in flex h-[92dvh] max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-(--border-strong) bg-(--bg-card) shadow-2xl sm:h-[86dvh] sm:max-h-[86dvh] sm:rounded-2xl lg:max-w-5xl">
          {/* Nagłówek szczegółów + przycisk Jaki bilet? */}
          <div className="flex shrink-0 items-start justify-between gap-2.5 border-b border-(--border-subtle) bg-(--bg-elevated) px-3.5 py-2.5 sm:px-5 sm:py-3.5">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-(--text-secondary)">
                {originLabel} → {destinationLabel}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span className="text-xl font-bold tracking-tight text-foreground tabular-nums sm:text-2xl">
                  {toClock(journey.totalDepartureSeconds)} → {toClock(journey.totalArrivalSeconds)}
                </span>
                <span className="rounded-lg border border-(--accent-border) bg-(--accent-soft) px-2 py-0.5 text-xs font-bold text-(--accent-text) tabular-nums">
                  {journey.totalDurationMinutes} min
                </span>
                {cancelledLegs.length > 0 && (
                  <span className="rounded-lg border border-(--danger-border) bg-[#DC2626] px-2 py-0.5 text-xs font-extrabold uppercase tracking-wide text-white">
                    Odwołany kurs
                  </span>
                )}
                {typeof journey.arriveLateByMinutes === "number" && journey.arriveLateByMinutes > 0 && (
                  <span className="rounded-lg border border-(--warn-border) bg-(--warn-soft) px-2 py-0.5 text-xs font-semibold text-(--warn-text) tabular-nums">
                    +{journey.arriveLateByMinutes} min po zadanej godz.
                  </span>
                )}
                {typeof journey.arriveBeforeMinutes === "number" && (
                  <span
                    className={`rounded-lg border px-2 py-0.5 text-xs font-semibold tabular-nums ${
                      journey.lowArriveMargin
                        ? "border-(--warn-border) bg-(--warn-soft) text-(--warn-text)"
                        : "border-(--border-subtle) bg-(--bg-card) text-(--text-secondary)"
                    }`}
                  >
                    {journey.arriveBeforeMinutes === 0
                      ? "Punktualnie"
                      : `${journey.arriveBeforeMinutes} min zapasu`}
                  </span>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              {isTrackingThis ? (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic("selection");
                    setConfirmStopOpen((prev) => !prev);
                  }}
                  title="Trasa jest aktywnie śledzona (kliknij, jeśli chcesz zakończyć jazdę)"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-(--accent) bg-(--accent) px-3 text-xs font-bold text-white shadow-xs transition hover:bg-(--accent-hover)"
                >
                  <span className="size-2 rounded-full bg-white animate-pulse" />
                  <span>Jedziesz</span>
                </button>
              ) : startEligibility.allowed ? (
                <button
                  type="button"
                  onClick={() => {
                    const res = startActiveTrip({
                      originLabel,
                      destinationLabel,
                      originPoint:
                        originPoint ??
                        (originCoord
                          ? { label: originLabel, latitude: originCoord[0], longitude: originCoord[1] }
                          : { label: originLabel }),
                      destinationPoint:
                        destinationPoint ??
                        (destCoord
                          ? { label: destinationLabel, latitude: destCoord[0], longitude: destCoord[1] }
                          : { label: destinationLabel }),
                      mode,
                      journey,
                    });
                    if (res.ok) {
                      setIsTrackingThis(true);
                      setConfirmStopOpen(false);
                      triggerHaptic("success");
                    } else {
                      triggerHaptic("warning");
                    }
                  }}
                  title={
                    startEligibility.inProgress
                      ? "Kurs jest już w trasie — włącz śledzenie do końca podróży"
                      : "Rozpocznij jazdę — pasek postępu, GPS, przesiadki i szybka „Alternatywa”"
                  }
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-(--accent-border) bg-(--accent-soft) px-3 text-xs font-bold text-(--accent-text) transition hover:bg-(--accent) hover:text-white"
                >
                  <Navigation className="size-3.5" strokeWidth={2.2} />
                  <span>{startEligibility.inProgress ? "Śledź" : "Jedź"}</span>
                </button>
              ) : startEligibility.reason === "too-early" ? (
                <button
                  type="button"
                  onClick={() => {
                    const key = journeyIdentityKey(journey);
                    if (isPlannedThis) {
                      removePlannedTrip(key);
                      setIsPlannedThis(false);
                      triggerHaptic("light");
                    } else {
                      savePlannedTrip({
                        originLabel,
                        destinationLabel,
                        originPoint:
                          originPoint ??
                          (originCoord
                            ? { label: originLabel, latitude: originCoord[0], longitude: originCoord[1] }
                            : { label: originLabel }),
                        destinationPoint:
                          destinationPoint ??
                          (destCoord
                            ? { label: destinationLabel, latitude: destCoord[0], longitude: destCoord[1] }
                            : { label: destinationLabel }),
                        mode,
                        journey,
                      });
                      setIsPlannedThis(true);
                      triggerHaptic("success");
                    }
                  }}
                  title={
                    isPlannedThis
                      ? "Usuń z zakładki Podróże"
                      : "Dodaj do zakładki Podróże — przypomnimy przed wyjazdem i ostrzeżemy o zmianach"
                  }
                  className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition sm:h-9 ${
                    isPlannedThis
                      ? "pasazer-pulse-confirm border-(--accent) bg-(--accent) text-white"
                      : "border-(--accent-border) bg-(--accent-soft) text-(--accent-text) hover:bg-(--accent) hover:text-white"
                  }`}
                >
                  <CrossfadeIcon
                    swapped={isPlannedThis}
                    className="size-3.5"
                    idle={<CalendarClock className="size-3.5" strokeWidth={2.2} />}
                    active={<CalendarCheck className="size-3.5" strokeWidth={2.2} />}
                  />
                  <span>{isPlannedThis ? "Zaplanowano" : "Zaplanuj"}</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic("light");
                  setTicketOpen(true);
                }}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-(--border-strong) bg-(--bg-card) px-2.5 text-xs font-semibold text-foreground transition hover:border-(--accent-border) hover:text-(--accent-text) sm:h-9 sm:px-3"
              >
                <Ticket className="size-3.5 text-(--accent)" strokeWidth={2} />
                <span>Jaki bilet?</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Zamknij szczegóły połączenia"
                className="flex size-10 items-center justify-center rounded-xl border border-(--border-subtle) bg-(--bg-card) text-(--text-secondary) transition hover:border-(--border-strong) hover:text-foreground sm:size-9"
              >
                <X className="size-4" strokeWidth={2} />
              </button>
            </div>
          </div>

          {/* Potwierdzenie zakończenia aktywnej jazdy (chroni przed przypadkowym odkliknięciem w trakcie podróży!) */}
          {isTrackingThis && confirmStopOpen && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-(--danger-border) bg-(--danger-soft) px-4 py-2.5 text-xs">
              <span className="font-semibold text-(--danger-text)">
                Czy na pewno chcesz zakończyć śledzenie tej podróży?
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setConfirmStopOpen(false)}
                  className="rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2.5 py-1 text-[11px] font-semibold text-foreground"
                >
                  Jedź dalej
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopActiveTrip();
                    setIsTrackingThis(false);
                    setConfirmStopOpen(false);
                    triggerHaptic("warning");
                  }}
                  className="rounded-lg bg-[#DC2626] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#B91C1C]"
                >
                  Tak, zakończ
                </button>
              </div>
            </div>
          )}

          {/* Główna treść: od razu mapa + przystanki naraz! Na mobile mapa u góry (z opcją pełnego ekranu), na desktopie obok siebie */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:grid lg:grid-cols-[1fr_1.05fr]">
            {/* Panel 1: Lista odcinków i przystanków (na mobile pod mapą, na desktopie po lewej) */}
            <div
              className={`order-2 min-h-0 flex-1 space-y-3.5 overflow-y-auto px-3.5 py-3.5 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-4 lg:order-1 lg:h-full lg:border-r lg:border-(--border-subtle) ${
                mapExpanded ? "hidden lg:block" : "block"
              }`}
            >
              {journey.bunchingNote && (
                <div className="flex items-center gap-2 rounded-xl border border-(--accent-border) bg-(--accent-soft) px-3.5 py-2.5 text-xs font-semibold text-(--accent-text)">
                  <Users className="size-4 shrink-0" strokeWidth={2} />
                  <span>{journey.bunchingNote}</span>
                </div>
              )}

              {cancelledLegs.length > 0 && (
                <div className="space-y-1.5 rounded-xl border border-(--danger-border) bg-(--danger-soft) px-3.5 py-3 text-xs text-(--danger-text)">
                  <p className="flex items-center gap-1.5 font-extrabold uppercase tracking-wide">
                    <AlertTriangle className="size-4 shrink-0" strokeWidth={2.2} />
                    <span>Kurs w tej trasie został odwołany</span>
                  </p>
                  <ul className="space-y-1 pl-5 text-[11px] font-medium">
                    {cancelledLegs.map((cl, idx) => (
                      <li key={`${cl.tripExternalId}-${idx}`} className="list-disc">
                        <strong className="font-bold">Linia {cl.line}</strong> (odjazd{" "}
                        <span className="font-bold tabular-nums">{toClock(cl.scheduledDepartureSeconds)}</span> z{" "}
                        {cl.board.name}
                        {cl.direction ? ` → ${cl.direction}` : ""}) — <strong>ODWOŁANY</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {journey.alerts.length > 0 && (
                <div className="space-y-1.5 rounded-xl border border-(--warn-border) bg-(--warn-soft) px-3.5 py-3 text-xs text-(--warn-text)">
                  {journey.alerts.map((alert) => (
                    <div key={alert.id}>
                      <p className="flex items-center gap-1.5 font-bold">
                        <AlertTriangle className="size-3.5 shrink-0" strokeWidth={2} />
                        <span>
                          {alert.effectLabel}: {alert.header}
                        </span>
                      </p>
                      {alert.description && (
                        <p className="mt-1 leading-5 text-(--text-secondary)">{alert.description}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {firstLeg && firstLeg.board.walkMinutes > 0 && (
                <div className="flex items-start gap-2.5 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3.5 py-2.5 text-xs text-(--text-secondary)">
                  <Footprints className="mt-0.5 size-4 shrink-0 text-(--accent)" strokeWidth={1.9} />
                  <div>
                    <span className="font-bold text-foreground tabular-nums">
                      {toClock(journey.totalDepartureSeconds)}
                    </span>{" "}
                    Wyjdź pieszo ({firstLeg.board.walkMinutes} min
                    {firstLeg.board.walkMeters > 0 ? ` · ${firstLeg.board.walkMeters} m` : ""}) →{" "}
                    <span className="font-bold text-foreground tabular-nums">
                      {toClock(firstLeg.departureSeconds)}
                    </span>{" "}
                    <Link
                      href={`/przystanek/${encodeURIComponent(firstLeg.board.externalId)}`}
                      onClick={onClose}
                      className="font-semibold text-(--accent-text) hover:underline"
                    >
                      {firstLeg.board.name}
                    </Link>{" "}
                    {formatStopPlatformLabel(firstLeg.board.externalId, firstLeg.board.platformCode) && (
                      <span className="font-mono text-[11px] text-(--text-muted)">
                        ({formatStopPlatformLabel(firstLeg.board.externalId, firstLeg.board.platformCode)})
                      </span>
                    )}
                  </div>
                </div>
              )}

              {journey.legs.map((leg, legIndex) => {
                const stops = leg.stops ?? [];
                const isCancelledLeg = cancelledTripSet.has(leg.tripExternalId);
                const accentHex = isCancelledLeg
                  ? "#71717A"
                  : leg.mode === "TRAIN"
                    ? classifyRailTrain(
                        leg.line,
                        leg.direction,
                        stops.map((s) => s.name),
                      ).colorHex
                    : lineColorHex(leg.line, leg.mode, Boolean(leg.onDemand));
                const isThreatened = leg.transferRisk === "threatened";
                const isTight = leg.transferRisk === "tight" || leg.tightTransfer;
                const planB = planBState[legIndex];

                return (
                  <div key={`${leg.tripExternalId}-${legIndex}`} className="space-y-3">
                    {legIndex > 0 && (
                      <div
                        className={`rounded-xl border px-3.5 py-3 text-xs ${
                          isThreatened
                            ? "border-(--danger-border) bg-(--danger-soft) text-(--danger-text)"
                            : isTight
                              ? "border-(--warn-border) bg-(--warn-soft) text-(--warn-text)"
                              : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary)"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-start gap-2">
                            {isThreatened ? (
                              <ShieldAlert className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
                            ) : (
                              <ArrowRightLeft className="mt-0.5 size-3.5 shrink-0" strokeWidth={2} />
                            )}
                            <div>
                              <p className="font-semibold">
                                {isThreatened
                                  ? "Przesiadka zagrożona"
                                  : isTight
                                    ? "Przesiadka na styk"
                                    : mode === "relaxed"
                                      ? "Spokojna przesiadka"
                                      : "Przesiadka"}
                                :{" "}
                                <strong className="tabular-nums">{leg.transferWaitMinutes ?? 0} min</strong>
                                {typeof leg.scheduledTransferWaitMinutes === "number" &&
                                  leg.scheduledTransferWaitMinutes !== leg.transferWaitMinutes && (
                                    <span className="ml-1 opacity-75 tabular-nums">
                                      (planowo {leg.scheduledTransferWaitMinutes} min)
                                    </span>
                                  )}
                              </p>
                              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] opacity-90">
                                {leg.transferWalkMinutes && leg.transferWalkMinutes > 0 ? (
                                  <>
                                    <span>
                                      Przejście {leg.transferWalkMinutes} min ({leg.transferWalkMeters ?? 0} m)
                                    </span>
                                    {leg.transferWalkDirection && (
                                      <span className="inline-flex items-center gap-1 font-semibold">
                                        <Compass className="size-3" strokeWidth={2} />
                                        {leg.transferWalkDirection}
                                      </span>
                                    )}
                                    <span>
                                      → <strong className="text-foreground">{leg.board.name}</strong>
                                      {formatStopPlatformLabel(leg.board.externalId, leg.board.platformCode) && (
                                        <>
                                          {" "}
                                          (
                                          <strong className="font-mono">
                                            {formatStopPlatformLabel(leg.board.externalId, leg.board.platformCode)}
                                          </strong>
                                          )
                                        </>
                                      )}
                                    </span>
                                  </>
                                ) : (
                                  <span>
                                    {leg.mode === "TRAIN" ? "Przesiadka na stacji" : "Z tego samego słupka"}
                                    {formatStopPlatformLabel(leg.board.externalId, leg.board.platformCode) && (
                                      <>
                                        {" "}
                                        (
                                        <strong className="font-mono">
                                          {formatStopPlatformLabel(leg.board.externalId, leg.board.platformCode)}
                                        </strong>
                                        )
                                      </>
                                    )}
                                  </span>
                                )}
                              </p>
                            </div>
                          </div>

                          {(isThreatened || isTight) && (
                            <button
                              type="button"
                              disabled={planB?.loading}
                              onClick={() => void loadPlanB(legIndex, leg)}
                              className="inline-flex items-center gap-1 rounded-lg border border-current/30 bg-(--bg-card) px-2.5 py-1 text-[11px] font-bold text-foreground transition hover:border-(--accent-border)"
                            >
                              <RefreshCw className={`size-3 ${planB?.loading ? "animate-spin" : ""}`} strokeWidth={2} />
                              <span>{planB?.loading ? "Szukam…" : "Pokaż Plan B"}</span>
                            </button>
                          )}
                        </div>

                        {planB && !planB.loading && (
                          <div className="mt-2.5 space-y-1.5 border-t border-current/15 pt-2.5">
                            <p className="text-[11px] font-bold text-foreground">
                              Plan B z węzła {leg.board.name}:
                            </p>
                            {planB.error ? (
                              <p className="text-[11px]">{planB.error}</p>
                            ) : planB.items.length === 0 ? (
                              <p className="text-[11px] text-(--text-secondary)">
                                Brak szybszych zapasowych odjazdów w najbliższych 90 min.
                              </p>
                            ) : (
                              planB.items.map((alt) => {
                                const hasTrainAlt = alt.lines.some((l) => l.mode === "TRAIN");
                                const parsedAlt = hasTrainAlt ? parseRailHeadsign(alt.direction) : null;
                                return (
                                  <div
                                    key={alt.journeyKey}
                                    className="flex items-center justify-between gap-2 rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2.5 py-2 text-xs text-foreground"
                                  >
                                    <div className="flex min-w-0 items-center gap-2">
                                      <div className="flex items-center gap-1">
                                        {alt.lines.map((l, i) => {
                                          const trainMeta =
                                            l.mode === "TRAIN" ? classifyRailTrain(l.line, alt.direction) : null;
                                          return (
                                            <span
                                              key={`${l.line}-${i}`}
                                              style={trainMeta ? { backgroundColor: trainMeta.colorHex } : undefined}
                                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                                trainMeta
                                                  ? "text-white"
                                                  : lineSolidBadgeClass(l.line, l.mode, l.onDemand)
                                              }`}
                                            >
                                              {l.line}
                                            </span>
                                          );
                                        })}
                                      </div>
                                      <span className="truncate text-[11px] text-(--text-secondary)">
                                        {formatStopPlatformLabel(alt.boardStopId)
                                          ? `${formatStopPlatformLabel(alt.boardStopId)} · `
                                          : ""}
                                        {parsedAlt ? parsedAlt.destination : (alt.direction ?? "do celu")}
                                      </span>
                                    </div>
                                    <span className="shrink-0 font-bold tabular-nums">
                                      {alt.departureTime} → {alt.arrivalTime}
                                    </span>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <section
                      className={`rounded-xl border p-3.5 ${
                        isCancelledLeg
                          ? "border-(--danger-border) bg-(--danger-soft)/45"
                          : "border-(--border-subtle) bg-(--bg-elevated)"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {leg.mode === "TRAIN" ? (
                            (() => {
                              const parsedTrain = parseRailHeadsign(leg.direction);
                              const trainMeta = classifyRailTrain(
                                leg.line,
                                leg.direction,
                                stops.map((s) => s.name),
                              );
                              return (
                                <>
                                  <span
                                    style={isCancelledLeg ? undefined : { backgroundColor: trainMeta.colorHex }}
                                    className={`rounded-lg px-2.5 py-0.5 text-sm font-bold text-white tabular-nums ${
                                      isCancelledLeg ? "bg-zinc-500/80 line-through opacity-75" : ""
                                    }`}
                                  >
                                    {leg.line}
                                  </span>
                                  {parsedTrain.trainCode && (
                                    <span
                                      className={`rounded-md border border-(--border-strong) bg-(--bg-card) px-1.5 py-0.5 font-mono text-[11px] font-bold text-foreground tabular-nums ${
                                        isCancelledLeg ? "line-through opacity-65" : ""
                                      }`}
                                    >
                                      {parsedTrain.trainCode}
                                    </span>
                                  )}
                                  <span
                                    className={`text-sm font-bold text-foreground ${
                                      isCancelledLeg ? "line-through opacity-65" : ""
                                    }`}
                                  >
                                    {parsedTrain.destination ?? "kierunek w aktualizacji"}
                                  </span>
                                  {parsedTrain.trainName && (
                                    <span className="text-xs font-medium text-(--text-secondary)">
                                      „{parsedTrain.trainName}”
                                    </span>
                                  )}
                                  {trainMeta.isCrossBorderDe && (
                                    <span className="rounded-md border border-[#E11D48]/40 bg-[#E11D48]/14 px-1.5 py-0.5 text-[10px] font-bold text-[#FB7185] light:text-[#BE123C]">
                                      PL ↔ DE
                                    </span>
                                  )}
                                </>
                              );
                            })()
                          ) : (
                            <>
                              <Link
                                href={`/linia/${encodeURIComponent(leg.line)}`}
                                onClick={onClose}
                                className={`rounded-lg px-2.5 py-0.5 text-sm font-bold tabular-nums transition ${
                                  isCancelledLeg
                                    ? "bg-zinc-500/80 text-white line-through opacity-75"
                                    : lineSolidBadgeClass(leg.line, leg.mode, Boolean(leg.onDemand))
                                }`}
                              >
                                {leg.line}
                              </Link>
                              <span
                                className={`text-sm font-bold text-foreground ${
                                  isCancelledLeg ? "line-through opacity-65" : ""
                                }`}
                              >
                                {leg.direction ?? "kierunek w aktualizacji"}
                              </span>
                            </>
                          )}
                          {isCancelledLeg && (
                            <span className="rounded-md bg-[#DC2626] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
                              ODWOŁANY
                            </span>
                          )}
                        </div>
                        <span className="text-xs font-medium text-(--text-secondary) tabular-nums">
                          {leg.stopsCount}{" "}
                          {leg.mode === "TRAIN"
                            ? leg.stopsCount === 1
                              ? "stacja"
                              : leg.stopsCount < 5
                                ? "stacje"
                                : "stacji"
                            : leg.stopsCount === 1
                              ? "przystanek"
                              : leg.stopsCount < 5
                                ? "przystanki"
                                : "przystanków"}
                        </span>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-(--text-secondary)">
                        <span className="rounded-md border border-(--border-subtle) bg-(--bg-card) px-2 py-0.5 font-mono font-semibold text-foreground">
                          Wsiadasz:{" "}
                          {formatStopPlatformLabel(leg.board.externalId, leg.board.platformCode) ?? leg.board.name}
                        </span>
                        <span className="rounded-md border border-(--border-subtle) bg-(--bg-card) px-2 py-0.5 font-mono text-(--text-secondary)">
                          Wysiadasz:{" "}
                          {formatStopPlatformLabel(leg.alight.externalId, leg.alight.platformCode) ?? leg.alight.name}
                        </span>
                      </div>

                      <VehicleAmenities info={leg.vehicleInfo} />

                      {leg.onDemand && (
                        <div
                          className={`mt-2.5 flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                            leg.onDemand.tooLateToOrder
                              ? "border-(--danger-border) bg-(--danger-soft) text-(--danger-text)"
                              : "border-[#7C3AED]/35 bg-[#7C3AED]/12 text-[#C4B5FD] light:text-[#5B21B6]"
                          }`}
                        >
                          <PhoneCall className="mt-0.5 size-3.5 shrink-0" strokeWidth={2} />
                          {leg.onDemand.tooLateToOrder ? (
                            <span>
                              <strong>Linia na żądanie:</strong> mniej niż {leg.onDemand.leadMinutes} min do odjazdu.
                            </span>
                          ) : (
                            <span>
                              <strong>Linia na żądanie:</strong> zamów do{" "}
                              <strong className="tabular-nums">{leg.onDemand.orderByTime}</strong> ·{" "}
                              <a
                                href={`tel:+48${leg.onDemand.phone.replace(/\s+/g, "")}`}
                                className="font-bold underline underline-offset-2 tabular-nums"
                              >
                                {leg.onDemand.phone}
                              </a>
                            </span>
                          )}
                        </div>
                      )}

                      {/* Klikalna oś przystanków odcinka */}
                      <ol
                        className="mt-3.5 ml-1.5 space-y-2 border-l-2 pl-4"
                        style={{ borderColor: `${accentHex}66` }}
                      >
                        {stops.map((stop, stopIdx) => {
                          const isFirst = stopIdx === 0;
                          const isLast = stopIdx === stops.length - 1;
                          const isEdge = isFirst || isLast;
                          return (
                            <li
                              key={`${stop.externalId}-${stopIdx}`}
                              className="relative flex items-center justify-between gap-2 text-xs"
                            >
                              <span
                                aria-hidden="true"
                                className="absolute -left-5.25 size-2.5 rounded-full"
                                style={
                                  isEdge
                                    ? { backgroundColor: accentHex }
                                    : {
                                        backgroundColor: "var(--bg-elevated)",
                                        border: `2px solid ${accentHex}`,
                                      }
                                }
                              />
                              <div className="flex min-w-0 items-center gap-2.5">
                                <span className="w-11 shrink-0 font-bold text-(--text-secondary) tabular-nums">
                                  {stop.time}
                                </span>
                                <Link
                                  href={`/przystanek/${encodeURIComponent(stop.externalId)}`}
                                  onClick={onClose}
                                  className={`truncate transition hover:text-(--accent-text) hover:underline ${
                                    isEdge ? "text-sm font-bold text-foreground" : "text-(--text-secondary)"
                                  }`}
                                >
                                  {stop.name}
                                </Link>
                              </div>
                              <Link
                                href={`/przystanek/${encodeURIComponent(stop.externalId)}`}
                                onClick={onClose}
                                className="inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-medium text-(--text-muted) transition hover:bg-(--bg-hover) hover:text-(--accent-text)"
                              >
                                <span>
                                  {isEdge
                                    ? (formatStopPlatformLabel(
                                        stop.externalId,
                                        isFirst ? leg.board.platformCode : leg.alight.platformCode,
                                      ) ?? "odjazdy")
                                    : "odjazdy"}
                                </span>
                                <ChevronRight className="size-3" strokeWidth={2} />
                              </Link>
                            </li>
                          );
                        })}
                      </ol>
                    </section>
                  </div>
                );
              })}

              {lastLeg && lastLeg.alight.walkMinutes > 0 && (
                <div className="flex items-start gap-2.5 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3.5 py-2.5 text-xs text-(--text-secondary)">
                  <Footprints className="mt-0.5 size-4 shrink-0 text-(--accent)" strokeWidth={1.9} />
                  <div>
                    <span className="font-bold text-foreground tabular-nums">
                      {toClock(lastLeg.arrivalSeconds)}
                    </span>{" "}
                    Dojście pieszo do celu ({lastLeg.alight.walkMinutes} min
                    {lastLeg.alight.walkMeters > 0 ? ` · ${lastLeg.alight.walkMeters} m` : ""}) z{" "}
                    <Link
                      href={`/przystanek/${encodeURIComponent(lastLeg.alight.externalId)}`}
                      onClick={onClose}
                      className="font-semibold text-(--accent-text) hover:underline"
                    >
                      {lastLeg.alight.name}
                    </Link>{" "}
                    →{" "}
                    <span className="font-bold text-foreground tabular-nums">
                      {toClock(journey.totalArrivalSeconds)}
                    </span>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-3.5 py-2.5 text-xs">
                <span className="flex items-center gap-1.5 text-(--text-secondary)">
                  <Clock className="size-3.5 text-(--accent)" strokeWidth={2} />
                  <span>
                    {journey.legs.some((l) => l.mode === "TRAIN")
                      ? "Nie wiesz jaki bilet kupić na tę trasę?"
                      : "Nie wiesz jaki bilet ZDiTM skasować?"}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setTicketOpen(true)}
                  className="font-bold text-(--accent-text) hover:underline"
                >
                  Sprawdź bilet
                </button>
              </div>
            </div>

            {/* Panel 2: Interaktywna mapa trasy i GPS — na mobile widoczna od razu u góry (jak w Jakdojade), z przyciskiem powiększenia */}
            <div
              className={`relative order-1 flex flex-col border-b border-(--border-subtle) bg-background p-2.5 sm:p-4 lg:order-2 lg:h-full lg:border-b-0 ${
                mapExpanded
                  ? "min-h-0 flex-1 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
                  : "h-[38dvh] min-h-56 shrink-0 lg:h-full lg:min-h-0"
              }`}
            >
              <JourneyRouteMap
                journey={journey}
                originCoord={originCoord}
                destCoord={destCoord}
                originLabel={originLabel}
                destinationLabel={destinationLabel}
                onNavigate={onClose}
                fillHeight
              />
              <button
                type="button"
                onClick={() => {
                  triggerHaptic("selection");
                  setMapExpanded((prev) => !prev);
                }}
                aria-label={mapExpanded ? "Pokaż listę przystanków" : "Powiększ mapę na cały ekran"}
                className="absolute right-4 bottom-11 z-400 inline-flex items-center gap-1 rounded-lg border border-(--border-strong) bg-(--bg-card)/95 px-2.5 py-1.5 text-[11px] font-bold text-foreground shadow-md backdrop-blur-xs transition hover:border-(--accent-border) lg:hidden"
              >
                {mapExpanded ? (
                  <>
                    <Minimize2 className="size-3.5" strokeWidth={2} />
                    <span>Lista przystanków</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="size-3.5" strokeWidth={2} />
                    <span>Pełna mapa</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {ticketOpen && <TicketAssistantModal legs={journey.legs} onClose={() => setTicketOpen(false)} />}
    </>
  );
}
