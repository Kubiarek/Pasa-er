"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, BellRing, ChevronDown, ChevronUp, Navigation, RefreshCw, ShieldAlert, X } from "lucide-react";

import { readTripAlarms, subscribeTripAlarms, type ScheduledTripAlarm } from "@/lib/favorites";
import { currentWarsawSeconds } from "@/lib/format";
import { lineColorHex, lineSolidBadgeClass } from "@/lib/line-style";
import { triggerHaptic } from "@/lib/native-bridge";
import { readActiveTrip, stopActiveTrip, subscribeActiveTrip, type ActiveTrackedTrip } from "@/lib/trip-tracker";

type PlanBAlt = {
  journeyKey: string;
  departureTime: string;
  arrivalTime: string;
  durationMinutes: number;
  lines: { line: string; mode: string; onDemand: boolean }[];
  boardStopName: string;
  boardStopId: string;
  direction: string | null;
};

type EmergencyIncident = {
  key: string;
  kind: "cancelled" | "transfer-risk" | "alert" | "alarm-warning";
  title: string;
  detail: string;
  transferLegIndex?: number;
};

const toClock = (seconds: number) => {
  const norm = ((Math.round(seconds) % 86_400) + 86_400) % 86_400;
  return `${String(Math.floor(norm / 3600)).padStart(2, "0")}:${String(Math.floor((norm % 3600) / 60)).padStart(2, "0")}`;
};

function notifyEmergencyOnce(key: string, title: string, body: string, sentRef: React.MutableRefObject<Set<string>>) {
  if (sentRef.current.has(key)) return;
  sentRef.current.add(key);
  triggerHaptic("warning");
  if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
    try {
      new Notification(title, { body, icon: "/icons/icon-192.png", tag: key });
    } catch {
      // Ignoruj ograniczenia przeglądarek mobilnych
    }
  }
}

function isAlarmDueSoon(alarm: ScheduledTripAlarm, nowSec: number, todayKey: string, todayIsoWeekday: number): boolean {
  if (!alarm.enabled) return false;
  if (alarm.oneOffDate) {
    if (alarm.oneOffDate !== todayKey) return false;
  } else if (alarm.weekdays.length > 0) {
    if (!alarm.weekdays.includes(todayIsoWeekday)) return false;
  }
  const [h, m] = alarm.time.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return false;
  const targetSec = h * 3600 + m * 60;
  const diff = targetSec - nowSec;
  // Monitorujemy alarmy na najbliższe 90 min (i do 10 min po czasie w razie opóźnień)
  return diff >= -600 && diff <= 90 * 60;
}

/**
 * Dyskretny, przypięty pasek aktywnego śledzenia podróży + strażnik alarmów zaplanowanych tras.
 * Zero spamu powiadomieniami: ostrzega WYŁĄCZNIE awaryjnie (odwołany kurs, nowe utrudnienie ZDiTM
 * na linii z trasy lub opóźnienie zagrażające przesiadce — od razu z 1-klik Planem B).
 */
export function ActiveTripBanner() {
  const [trip, setTrip] = useState<ActiveTrackedTrip | null>(null);
  const [alarms, setAlarms] = useState<ScheduledTripAlarm[]>([]);
  const [nowSec, setNowSec] = useState<number>(0);
  const [expanded, setExpanded] = useState(false);
  const [incidents, setIncidents] = useState<EmergencyIncident[]>([]);
  const [alarmWarnings, setAlarmWarnings] = useState<EmergencyIncident[]>([]);
  const [planB, setPlanB] = useState<{ loading: boolean; items: PlanBAlt[]; error?: string } | null>(null);
  const [dismissedKeys, setDismissedKeys] = useState<Set<string>>(() => new Set());
  const notifiedKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const sync = () => {
      setTrip(readActiveTrip());
      setAlarms(readTripAlarms());
      setNowSec(currentWarsawSeconds());
    };
    const t = window.setTimeout(sync, 0);
    const unsubTrip = subscribeActiveTrip(() => {
      setTrip(readActiveTrip());
      setPlanB(null);
      setIncidents([]);
    });
    const unsubAlarms = subscribeTripAlarms(() => setAlarms(readTripAlarms()));
    const clock = window.setInterval(() => setNowSec(currentWarsawSeconds()), 15_000);
    return () => {
      window.clearTimeout(t);
      unsubTrip();
      unsubAlarms();
      window.clearInterval(clock);
    };
  }, []);

  // 1. Monitoring aktywnie śledzonego przejazdu (co 35 s — sprawdza wyłącznie sytuacje awaryjne!)
  useEffect(() => {
    if (!trip) return;
    let active = true;

    async function checkLiveStatus() {
      if (!trip) return;
      const nextIncidents: EmergencyIncident[] = [];
      const lineSet = new Set(trip.journey.legs.map((l) => l.line.toUpperCase()));

      try {
        const [alertsRes, vehiclesRes] = await Promise.all([
          fetch("/api/zditm/alerts", { cache: "no-store" }).catch(() => null),
          trip.journey.legs.some((l) => l.mode !== "TRAIN")
            ? fetch("/api/zditm/vehicles", { cache: "no-store" }).catch(() => null)
            : Promise.resolve(null),
        ]);

        if (!active) return;

        if (alertsRes?.ok) {
          const ap = (await alertsRes.json()) as {
            alerts?: { id: string; header: string; severity: string; lines?: string[] }[];
          };
          for (const a of ap.alerts ?? []) {
            const matchedLine = (a.lines ?? []).find((l) => lineSet.has(l.toUpperCase()));
            if (matchedLine) {
              const key = `alert:${a.id}`;
              nextIncidents.push({
                key,
                kind: "alert",
                title: `Utrudnienie na linii ${matchedLine}`,
                detail: a.header,
              });
              notifyEmergencyOnce(key, `Utrudnienie na linii ${matchedLine}`, a.header, notifiedKeysRef);
            }
          }
        }

        if (vehiclesRes?.ok) {
          const vp = (await vehiclesRes.json()) as {
            vehicles?: { tripId: string | null; delaySeconds: number | null; line: string }[];
          };
          const byTrip = new Map<string, { delaySeconds: number | null; line: string }>();
          for (const v of vp.vehicles ?? []) {
            if (v.tripId) byTrip.set(v.tripId, { delaySeconds: v.delaySeconds, line: v.line });
          }

          for (let i = 0; i < trip.journey.legs.length - 1; i += 1) {
            const legA = trip.journey.legs[i];
            const legB = trip.journey.legs[i + 1];
            const liveA = byTrip.get(legA.tripExternalId);
            if (!liveA || liveA.delaySeconds === null) continue;
            const liveArrA = legA.scheduledArrivalSeconds + liveA.delaySeconds;
            const liveB = byTrip.get(legB.tripExternalId);
            const liveDepB = legB.scheduledDepartureSeconds + (liveB?.delaySeconds ?? 0);
            const walkSec = (legB.transferWalkMinutes ?? 0) * 60;
            const remainingTransferSec = liveDepB - liveArrA;
            if (remainingTransferSec < Math.max(90, walkSec + 30)) {
              const key = `xfer:${legA.tripExternalId}->${legB.tripExternalId}`;
              const delayMin = Math.max(1, Math.round(liveA.delaySeconds / 60));
              const title = `Przesiadka ${legA.line} → ${legB.line} zagrożona`;
              const detail = `Pojazd ${legA.line} ma +${delayMin} min opóźnienia — możesz nie zdążyć na ${legB.line} (${legB.board.name}).`;
              nextIncidents.push({ key, kind: "transfer-risk", title, detail, transferLegIndex: i + 1 });
              notifyEmergencyOnce(key, title, detail, notifiedKeysRef);
            }
          }
        }

        if (active) setIncidents(nextIncidents);
      } catch {
        // Nie przerywaj paska przy chwilowym braku sieci
      }
    }

    void checkLiveStatus();
    const timer = window.setInterval(() => void checkLiveStatus(), 35_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [trip]);

  // 2. Strażnik zaplanowanych alarmów tras (sprawdza co 90 s wyłącznie aktywne alarmy w oknie 90 min!)
  useEffect(() => {
    const enabledAlarms = alarms.filter((a) => a.enabled);
    if (enabledAlarms.length === 0) return;
    let active = true;

    async function checkScheduledAlarms() {
      const now = new Date();
      const todayKey = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Warsaw",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(now);
      const jsDay = new Date(`${todayKey}T12:00:00Z`).getUTCDay();
      const isoWeekday = jsDay === 0 ? 7 : jsDay;
      const secNow = currentWarsawSeconds();

      const due = enabledAlarms.filter((a) => isAlarmDueSoon(a, secNow, todayKey, isoWeekday)).slice(0, 2);
      if (due.length === 0) {
        if (active) setAlarmWarnings([]);
        return;
      }

      const found: EmergencyIncident[] = [];
      for (const alarm of due) {
        try {
          const res = await fetch("/api/plan/route", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              origin: alarm.origin,
              destination: alarm.destination,
              date: todayKey,
              time: alarm.time,
              timeType: alarm.timeType,
              mode: alarm.mode,
              filters: { includeTrains: Boolean(alarm.includeTrains) },
            }),
          });
          if (!res.ok || !active) continue;
          const payload = (await res.json()) as {
            skippedCancelledCount?: number;
            arriveMissed?: boolean;
            journeys?: { alerts?: { id: string; header: string }[]; hasTransferRisk?: boolean }[];
          };
          const top = payload.journeys?.[0];
          if ((payload.skippedCancelledCount ?? 0) > 0) {
            const key = `alarm-cancel:${alarm.id}:${todayKey}`;
            const title = `Alarm „${alarm.name}”: odwołany kurs na trasie`;
            const detail = `Na zaplanowanej trasie (${alarm.time}) wykryto odwołany kurs — sprawdź alternatywny odjazd.`;
            found.push({ key, kind: "alarm-warning", title, detail });
            notifyEmergencyOnce(key, title, detail, notifiedKeysRef);
          } else if (payload.arriveMissed) {
            const key = `alarm-miss:${alarm.id}:${todayKey}`;
            const title = `Alarm „${alarm.name}”: nie zdążysz na ${alarm.time}`;
            const detail = `Wyjdź natychmiast lub wybierz szybszą trasę — obecne kursy docierają po czasie.`;
            found.push({ key, kind: "alarm-warning", title, detail });
            notifyEmergencyOnce(key, title, detail, notifiedKeysRef);
          } else if (top?.alerts && top.alerts.length > 0) {
            const key = `alarm-alert:${alarm.id}:${top.alerts[0].id}`;
            const title = `Alarm „${alarm.name}”: utrudnienie ZDiTM`;
            const detail = top.alerts[0].header;
            found.push({ key, kind: "alarm-warning", title, detail });
            notifyEmergencyOnce(key, title, detail, notifiedKeysRef);
          }
        } catch {
          // Ignoruj błąd sieciowy
        }
      }
      if (active) setAlarmWarnings(found);
    }

    void checkScheduledAlarms();
    const timer = window.setInterval(() => void checkScheduledAlarms(), 90_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [alarms]);

  const loadEmergencyPlanB = async (legIndex: number) => {
    if (!trip) return;
    const prevLeg = trip.journey.legs[legIndex - 1];
    const leg = trip.journey.legs[legIndex];
    if (!prevLeg || !leg) return;
    setPlanB({ loading: true, items: [] });
    try {
      const res = await fetch("/api/plan/plan-b", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transferStopName: leg.board.name,
          transferStopId: leg.board.externalId,
          destination: trip.destinationPoint ?? { label: trip.destinationLabel },
          date: trip.journey.serviceDate,
          earliestDepartureSeconds: prevLeg.arrivalSeconds + Math.max(1, leg.transferWalkMinutes ?? 0) * 60 + 60,
          excludeTripId: leg.tripExternalId,
          mode: trip.mode,
        }),
      });
      if (!res.ok) throw new Error("Plan B failed");
      const payload = (await res.json()) as { alternatives?: PlanBAlt[] };
      setPlanB({ loading: false, items: payload.alternatives ?? [] });
    } catch {
      setPlanB({ loading: false, items: [], error: "Nie udało się pobrać alternatywy." });
    }
  };

  const visibleAlarmWarnings = alarmWarnings.filter((w) => !dismissedKeys.has(w.key));
  const visibleIncidents = incidents.filter((w) => !dismissedKeys.has(w.key));

  if (!trip && visibleAlarmWarnings.length === 0) return null;

  // Wylicz postęp przejazdu (0..100%)
  const legs = trip?.journey.legs ?? [];
  const tripStart = trip?.journey.totalDepartureSeconds ?? 0;
  const tripEnd = trip?.journey.totalArrivalSeconds ?? 1;
  const totalSpan = Math.max(60, tripEnd - tripStart);
  const progressPct = trip ? Math.max(0, Math.min(100, ((nowSec - tripStart) / totalSpan) * 100)) : 0;
  const currentLeg =
    legs.find((l) => nowSec <= l.arrivalSeconds) ?? legs[legs.length - 1] ?? null;
  const nextTransferLeg =
    currentLeg && legs.indexOf(currentLeg) < legs.length - 1 ? legs[legs.indexOf(currentLeg) + 1] : null;
  const minsLeft = trip ? Math.max(0, Math.round((tripEnd - nowSec) / 60)) : 0;

  return (
    <div className="sticky top-13 z-35 border-b border-(--border-subtle) bg-(--bg-card)/95 backdrop-blur-md sm:top-14">
      <div className="mx-auto max-w-7xl px-3.5 py-2 sm:px-6 lg:px-8">
        {/* Aktywnie śledzony przejazd — pasek postępu odcinków */}
        {trip && currentLeg && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setExpanded((p) => !p)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-(--accent) text-white">
                  <Navigation className="size-3.5" strokeWidth={2.2} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${lineSolidBadgeClass(currentLeg.line, currentLeg.mode, Boolean(currentLeg.onDemand))}`}>
                      {currentLeg.line}
                    </span>
                    <span className="truncate">{trip.destinationLabel}</span>
                    <span className="shrink-0 font-normal text-(--text-secondary) tabular-nums">
                      · {minsLeft > 0 ? `jeszcze ${minsLeft} min` : "u celu"} ({toClock(tripEnd)})
                    </span>
                  </div>
                  {nextTransferLeg && (
                    <p className="truncate text-[11px] text-(--text-secondary) tabular-nums">
                      Następna przesiadka: <strong className="text-foreground">{nextTransferLeg.board.name}</strong> →{" "}
                      <strong>{nextTransferLeg.line}</strong> o {toClock(nextTransferLeg.departureSeconds)}
                    </p>
                  )}
                </div>
                {expanded ? (
                  <ChevronUp className="size-4 shrink-0 text-(--text-muted)" strokeWidth={2} />
                ) : (
                  <ChevronDown className="size-4 shrink-0 text-(--text-muted)" strokeWidth={2} />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic("light");
                  stopActiveTrip();
                }}
                aria-label="Zakończ śledzenie przejazdu"
                title="Zakończ śledzenie"
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-(--border-subtle) bg-(--bg-elevated) px-2 text-[11px] font-semibold text-(--text-secondary) hover:border-(--border-strong) hover:text-foreground"
              >
                <X className="size-3" strokeWidth={2.2} />
                <span className="hidden sm:inline">Zakończ</span>
              </button>
            </div>

            {/* Segmentowany pasek postępu z przesiadkami */}
            <div className="relative flex h-2 w-full items-center gap-1 overflow-hidden rounded-full bg-(--bg-elevated)">
              {legs.map((leg, idx) => {
                const segStartPct = Math.max(0, ((leg.departureSeconds - tripStart) / totalSpan) * 100);
                const segEndPct = Math.min(100, ((leg.arrivalSeconds - tripStart) / totalSpan) * 100);
                const segWidth = Math.max(4, segEndPct - segStartPct);
                const hex = lineColorHex(leg.line, leg.mode, Boolean(leg.onDemand));
                return (
                  <div
                    key={`${leg.tripExternalId}-${idx}`}
                    style={{
                      position: "absolute",
                      left: `${segStartPct}%`,
                      width: `${segWidth}%`,
                      backgroundColor: hex,
                    }}
                    className="h-full rounded-full opacity-90"
                    title={`${leg.line}: ${toClock(leg.departureSeconds)} → ${toClock(leg.arrivalSeconds)}`}
                  />
                );
              })}
              {/* Znacznik aktualnej pozycji w czasie */}
              <div
                style={{ left: `calc(${progressPct}% - 4px)` }}
                className="absolute top-1/2 z-10 size-2.5 -translate-y-1/2 rounded-full border-2 border-white bg-foreground shadow"
              />
            </div>

            {expanded && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-(--text-secondary)">
                {legs.map((leg, i) => (
                  <span key={`${leg.tripExternalId}-step-${i}`} className="inline-flex items-center gap-1 rounded-md border border-(--border-subtle) bg-(--bg-elevated) px-2 py-0.5 tabular-nums">
                    <span className={`rounded px-1 py-0.25 text-[10px] font-bold ${lineSolidBadgeClass(leg.line, leg.mode, Boolean(leg.onDemand))}`}>
                      {leg.line}
                    </span>
                    <span className="text-foreground font-semibold">{toClock(leg.departureSeconds)}</span>
                    <span>{leg.board.name} → {leg.alight.name}</span>
                  </span>
                ))}
              </div>
            )}

            {/* Alerty WYŁĄCZNIE awaryjne dla śledzonej trasy */}
            {visibleIncidents.map((inc) => (
              <div
                key={inc.key}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-(--danger-border) bg-(--danger-soft) px-3 py-2 text-xs text-(--danger-text)"
              >
                <div className="flex min-w-0 items-start gap-2">
                  {inc.kind === "transfer-risk" ? (
                    <ShieldAlert className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
                  ) : (
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
                  )}
                  <div className="min-w-0">
                    <p className="font-bold">{inc.title}</p>
                    <p className="text-[11px] opacity-90">{inc.detail}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {inc.transferLegIndex !== undefined && (
                    <button
                      type="button"
                      disabled={planB?.loading}
                      onClick={() => void loadEmergencyPlanB(inc.transferLegIndex!)}
                      className="inline-flex items-center gap-1 rounded-lg border border-current/30 bg-(--bg-card) px-2.5 py-1 text-[11px] font-bold text-foreground"
                    >
                      <RefreshCw className={`size-3 ${planB?.loading ? "animate-spin" : ""}`} strokeWidth={2} />
                      <span>{planB?.loading ? "Szukam…" : "Alternatywa (Plan B)"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDismissedKeys((prev) => new Set(prev).add(inc.key))}
                    aria-label="Ukryj ostrzeżenie"
                    className="rounded p-1 hover:bg-black/10"
                  >
                    <X className="size-3.5" strokeWidth={2} />
                  </button>
                </div>
              </div>
            ))}

            {planB && !planB.loading && (
              <div className="space-y-1 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) p-2.5 text-xs">
                <p className="font-bold text-foreground">Alternatywne połączenia z węzła przesiadkowego:</p>
                {planB.error ? (
                  <p className="text-(--danger-text)">{planB.error}</p>
                ) : planB.items.length === 0 ? (
                  <p className="text-(--text-secondary)">Brak szybszych zapasowych kursów w tym oknie.</p>
                ) : (
                  planB.items.map((alt) => (
                    <div key={alt.journeyKey} className="flex items-center justify-between gap-2 rounded-lg bg-(--bg-card) px-2.5 py-1.5">
                      <div className="flex items-center gap-1.5">
                        {alt.lines.map((l, idx) => (
                          <span key={`${l.line}-${idx}`} className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${lineSolidBadgeClass(l.line, l.mode, l.onDemand)}`}>
                            {l.line}
                          </span>
                        ))}
                        <span className="truncate text-[11px] text-(--text-secondary)">{alt.direction ?? "do celu"}</span>
                      </div>
                      <span className="shrink-0 font-bold text-foreground tabular-nums">
                        {alt.departureTime} → {alt.arrivalTime}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}

        {/* Awaryjne ostrzeżenia dla zaplanowanych alarmów tras */}
        {visibleAlarmWarnings.map((warn) => (
          <div
            key={warn.key}
            className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-(--warn-border) bg-(--warn-soft) px-3 py-2 text-xs text-(--warn-text)"
          >
            <div className="flex min-w-0 items-start gap-2">
              <BellRing className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
              <div className="min-w-0">
                <p className="font-bold">{warn.title}</p>
                <p className="text-[11px] opacity-90">{warn.detail}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDismissedKeys((prev) => new Set(prev).add(warn.key))}
              aria-label="Zamknij alert alarmu"
              className="rounded p-1 hover:bg-black/10"
            >
              <X className="size-3.5" strokeWidth={2} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
