"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { JourneyRouteMap } from "./journey-route-map";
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
  transferWaitMinutes?: number;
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
  legs: DetailLeg[];
  totalDurationMinutes: number;
  totalDepartureSeconds: number;
  totalArrivalSeconds: number;
  isFastest: boolean;
  isEarliestArrival?: boolean;
  isBestArriveMatch?: boolean;
  isDirect: boolean;
  hasTightTransfer: boolean;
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

const toClock = (seconds: number) => {
  const normalized = ((Math.round(seconds) % 86_400) + 86_400) % 86_400;
  return `${String(Math.floor(normalized / 3600)).padStart(2, "0")}:${String(Math.floor((normalized % 3600) / 60)).padStart(2, "0")}`;
};

export function JourneyDetailsModal({
  journey,
  originLabel,
  destinationLabel,
  originCoord,
  destCoord,
  initialTab = "stops",
  mode,
  onClose,
}: {
  journey: DetailJourney;
  originLabel: string;
  destinationLabel: string;
  originCoord?: [number, number] | null;
  destCoord?: [number, number] | null;
  initialTab?: "stops" | "map";
  mode: "optimal" | "rush" | "relaxed";
  onClose: () => void;
}) {
  // Na telefonach (< lg) przełączamy zakładki; na tabletach/desktopie (>= lg) lista i mapa są OBOK SIEBIE!
  const [activeTab, setActiveTab] = useState<"stops" | "map">(initialTab);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const firstLeg = journey.legs[0];
  const lastLeg = journey.legs[journey.legs.length - 1];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Szczegóły połączenia ${originLabel} – ${destinationLabel}`}
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#14211d]/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex h-[92dvh] max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-[0_28px_70px_rgba(20,33,29,0.3)] sm:h-[86dvh] sm:max-h-[86dvh] sm:rounded-3xl lg:max-w-5xl">
        {/* Przyklejony nagłówek */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#e4ebe7] bg-[#f9fbfa] px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-[#5a6a63]">
              {originLabel} → {destinationLabel}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="text-xl font-bold tracking-tight text-[#14211d] tabular-nums sm:text-2xl">
                {toClock(journey.totalDepartureSeconds)} → {toClock(journey.totalArrivalSeconds)}
              </span>
              <span className="rounded-xl bg-[#e8f3ed] px-2.5 py-0.5 text-xs font-bold text-[#1f5c48] sm:text-sm">
                {journey.totalDurationMinutes} min
              </span>
              {typeof journey.arriveLateByMinutes === "number" && journey.arriveLateByMinutes > 0 && (
                <span className="rounded-xl bg-[#fff1e6] px-2.5 py-0.5 text-xs font-bold text-[#9c461f]">
                  ⏱ +{journey.arriveLateByMinutes} min po czasie
                </span>
              )}
              {typeof journey.arriveBeforeMinutes === "number" && (
                <span className="rounded-xl bg-[#eef2f6] px-2.5 py-0.5 text-xs font-semibold text-[#2c4356]">
                  {journey.arriveBeforeMinutes === 0 ? "🎯 Punktualnie" : `🎯 ${journey.arriveBeforeMinutes} min zapasu`}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij szczegóły połączenia"
            className="flex size-9 shrink-0 items-center justify-center rounded-full border border-[#d6e0da] bg-white text-sm font-bold text-[#4a5b54] transition hover:border-[#29725a] hover:bg-[#edf6f1] hover:text-[#14211d]"
          >
            ✕
          </button>
        </div>

        {/* Zakładki wyłącznie na telefonach / mniejszych ekranach (< lg) */}
        <div className="flex shrink-0 items-center gap-1 border-b border-[#e4ebe7] bg-white px-4 py-2 lg:hidden">
          <button
            type="button"
            onClick={() => setActiveTab("stops")}
            className={`flex-1 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              activeTab === "stops"
                ? "bg-[#14211d] text-white shadow-2xs"
                : "text-[#54645d] hover:bg-[#edf2ef] hover:text-[#14211d]"
            }`}
          >
            Lista przystanków
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("map")}
            className={`flex-1 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              activeTab === "map"
                ? "bg-[#29725a] text-white shadow-2xs"
                : "text-[#54645d] hover:bg-[#edf2ef] hover:text-[#14211d]"
            }`}
          >
            🗺️ Mapa trasy i GPS
          </button>
        </div>

        {/* Główny obszar: na desktopie/tablecie side-by-side (lista po lewej, mapa po prawej!), na telefonie aktywna zakładka */}
        <div className="min-h-0 flex-1 overflow-hidden lg:grid lg:grid-cols-[1fr_1.05fr]">
          {/* Panel 1: Pełna lista przystanków i przesiadek */}
          <div
            className={`h-full space-y-4 overflow-y-auto px-4 py-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-5 lg:border-r lg:border-[#e4ebe7] ${
              activeTab === "stops" ? "block" : "hidden lg:block"
            }`}
          >
            {journey.bunchingNote && (
              <div className="rounded-2xl border border-[#cde6d9] bg-[#eef8f3] px-4 py-2.5 text-xs font-semibold text-[#1d5a44]">
                💺 {journey.bunchingNote}
              </div>
            )}

            {journey.alerts.length > 0 && (
              <div className="space-y-1.5 rounded-2xl border border-[#ebd0b8] bg-[#fff7f0] px-4 py-3 text-xs text-[#7c3b1c]">
                {journey.alerts.map((alert) => (
                  <div key={alert.id}>
                    <p className="font-bold">⚠️ {alert.effectLabel}: {alert.header}</p>
                    {alert.description && <p className="mt-0.5 leading-5 text-[#5e3a2d]">{alert.description}</p>}
                  </div>
                ))}
              </div>
            )}

            {firstLeg && firstLeg.board.walkMinutes > 0 && (
              <div className="rounded-2xl border border-[#dce6e0] bg-[#f3f7f5] px-4 py-3 text-xs font-medium text-[#3b4d46]">
                <span className="mr-1.5 font-bold text-[#14211d] tabular-nums">
                  {toClock(journey.totalDepartureSeconds)}
                </span>
                🚶 <strong>Wyjdź pieszo</strong> (ok. {firstLeg.board.walkMinutes} min
                {firstLeg.board.walkMeters > 0 ? ` · ${firstLeg.board.walkMeters} m` : ""}) →{" "}
                <span className="font-bold text-[#14211d] tabular-nums">{toClock(firstLeg.departureSeconds)}</span>{" "}
                przystanek{" "}
                <Link
                  href={`/przystanek/${encodeURIComponent(firstLeg.board.externalId)}`}
                  onClick={onClose}
                  className="font-bold text-[#1f5c48] underline underline-offset-2"
                >
                  {firstLeg.board.name}
                </Link>
              </div>
            )}

            {journey.legs.map((leg, legIndex) => {
              const stops = leg.stops ?? [];
              const railColor = leg.onDemand
                ? "border-[#b5a3e3]"
                : leg.mode === "TRAM"
                  ? "border-[#93b4f5]"
                  : "border-[#8dc9ae]";
              const solidDot = leg.onDemand
                ? "bg-[#5b3ca8]"
                : leg.mode === "TRAM"
                  ? "bg-[#2563eb]"
                  : "bg-[#1f7a5a]";
              const hollowDot = leg.onDemand
                ? "border-[#9982d4] bg-white"
                : leg.mode === "TRAM"
                  ? "border-[#6091f2] bg-white"
                  : "border-[#6bb494] bg-white";

              return (
                <div key={`${leg.tripExternalId}-${legIndex}`} className="space-y-3.5">
                  {legIndex > 0 && (
                    <div
                      className={`rounded-2xl px-4 py-3 text-xs font-medium ${
                        leg.tightTransfer
                          ? "border border-[#efc8b9] bg-[#fff4ee] text-[#8d371c]"
                          : mode === "relaxed"
                            ? "border border-[#d1e7db] bg-[#eef8f3] text-[#1e5742]"
                            : "border border-[#f2d6a8] bg-[#fffaf0] text-[#7c450d]"
                      }`}
                    >
                      <span className="mr-1 font-bold">⇄</span>
                      {leg.tightTransfer
                        ? "Przesiadka na styk: "
                        : mode === "relaxed"
                          ? "Spokojna przesiadka: "
                          : "Przesiadka: "}
                      <strong>{leg.transferWaitMinutes ?? 3} min</strong>
                      {leg.transferWalkMinutes && leg.transferWalkMinutes > 0
                        ? ` · przejście ok. ${leg.transferWalkMinutes} min (${leg.transferWalkMeters ?? 0} m) na ${leg.board.name} (stan. ${leg.board.externalId})`
                        : " · z tego samego słupka"}
                    </div>
                  )}

                  <section className="rounded-2xl border border-[#e3eae6] bg-[#fbfcfb] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/linia/${encodeURIComponent(leg.line)}`}
                          onClick={onClose}
                          className={`rounded-lg px-2.5 py-1 text-sm font-bold text-white transition ${
                            leg.onDemand
                              ? "bg-[#5b3ca8] hover:bg-[#492e8a]"
                              : leg.mode === "TRAM"
                                ? "bg-[#2563eb] hover:bg-[#1d4ed8]"
                                : "bg-[#1f7a5a] hover:bg-[#186047]"
                          }`}
                        >
                          Linia {leg.line}
                        </Link>
                        <span className="text-sm font-bold text-[#14211d]">
                          {leg.direction ?? "kierunek w aktualizacji"}
                        </span>
                      </div>
                      <span className="text-xs font-semibold text-[#5b6c65]">
                        {leg.stopsCount}{" "}
                        {leg.stopsCount === 1 ? "przystanek" : leg.stopsCount < 5 ? "przystanki" : "przystanków"}
                      </span>
                    </div>

                    <VehicleAmenities info={leg.vehicleInfo} />

                    {leg.onDemand && (
                      <div
                        className={`mt-2.5 rounded-xl px-3 py-2 text-xs ${
                          leg.onDemand.tooLateToOrder
                            ? "border border-[#ebc8b8] bg-[#fff5f0] text-[#8d371c]"
                            : "border border-[#d8cef2] bg-[#f5f2fc] text-[#442a80]"
                        }`}
                      >
                        {leg.onDemand.tooLateToOrder ? (
                          <span>
                            <strong>📞 Linia na żądanie:</strong> za mało czasu na zamówienie (&lt;{" "}
                            {leg.onDemand.leadMinutes} min).
                          </span>
                        ) : (
                          <span>
                            <strong>📞 Linia na żądanie:</strong> zamów do <strong>{leg.onDemand.orderByTime}</strong> ·{" "}
                            <a
                              href={`tel:+48${leg.onDemand.phone.replace(/\s+/g, "")}`}
                              className="font-bold underline underline-offset-2"
                            >
                              tel. {leg.onDemand.phone}
                            </a>
                          </span>
                        )}
                      </div>
                    )}

                    {/* Klikalna oś wszystkich przystanków tego odcinka */}
                    <ol className={`mt-4 ml-1 space-y-2 border-l-2 pl-4 ${railColor}`}>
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
                              className={`absolute -left-[21px] size-2.5 rounded-full ${
                                isEdge ? solidDot : `border-2 ${hollowDot}`
                              }`}
                            />
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span className="w-11 shrink-0 font-bold text-[#52625b] tabular-nums">{stop.time}</span>
                              <Link
                                href={`/przystanek/${encodeURIComponent(stop.externalId)}`}
                                onClick={onClose}
                                className={`truncate transition hover:text-[#29725a] hover:underline ${
                                  isEdge ? "text-sm font-bold text-[#14211d]" : "text-[#42524b]"
                                }`}
                              >
                                {stop.name}
                              </Link>
                            </div>
                            <Link
                              href={`/przystanek/${encodeURIComponent(stop.externalId)}`}
                              onClick={onClose}
                              className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[#6e7d76] transition hover:bg-[#e8f3ed] hover:text-[#1f5c48]"
                            >
                              {isEdge ? `stan. ${stop.externalId} →` : "odjazdy →"}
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
              <div className="rounded-2xl border border-[#dce6e0] bg-[#f3f7f5] px-4 py-3 text-xs font-medium text-[#3b4d46]">
                <span className="mr-1.5 font-bold text-[#14211d] tabular-nums">
                  {toClock(lastLeg.arrivalSeconds)}
                </span>
                🚶 <strong>Dojście pieszo do celu</strong> (ok. {lastLeg.alight.walkMinutes} min
                {lastLeg.alight.walkMeters > 0 ? ` · ${lastLeg.alight.walkMeters} m` : ""}) z przystanku{" "}
                <Link
                  href={`/przystanek/${encodeURIComponent(lastLeg.alight.externalId)}`}
                  onClick={onClose}
                  className="font-bold text-[#1f5c48] underline underline-offset-2"
                >
                  {lastLeg.alight.name}
                </Link>{" "}
                → <span className="font-bold text-[#14211d] tabular-nums">{toClock(journey.totalArrivalSeconds)}</span>
              </div>
            )}
          </div>

          {/* Panel 2 (Side panel na desktop/tablet, pełna zakładka na telefonie): Interaktywna mapa trasy i GPS */}
          <div
            className={`h-full flex-col bg-[#f9fbfa] p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-5 ${
              activeTab === "map" ? "flex" : "hidden lg:flex"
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
          </div>
        </div>
      </div>
    </div>
  );
}
