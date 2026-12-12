"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  LocateFixed,
  Navigation,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  X,
} from "lucide-react";

import type { DetailJourney } from "@/components/journey-details-modal";
import { currentWarsawSeconds } from "@/lib/format";
import { lineColorHex, lineSolidBadgeClass } from "@/lib/line-style";
import { triggerHaptic } from "@/lib/native-bridge";
import {
  DEFAULT_NOTIFICATION_PREFS,
  readActiveTrip,
  readNotificationPrefs,
  readPlannedTrips,
  removePlannedTrip,
  startActiveTrip,
  stopActiveTrip,
  subscribeActiveTrip,
  subscribeNotificationPrefs,
  subscribePlannedTrips,
  type ActiveTrackedTrip,
  type NotificationPreferences,
  type PlannedTrip,
} from "@/lib/trip-tracker";

type EmergencyIncident = {
  key: string;
  kind: "cancelled" | "transfer-risk" | "alert" | "planned-warning";
  title: string;
  detail: string;
  transferLegIndex?: number;
};

type MissedAlternativesState = {
  loading: boolean;
  fromLabel: string;
  journeys: DetailJourney[];
  error?: string;
};

const toClock = (seconds: number) => {
  const norm = ((Math.round(seconds) % 86_400) + 86_400) % 86_400;
  return `${String(Math.floor(norm / 3600)).padStart(2, "0")}:${String(Math.floor((norm % 3600) / 60)).padStart(2, "0")}`;
};

const toTodayWarsaw = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

const toNowWarsawHHMM = () =>
  new Intl.DateTimeFormat("pl-PL", {
    timeZone: "Europe/Warsaw",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function sendSystemNotificationOnce(
  key: string,
  title: string,
  body: string,
  prefs: NotificationPreferences,
  sentRef: React.MutableRefObject<Set<string>>,
  haptic: "warning" | "light" = "warning",
) {
  if (sentRef.current.has(key)) return;
  sentRef.current.add(key);
  triggerHaptic(haptic);
  if (
    prefs.browserNotifications &&
    typeof window !== "undefined" &&
    "Notification" in window &&
    Notification.permission === "granted"
  ) {
    try {
      new Notification(title, { body, icon: "/icons/icon-192.png", tag: key });
    } catch {
      // Ignoruj ograniczenia przeglądarki mobilnej
    }
  }
}

/**
 * Przypięty pasek aktywnego trybu „Jedź” (z GPS, progresem odcinków, alertami awaryjnymi
 * oraz 1-klikowym „Nie zdążyłem” z doborem alternatywy od bieżącego etapu/pozycji)
 * + strażnik zaplanowanych podróży z `/zaplanowane`.
 */
export function ActiveTripBanner() {
  const [trip, setTrip] = useState<ActiveTrackedTrip | null>(null);
  const [plannedTrips, setPlannedTrips] = useState<PlannedTrip[]>([]);
  const [prefs, setPrefs] = useState<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFS);
  const [nowSec, setNowSec] = useState<number>(0);
  const [nowMs, setNowMs] = useState<number>(0);
  const [expanded, setExpanded] = useState(false);

  const [userGps, setUserGps] = useState<{ lat: number; lon: number; accuracy: number } | null>(null);
  const [liveDelayByTripId, setLiveDelayByTripId] = useState<Record<string, number | null>>({});
  const [incidents, setIncidents] = useState<EmergencyIncident[]>([]);
  const [plannedWarnings, setPlannedWarnings] = useState<EmergencyIncident[]>([]);
  const [missedAlts, setMissedAlts] = useState<MissedAlternativesState | null>(null);
  const [dismissedKeys, setDismissedKeys] = useState<Set<string>>(() => new Set());
  const notifiedKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const sync = () => {
      setTrip(readActiveTrip());
      setPlannedTrips(readPlannedTrips());
      setPrefs(readNotificationPrefs());
      setNowSec(currentWarsawSeconds());
      setNowMs(Date.now());
    };
    const t = window.setTimeout(sync, 0);
    const u1 = subscribeActiveTrip(() => {
      setTrip(readActiveTrip());
      setMissedAlts(null);
      setIncidents([]);
      setLiveDelayByTripId({});
    });
    const u2 = subscribePlannedTrips(() => setPlannedTrips(readPlannedTrips()));
    const u3 = subscribeNotificationPrefs(() => setPrefs(readNotificationPrefs()));
    const clock = window.setInterval(() => {
      setNowSec(currentWarsawSeconds());
      setNowMs(Date.now());
    }, 15_000);
    return () => {
      window.clearTimeout(t);
      u1();
      u2();
      u3();
      window.clearInterval(clock);
    };
  }, []);

  // Opcjonalne śledzenie pozycji GPS użytkownika podczas aktywnego trybu „Jedź”
  useEffect(() => {
    if (!trip || !prefs.useGpsTracking || typeof navigator === "undefined" || !navigator.geolocation) {
      return;
    }
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setUserGps({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        });
      },
      () => {
        // Jeśli użytkownik odmówił GPS, działamy płynnie w oparciu o czas rozkładowy i GPS pojazdu
      },
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 10_000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [prefs.useGpsTracking, trip]);

  // 1. Monitoring aktywnie śledzonego przejazdu (co 35 s — alerty ZDiTM + opóźnienia GPS pojazdów)
  useEffect(() => {
    if (!trip) return;
    let active = true;

    async function checkLiveStatus() {
      if (!trip) return;
      const nextIncidents: EmergencyIncident[] = [];
      const lineSet = new Set(trip.journey.legs.map((l) => l.line.toUpperCase()));

      try {
        const [alertsRes, vehiclesRes] = await Promise.all([
          prefs.warnOnDisruptions ? fetch("/api/zditm/alerts", { cache: "no-store" }).catch(() => null) : Promise.resolve(null),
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
              sendSystemNotificationOnce(key, `Utrudnienie na linii ${matchedLine}`, a.header, prefs, notifiedKeysRef);
            }
          }
        }

        if (vehiclesRes?.ok) {
          const vp = (await vehiclesRes.json()) as {
            vehicles?: { tripId: string | null; delaySeconds: number | null; line: string }[];
          };
          const byTrip = new Map<string, { delaySeconds: number | null; line: string }>();
          const delayMap: Record<string, number | null> = {};
          for (const v of vp.vehicles ?? []) {
            if (v.tripId) {
              byTrip.set(v.tripId, { delaySeconds: v.delaySeconds, line: v.line });
              delayMap[v.tripId] = v.delaySeconds;
            }
          }
          setLiveDelayByTripId(delayMap);

          if (prefs.warnOnTransferRisk) {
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
                sendSystemNotificationOnce(key, title, detail, prefs, notifiedKeysRef);
              }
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
  }, [prefs, trip]);

  // 2. Strażnik zaplanowanych podróży (`/zaplanowane`): przypomnienie X min przed wyjazdem + monitoring odwołań i alertów!
  useEffect(() => {
    if (plannedTrips.length === 0) return;
    let active = true;

    async function checkPlannedTrips() {
      const now = Date.now();
      const leadMs = prefs.reminderLeadMinutes * 60_000;
      const foundWarnings: EmergencyIncident[] = [];

      // Sprawdzaj podróże w oknie przypomnienia (do leadMs przed wyjazdem i 15 min po)
      const inWindow = plannedTrips
        .filter((p) => p.departureEpochMs - now <= leadMs && p.departureEpochMs - now >= -15 * 60_000)
        .slice(0, 3);

      for (const p of inWindow) {
        const minsUntil = Math.max(0, Math.round((p.departureEpochMs - now) / 60_000));
        const linesLabel = p.journey.legs.map((l) => l.line).join(" → ");
        const depClock = toClock(p.journey.totalDepartureSeconds);

        // 1 czyste przypomnienie przed wyjazdem
        sendSystemNotificationOnce(
          `planned-reminder:${p.id}`,
          `Zaplanowana podróż za ${minsUntil > 0 ? `${minsUntil} min` : "chwilę"}`,
          `${linesLabel}: ${p.originLabel} → ${p.destinationLabel} (odjazd ${depClock})`,
          prefs,
          notifiedKeysRef,
          "light",
        );

        // Sprawdź awaryjnie utrudnienia ZDiTM / odwołania dla tej zaplanowanej podróży
        if (prefs.warnOnCancelled || prefs.warnOnDisruptions) {
          try {
            const res = await fetch("/api/plan/route", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                origin: p.originPoint ?? { label: p.originLabel },
                destination: p.destinationPoint ?? { label: p.destinationLabel },
                date: p.journey.serviceDate ?? toTodayWarsaw(),
                time: depClock,
                timeType: "depart",
                mode: p.mode,
              }),
            });
            if (!res.ok || !active) continue;
            const payload = (await res.json()) as {
              skippedCancelledCount?: number;
              journeys?: { alerts?: { id: string; header: string }[] }[];
            };
            if (prefs.warnOnCancelled && (payload.skippedCancelledCount ?? 0) > 0) {
              const key = `planned-cancel:${p.id}`;
              const title = `Odwołany kurs w zaplanowanej podróży (${depClock})`;
              const detail = `Sprawdź alternatywny odjazd na trasie ${p.originLabel} → ${p.destinationLabel}.`;
              foundWarnings.push({ key, kind: "planned-warning", title, detail });
              sendSystemNotificationOnce(key, title, detail, prefs, notifiedKeysRef);
            } else if (prefs.warnOnDisruptions && payload.journeys?.[0]?.alerts?.length) {
              const al = payload.journeys[0].alerts[0];
              const key = `planned-alert:${p.id}:${al.id}`;
              const title = `Utrudnienie na zaplanowanej trasie (${linesLabel})`;
              foundWarnings.push({ key, kind: "planned-warning", title, detail: al.header });
              sendSystemNotificationOnce(key, title, al.header, prefs, notifiedKeysRef);
            }
          } catch {
            // Ignoruj błąd sieci
          }
        }
      }

      if (active) setPlannedWarnings(foundWarnings);
    }

    void checkPlannedTrips();
    const timer = window.setInterval(() => void checkPlannedTrips(), 90_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [plannedTrips, prefs]);

  // Ciche powiadomienie o zbliżającej się przesiadce w trakcie „Jedź” (jeśli włączone w ustawieniach)
  useEffect(() => {
    if (!trip || !prefs.liveProgressUpdates || nowSec === 0) return;
    const legs = trip.journey.legs;
    for (let i = 0; i < legs.length - 1; i += 1) {
      const leg = legs[i];
      const nextLeg = legs[i + 1];
      const secToAlight = leg.arrivalSeconds - nowSec;
      if (secToAlight > 0 && secToAlight <= 180) {
        sendSystemNotificationOnce(
          `progress-xfer:${trip.id}:${i}`,
          `Zbliżasz się do przesiadki (${leg.alight.name})`,
          `Wysiądź z ${leg.line} i przesiądź się na ${nextLeg.line} o ${toClock(nextLeg.departureSeconds)}.`,
          prefs,
          notifiedKeysRef,
          "light",
        );
      }
    }
  }, [nowSec, prefs, trip]);

  /**
   * Inteligentne „Nie zdążyłem”:
   * Wykrywa, na którym etapie jesteś (np. uciekła Ci 2. z 3 przesiadek na przystanku X,
   * albo używa Twojej aktualnej pozycji GPS!), i od razu dobiera najlepsze alternatywne połączenia od TERAZ do celu!
   */
  const handleMissedConnection = async (forcedLegIdx?: number) => {
    if (!trip) return;
    triggerHaptic("warning");

    const legs = trip.journey.legs;
    const activeIdx =
      forcedLegIdx ??
      (() => {
        const idx = legs.findIndex((l) => nowSec <= l.arrivalSeconds);
        return idx >= 0 ? idx : legs.length - 1;
      })();
    const activeLeg = legs[activeIdx] ?? legs[0];

    // Jeśli mamy dokładny GPS użytkownika (< 250 m) i użytkownik jest w terenie, startujemy z aktualnej lokalizacji GPS;
    // w przeciwnym razie startujemy dokładnie z przystanku, na którym uciekł pojazd (np. przystanek 2. z 3 przesiadek!).
    const useLiveGpsOrigin = Boolean(userGps && userGps.accuracy <= 250);
    const originPoint = useLiveGpsOrigin
      ? {
          label: `Moja lokalizacja (okolice ${activeLeg.board.name})`,
          latitude: userGps!.lat,
          longitude: userGps!.lon,
        }
      : {
          label: activeLeg.board.name,
          stopName: activeLeg.board.name,
          stopId: activeLeg.board.externalId,
        };

    const fromDisplay = useLiveGpsOrigin
      ? `Twoja pozycja GPS (etap ${activeIdx + 1}/${legs.length})`
      : `${activeLeg.board.name} (etap ${activeIdx + 1}/${legs.length})`;

    setMissedAlts({ loading: true, fromLabel: fromDisplay, journeys: [] });

    try {
      const res = await fetch("/api/plan/route", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin: originPoint,
          destination: trip.destinationPoint ?? { label: trip.destinationLabel },
          date: toTodayWarsaw(),
          time: toNowWarsawHHMM(),
          timeType: "depart",
          mode: trip.mode,
          filters: { includeTrains: legs.some((l) => l.mode === "TRAIN") },
        }),
      });
      const payload = (await res.json()) as { journeys?: DetailJourney[]; error?: string };
      if (!res.ok) {
        setMissedAlts({
          loading: false,
          fromLabel: fromDisplay,
          journeys: [],
          error: payload.error ?? "Nie udało się dobrać alternatywy.",
        });
        return;
      }
      // Odfiltruj identyczny kurs, który właśnie uciekł
      const missedTripId = activeLeg.tripExternalId;
      const fresh = (payload.journeys ?? [])
        .filter((j) => j.legs[0]?.tripExternalId !== missedTripId)
        .slice(0, 4);
      setMissedAlts({
        loading: false,
        fromLabel: fromDisplay,
        journeys: fresh.length > 0 ? fresh : (payload.journeys ?? []).slice(0, 4),
      });
    } catch {
      setMissedAlts({
        loading: false,
        fromLabel: fromDisplay,
        journeys: [],
        error: "Brak połączenia z serwerem planera.",
      });
    }
  };

  // Najbliższa zaplanowana podróż w oknie <= 20 min przed wyjazdem (gdy nie jedziemy jeszcze aktywnie)
  const imminentPlanned =
    !trip && nowMs > 0
      ? plannedTrips.find(
          (p) =>
            !dismissedKeys.has(`imminent:${p.id}`) &&
            p.departureEpochMs - nowMs <= 20 * 60_000 &&
            p.departureEpochMs - nowMs >= -10 * 60_000,
        ) ?? null
      : null;

  const visiblePlannedWarnings = plannedWarnings.filter((w) => !dismissedKeys.has(w.key));
  const visibleIncidents = incidents.filter((w) => !dismissedKeys.has(w.key));

  if (!trip && !imminentPlanned && visiblePlannedWarnings.length === 0) return null;

  // Wylicz postęp przejazdu (0..100%) + aktualny etap + status GPS
  const legs = trip?.journey.legs ?? [];
  const tripStart = trip?.journey.totalDepartureSeconds ?? 0;
  const tripEnd = trip?.journey.totalArrivalSeconds ?? 1;
  const totalSpan = Math.max(60, tripEnd - tripStart);
  const progressPct = trip ? Math.max(0, Math.min(100, ((nowSec - tripStart) / totalSpan) * 100)) : 0;

  const currentLegIdx = legs.length > 0 ? Math.max(0, legs.findIndex((l) => nowSec <= l.arrivalSeconds)) : 0;
  const currentLeg = legs[currentLegIdx] ?? legs[legs.length - 1] ?? null;
  const nextTransferLeg = currentLeg && currentLegIdx < legs.length - 1 ? legs[currentLegIdx + 1] : null;
  const minsLeft = trip ? Math.max(0, Math.round((tripEnd - nowSec) / 60)) : 0;

  // Wykryj bieżącą fazę podróży (przed odjazdem / w pojeździe / po przyjeździe) + odległość GPS od przystanku
  const currentDelaySec = currentLeg ? (liveDelayByTripId[currentLeg.tripExternalId] ?? null) : null;
  const effectiveBoardDep = currentLeg
    ? currentLeg.scheduledDepartureSeconds + (currentDelaySec ?? 0)
    : 0;
  const isBeforeCurrentBoarding = Boolean(currentLeg && nowSec < effectiveBoardDep);
  const isTripFinished = Boolean(trip && nowSec > tripEnd + 60);

  const distToBoardMeters = (() => {
    if (!userGps || !currentLeg?.stops?.[0]) return null;
    return Math.round(haversineMeters(userGps.lat, userGps.lon, currentLeg.stops[0].lat, currentLeg.stops[0].lon));
  })();

  const phaseText = (() => {
    if (!currentLeg) return "";
    if (isTripFinished) return "Powinieneś być u celu — możesz zakończyć śledzenie";
    if (isBeforeCurrentBoarding) {
      const minToBoard = Math.max(1, Math.round((effectiveBoardDep - nowSec) / 60));
      const distStr = distToBoardMeters !== null && distToBoardMeters < 2500 ? ` · ${distToBoardMeters} m do przystanku` : "";
      return `Wsiadasz za ${minToBoard} min (${currentLeg.board.name}${distStr})`;
    }
    if (nextTransferLeg) {
      return `Przesiadka na ${nextTransferLeg.board.name} → ${nextTransferLeg.line} o ${toClock(nextTransferLeg.departureSeconds)}`;
    }
    return `W trasie do: ${currentLeg.alight.name} (${toClock(currentLeg.arrivalSeconds)})`;
  })();

  return (
    <div className="sticky top-13 z-35 border-b border-(--border-subtle) bg-(--bg-card)/95 backdrop-blur-md sm:top-14">
      <div className="mx-auto max-w-7xl px-3.5 py-2 sm:px-6 lg:px-8">
        {/* Aktywnie śledzony przejazd („Jedź”) */}
        {trip && currentLeg && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setExpanded((p) => !p)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-(--accent) text-white">
                  <Navigation className="size-3.5" strokeWidth={2.2} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${lineSolidBadgeClass(
                        currentLeg.line,
                        currentLeg.mode,
                        Boolean(currentLeg.onDemand),
                      )}`}
                    >
                      {currentLeg.line}
                    </span>
                    <span className="truncate">{trip.destinationLabel}</span>
                    {legs.length > 1 && (
                      <span className="shrink-0 rounded bg-(--bg-elevated) px-1.5 py-px text-[10px] font-semibold text-(--text-secondary) tabular-nums">
                        etap {currentLegIdx + 1}/{legs.length}
                      </span>
                    )}
                    <span className="shrink-0 font-normal text-(--text-secondary) tabular-nums">
                      · {minsLeft > 0 ? `jeszcze ${minsLeft} min` : "u celu"} ({toClock(tripEnd)})
                    </span>
                  </div>
                  <p className="flex items-center gap-1 truncate text-[11px] text-(--text-secondary) tabular-nums">
                    {userGps && <LocateFixed className="size-3 shrink-0 text-(--accent)" strokeWidth={2} />}
                    <span className="truncate">{phaseText}</span>
                  </p>
                </div>
                {expanded ? (
                  <ChevronUp className="size-4 shrink-0 text-(--text-muted)" strokeWidth={2} />
                ) : (
                  <ChevronDown className="size-4 shrink-0 text-(--text-muted)" strokeWidth={2} />
                )}
              </button>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={missedAlts?.loading}
                  onClick={() => void handleMissedConnection()}
                  title="Dobierz alternatywne połączenie od Twojego aktualnego miejsca / przesiadki"
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-(--warn-border) bg-(--warn-soft) px-2 text-[11px] font-bold text-(--warn-text) transition hover:brightness-110 disabled:opacity-50"
                >
                  <RotateCcw className={`size-3 ${missedAlts?.loading ? "animate-spin" : ""}`} strokeWidth={2.2} />
                  <span>Nie zdążyłem</span>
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
              <div
                style={{ left: `calc(${progressPct}% - 4px)` }}
                className="absolute top-1/2 z-10 size-2.5 -translate-y-1/2 rounded-full border-2 border-white bg-foreground shadow"
              />
            </div>

            {expanded && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-(--text-secondary)">
                {legs.map((leg, i) => (
                  <span
                    key={`${leg.tripExternalId}-step-${i}`}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 tabular-nums ${
                      i === currentLegIdx
                        ? "border-(--accent-border) bg-(--accent-soft) text-foreground"
                        : "border-(--border-subtle) bg-(--bg-elevated)"
                    }`}
                  >
                    <span
                      className={`rounded px-1 py-px text-[10px] font-bold ${lineSolidBadgeClass(
                        leg.line,
                        leg.mode,
                        Boolean(leg.onDemand),
                      )}`}
                    >
                      {leg.line}
                    </span>
                    <span className="font-semibold text-foreground">{toClock(leg.departureSeconds)}</span>
                    <span>
                      {leg.board.name} → {leg.alight.name}
                    </span>
                  </span>
                ))}
              </div>
            )}

            {/* Alternatywy po kliknięciu „Nie zdążyłem” (dobrane od bieżącej pozycji GPS lub aktualnej przesiadki!) */}
            {missedAlts && (
              <div className="space-y-1.5 rounded-xl border border-(--border-strong) bg-(--bg-elevated) p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-foreground">
                    Alternatywa od: <span className="text-(--accent-text)">{missedAlts.fromLabel}</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setMissedAlts(null)}
                    aria-label="Zamknij alternatywy"
                    className="rounded p-0.5 text-(--text-muted) hover:text-foreground"
                  >
                    <X className="size-3.5" strokeWidth={2} />
                  </button>
                </div>

                {missedAlts.loading ? (
                  <p className="flex items-center gap-1.5 py-1 text-(--text-secondary)">
                    <RefreshCw className="size-3.5 animate-spin" />
                    <span>Dobieram najbliższe połączenia z Twojego miejsca…</span>
                  </p>
                ) : missedAlts.error ? (
                  <p className="text-(--danger-text)">{missedAlts.error}</p>
                ) : missedAlts.journeys.length === 0 ? (
                  <p className="text-(--text-secondary)">Nie znaleziono szybszego połączenia w tej chwili.</p>
                ) : (
                  <div className="space-y-1.5">
                    {missedAlts.journeys.map((alt, idx) => (
                      <div
                        key={`missed-${idx}-${alt.totalDepartureSeconds}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2.5 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-foreground tabular-nums">
                              {toClock(alt.legs[0]?.departureSeconds ?? alt.totalDepartureSeconds)} →{" "}
                              {toClock(alt.legs[alt.legs.length - 1]?.arrivalSeconds ?? alt.totalArrivalSeconds)}
                            </span>
                            <span className="text-[11px] text-(--text-secondary) tabular-nums">
                              ({alt.totalDurationMinutes} min)
                            </span>
                            {alt.legs.map((l, li) => (
                              <span
                                key={`${l.tripExternalId}-${li}`}
                                className={`rounded px-1.5 py-px text-[10px] font-bold ${lineSolidBadgeClass(
                                  l.line,
                                  l.mode,
                                  Boolean(l.onDemand),
                                )}`}
                              >
                                {l.line}
                              </span>
                            ))}
                          </div>
                          {alt.legs[0] && (
                            <p className="mt-0.5 truncate text-[11px] text-(--text-secondary)">
                              Wsiądź na: <strong className="text-foreground">{alt.legs[0].board.name}</strong>
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic("success");
                            startActiveTrip({
                              originLabel: alt.legs[0]?.board.name ?? missedAlts.fromLabel,
                              destinationLabel: trip.destinationLabel,
                              originPoint: alt.legs[0]
                                ? { label: alt.legs[0].board.name, stopName: alt.legs[0].board.name }
                                : trip.originPoint,
                              destinationPoint: trip.destinationPoint,
                              mode: trip.mode,
                              journey: alt,
                            });
                            setMissedAlts(null);
                          }}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-(--accent) px-2.5 text-[11px] font-bold text-white hover:bg-(--accent-hover)"
                        >
                          <Navigation className="size-3" strokeWidth={2.2} />
                          <span>Jedź tą trasą</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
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
                      disabled={missedAlts?.loading}
                      onClick={() => void handleMissedConnection(inc.transferLegIndex)}
                      className="inline-flex items-center gap-1 rounded-lg border border-current/30 bg-(--bg-card) px-2.5 py-1 text-[11px] font-bold text-foreground"
                    >
                      <RefreshCw className={`size-3 ${missedAlts?.loading ? "animate-spin" : ""}`} strokeWidth={2} />
                      <span>Dobierz alternatywę</span>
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
          </div>
        )}

        {/* Zbliżająca się zaplanowana podróż (<= 20 min do odjazdu) -> 1-klik przejście w „Jedź” */}
        {imminentPlanned && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-(--accent-border) bg-(--accent-soft) px-3 py-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <CalendarClock className="size-4 shrink-0 text-(--accent-text)" strokeWidth={2} />
              <div className="min-w-0">
                <p className="truncate font-bold text-foreground">
                  Zbliża się zaplanowana podróż ({toClock(imminentPlanned.journey.totalDepartureSeconds)})
                </p>
                <p className="truncate text-[11px] text-(--text-secondary)">
                  {imminentPlanned.journey.legs.map((l) => l.line).join(" → ")} · {imminentPlanned.originLabel} →{" "}
                  {imminentPlanned.destinationLabel}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic("success");
                  startActiveTrip({
                    originLabel: imminentPlanned.originLabel,
                    destinationLabel: imminentPlanned.destinationLabel,
                    originPoint: imminentPlanned.originPoint,
                    destinationPoint: imminentPlanned.destinationPoint,
                    mode: imminentPlanned.mode,
                    plannedTripId: imminentPlanned.id,
                    journey: imminentPlanned.journey,
                  });
                  removePlannedTrip(imminentPlanned.id);
                }}
                className="inline-flex h-7 items-center gap-1 rounded-lg bg-(--accent) px-2.5 text-[11px] font-bold text-white hover:bg-(--accent-hover)"
              >
                <Navigation className="size-3" strokeWidth={2.2} />
                <span>Jedź teraz</span>
              </button>
              <button
                type="button"
                onClick={() => setDismissedKeys((prev) => new Set(prev).add(`imminent:${imminentPlanned.id}`))}
                aria-label="Ukryj przypomnienie"
                className="rounded p-1 text-(--text-secondary) hover:text-foreground"
              >
                <X className="size-3.5" strokeWidth={2} />
              </button>
            </div>
          </div>
        )}

        {/* Ostrzeżenia awaryjne dla zaplanowanych podróży (odwołany kurs / utrudnienie ZDiTM) */}
        {visiblePlannedWarnings.map((warn) => (
          <div
            key={warn.key}
            className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-(--warn-border) bg-(--warn-soft) px-3 py-2 text-xs text-(--warn-text)"
          >
            <div className="flex min-w-0 items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
              <div className="min-w-0">
                <p className="font-bold">{warn.title}</p>
                <p className="text-[11px] opacity-90">{warn.detail}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDismissedKeys((prev) => new Set(prev).add(warn.key))}
              aria-label="Zamknij alert"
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
