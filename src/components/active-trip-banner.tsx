"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  ChevronRight,
  LocateFixed,
  Navigation,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  X,
} from "lucide-react";

import { JourneyDetailsModal, type DetailJourney } from "@/components/journey-details-modal";
import { HoldToConfirmButton } from "@/components/ui-craft";
import { lineColorHex, lineSolidBadgeClass } from "@/lib/line-style";
import { closeLiveTripNotification, syncLiveTripNotification } from "@/lib/live-activity-bridge";
import { triggerHaptic } from "@/lib/native-bridge";
import { classifyRailTrain } from "@/lib/rail/config";
import {
  computeJourneyEpochMs,
  computeTripLiveProgress,
  DEFAULT_NOTIFICATION_PREFS,
  isTripExpired,
  pruneExpiredTrips,
  readActiveTrip,
  readNotificationPrefs,
  readPlannedTrips,
  recordActiveTripFinalDelay,
  recordPlannedTripFinalDelays,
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
  plannedTrip?: PlannedTrip;
  cancelledTripIds?: string[];
};

type MissedAlternativesState = {
  loading: boolean;
  fromLabel: string;
  journeys: DetailJourney[];
  lookbackMinutes: number;
  forcedLegIdx?: number;
  error?: string;
};

const toClock = (seconds: number) => {
  const norm = ((Math.round(seconds) % 86_400) + 86_400) % 86_400;
  return `${String(Math.floor(norm / 3600)).padStart(2, "0")}:${String(Math.floor((norm % 3600) / 60)).padStart(2, "0")}`;
};

const toWarsawDateAndHHMM = (offsetMinutes = 0) => {
  const target = new Date(Date.now() + offsetMinutes * 60_000);
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(target);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Warsaw",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(target);
  return { date, time };
};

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
 * Aktywny pasek śledzenia przejazdu („Jedź”) + strażnik zaplanowanych podróży.
 * - `variant="banner"`: renderowany czysto pod `<header>` na wszystkich zakładkach POZA `/zaplanowane` (zero dublowania i zero czarnego paska nad logo!).
 * - `variant="embedded"`: renderowany w miejscu na górze listy w `/zaplanowane`.
 */
export function ActiveTripBanner({ variant = "banner" }: { variant?: "banner" | "embedded" }) {
  const pathname = usePathname();
  const isPlannedPage = pathname.startsWith("/zaplanowane");

  const [trip, setTrip] = useState<ActiveTrackedTrip | null>(null);
  const [plannedTrips, setPlannedTrips] = useState<PlannedTrip[]>([]);
  const [prefs, setPrefs] = useState<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFS);
  const [nowMs, setNowMs] = useState<number>(0);
  const [detailOpen, setDetailOpen] = useState(false);
  const [plannedModal, setPlannedModal] = useState<{ trip: PlannedTrip; cancelledTripIds: string[] } | null>(null);

  const [userGps, setUserGps] = useState<{ lat: number; lon: number; accuracy: number } | null>(null);
  const [liveDelayByTripId, setLiveDelayByTripId] = useState<Record<string, number | null>>({});
  const [cancelledTripIds, setCancelledTripIds] = useState<string[]>([]);
  const [incidents, setIncidents] = useState<EmergencyIncident[]>([]);
  const [plannedWarnings, setPlannedWarnings] = useState<EmergencyIncident[]>([]);
  const [missedAlts, setMissedAlts] = useState<MissedAlternativesState | null>(null);
  const [dismissedKeys, setDismissedKeys] = useState<Set<string>>(() => new Set());
  const notifiedKeysRef = useRef<Set<string>>(new Set());
  const altsListRef = useRef<HTMLDivElement | null>(null);

  // Po załadowaniu alternatyw ustaw scroll idealnie między ostatnim wcześniejszym a pierwszym nadchodzącym kursem,
  // tak aby bez scrollowania było od razu widać 1 wcześniejszy + linię „Teraz” + najbliższe kolejne odjazdy!
  useLayoutEffect(() => {
    const container = altsListRef.current;
    if (!container || !missedAlts || missedAlts.loading || missedAlts.journeys.length === 0) return;
    const anchor = container.querySelector<HTMLElement>("[data-alt-anchor='last-past']");
    if (anchor) {
      container.scrollTop = Math.max(0, anchor.offsetTop - 4);
    } else {
      container.scrollTop = 0;
    }
  }, [missedAlts]);

  useEffect(() => {
    const sync = () => {
      const now = Date.now();
      pruneExpiredTrips(now);
      setTrip(readActiveTrip(now));
      setPlannedTrips(readPlannedTrips(now));
      setPrefs(readNotificationPrefs());
      setNowMs(now);
    };
    const t = window.setTimeout(sync, 0);
    const u1 = subscribeActiveTrip(() => {
      setTrip(readActiveTrip());
      setMissedAlts(null);
      setIncidents([]);
      setLiveDelayByTripId({});
      setCancelledTripIds([]);
    });
    const u2 = subscribePlannedTrips(() => setPlannedTrips(readPlannedTrips()));
    const u3 = subscribeNotificationPrefs(() => setPrefs(readNotificationPrefs()));
    const clock = window.setInterval(() => {
      const now = Date.now();
      pruneExpiredTrips(now);
      setNowMs(now);
    }, 15_000);
    return () => {
      window.clearTimeout(t);
      u1();
      u2();
      u3();
      window.clearInterval(clock);
    };
  }, []);

  // Opcjonalne śledzenie GPS użytkownika w trybie „Jedź” (tylko jedna instancja aktywna na raz!)
  const shouldRunWatchers = variant === "banner" ? !isPlannedPage : true;

  useEffect(() => {
    if (!shouldRunWatchers || !trip || !prefs.useGpsTracking || typeof navigator === "undefined" || !navigator.geolocation) {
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
        // Brak GPS nie blokuje śledzenia rozkładowego / GPS pojazdu
      },
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 10_000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [prefs.useGpsTracking, shouldRunWatchers, trip]);

  const handleMissedConnection = useCallback(
    async (forcedLegIdx?: number, lookbackMinutes = 25) => {
      if (!trip) return;
      triggerHaptic("warning");

      const currentNow = Date.now();
      const prog = computeTripLiveProgress(trip, currentNow, liveDelayByTripId);
      const legs = trip.journey.legs;
      const activeIdx = forcedLegIdx ?? prog.currentLegIdx;
      const activeLeg = legs[activeIdx] ?? legs[0];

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
            isRail: activeLeg.mode === "TRAIN" ? true : undefined,
          };

      const fromDisplay = useLiveGpsOrigin
        ? `Twoja pozycja GPS (etap ${activeIdx + 1}/${legs.length})`
        : `${activeLeg.board.name} (etap ${activeIdx + 1}/${legs.length})`;

      const hasTrainLeg = legs.some((l) => l.mode === "TRAIN");
      const allTrainLegs = legs.length > 0 && legs.every((l) => l.mode === "TRAIN");

      setMissedAlts({
        loading: true,
        fromLabel: fromDisplay,
        journeys: [],
        lookbackMinutes,
        forcedLegIdx,
      });

      try {
        // Cofamy zapytanie o `lookbackMinutes` (domyślnie 25 min — obejmuje też linie kursujące co 20–30 min),
        // żeby na liście były zarówno wcześniejsze kursy (do przewinięcia w górę), jak i najbliższe nadchodzące.
        const queryClock = toWarsawDateAndHHMM(-lookbackMinutes);
        const res = await fetch("/api/plan/route", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            origin: originPoint,
            destination: trip.destinationPoint ?? { label: trip.destinationLabel },
            date: queryClock.date,
            time: queryClock.time,
            timeType: "depart",
            mode: trip.mode,
            showMore: true,
            filters: { includeTrains: hasTrainLeg, trainsOnly: allTrainLegs },
          }),
        });
        const payload = (await res.json()) as { journeys?: DetailJourney[]; error?: string };
        if (!res.ok) {
          setMissedAlts({
            loading: false,
            fromLabel: fromDisplay,
            journeys: [],
            lookbackMinutes,
            forcedLegIdx,
            error: payload.error ?? "Nie udało się dobrać alternatywy.",
          });
          return;
        }
        const cancelledSet = new Set(cancelledTripIds);
        const allCandidates = (payload.journeys ?? []).filter(
          (j) => !j.legs.some((l) => cancelledSet.has(l.tripExternalId)),
        );
        const minKeepMs = currentNow - (lookbackMinutes + 3) * 60_000;
        const recentAndUpcoming = allCandidates.filter((j) => {
          const depSec = j.legs[0]?.departureSeconds ?? j.totalDepartureSeconds;
          return computeJourneyEpochMs(j.serviceDate, depSec) >= minKeepMs;
        });
        const finalList = (recentAndUpcoming.length > 0 ? recentAndUpcoming : allCandidates).slice(0, 10);
        setMissedAlts({
          loading: false,
          fromLabel: fromDisplay,
          journeys: finalList,
          lookbackMinutes,
          forcedLegIdx,
        });
      } catch {
        setMissedAlts({
          loading: false,
          fromLabel: fromDisplay,
          journeys: [],
          lookbackMinutes,
          forcedLegIdx,
          error: "Brak połączenia z serwerem planera.",
        });
      }
    },
    [cancelledTripIds, liveDelayByTripId, trip, userGps],
  );

  // Jeśli użytkownik kliknął powiadomienie z telefonu (URL ?active=1 lub ?missed=1) -> otwórz od razu trasę / alternatywę!
  useEffect(() => {
    if (!shouldRunWatchers || !trip || typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("active") === "1") {
      const t = window.setTimeout(() => setDetailOpen(true), 0);
      sp.delete("active");
      const clean = sp.toString();
      window.history.replaceState(null, "", clean ? `${window.location.pathname}?${clean}` : window.location.pathname);
      return () => window.clearTimeout(t);
    }
    if (sp.get("missed") === "1") {
      const t = window.setTimeout(() => void handleMissedConnection(), 0);
      sp.delete("missed");
      const clean = sp.toString();
      window.history.replaceState(null, "", clean ? `${window.location.pathname}?${clean}` : window.location.pathname);
      return () => window.clearTimeout(t);
    }
  }, [handleMissedConnection, shouldRunWatchers, trip]);

  // Słuchaj kliknięć w akcje przypiętego powiadomienia Service Workera („Alternatywa” / „Zakończ” / otwórz trasę)
  useEffect(() => {
    if (!shouldRunWatchers || typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      const msgType = (event.data as { type?: string } | null)?.type;
      if (msgType === "PASAZER_STOP_ACTIVE_TRIP") {
        stopActiveTrip();
      } else if (msgType === "PASAZER_TRIGGER_MISSED") {
        void handleMissedConnection();
      } else if (msgType === "PASAZER_OPEN_ACTIVE_TRIP") {
        setDetailOpen(true);
      }
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [handleMissedConnection, shouldRunWatchers]);

  // 1. Monitoring aktywnie śledzonego przejazdu (co 35 s — dokładny status odwołań GTFS-RT + alerty + opóźnienia GPS)
  useEffect(() => {
    if (!shouldRunWatchers || !trip) return;
    let active = true;

    async function checkLiveStatus() {
      if (!trip) return;
      const nextIncidents: EmergencyIncident[] = [];
      const lineSet = new Set(trip.journey.legs.map((l) => l.line.toUpperCase()));

      const hasNonTrainLeg = trip.journey.legs.some((l) => l.mode !== "TRAIN");
      const hasTrainLeg = trip.journey.legs.some((l) => l.mode === "TRAIN");

      try {
        const [statusRes, alertsRes, vehiclesRes, railLiveRes] = await Promise.all([
          fetch("/api/zditm/trip-status", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            cache: "no-store",
            body: JSON.stringify({
              trips: trip.journey.legs.map((l) => ({
                tripId: l.tripExternalId,
                mode: l.mode,
                serviceDate: trip.journey.serviceDate,
              })),
            }),
          }).catch(() => null),
          prefs.warnOnDisruptions && hasNonTrainLeg
            ? fetch("/api/zditm/alerts?includeCancelled=0", { cache: "no-store" }).catch(() => null)
            : Promise.resolve(null),
          hasNonTrainLeg
            ? fetch("/api/zditm/vehicles", { cache: "no-store" }).catch(() => null)
            : Promise.resolve(null),
          hasTrainLeg
            ? fetch("/api/rail/live", { cache: "no-store" }).catch(() => null)
            : Promise.resolve(null),
        ]);

        if (!active) return;

        // Dokładna weryfikacja odwołania KONKRETNYCH etapów aktywnej podróży + fallback opóźnienia z GTFS-RT
        const nextCancelledIds: string[] = [];
        const byTrip = new Map<string, { delaySeconds: number | null; line: string }>();
        const delayMap: Record<string, number | null> = {};
        let hasLiveTelemetry = false;

        if (statusRes?.ok) {
          const sp = (await statusRes.json()) as {
            statuses?: Record<string, { cancelled?: boolean; delaySeconds?: number | null }>;
          };
          trip.journey.legs.forEach((leg, legIdx) => {
            const st = sp.statuses?.[leg.tripExternalId];
            if (typeof st?.delaySeconds === "number" && Number.isFinite(st.delaySeconds)) {
              hasLiveTelemetry = true;
              byTrip.set(leg.tripExternalId, { delaySeconds: st.delaySeconds, line: leg.line });
              delayMap[leg.tripExternalId] = st.delaySeconds;
            }
            if (st?.cancelled) {
              nextCancelledIds.push(leg.tripExternalId);
              if (prefs.warnOnCancelled) {
                const depClock = toClock(leg.scheduledDepartureSeconds);
                const key = `active-cancel:${leg.tripExternalId}`;
                const title = `Linia ${leg.line} (${depClock}) — kurs odwołany!`;
                const detail = `Odwołany odjazd linii ${leg.line} z ${leg.board.name}${leg.direction ? ` → ${leg.direction}` : ""}. Wybierz alternatywę poniżej.`;
                nextIncidents.push({
                  key,
                  kind: "cancelled",
                  title,
                  detail,
                  transferLegIndex: legIdx,
                });
                sendSystemNotificationOnce(key, title, detail, prefs, notifiedKeysRef);
              }
            }
          });
        }
        setCancelledTripIds(nextCancelledIds);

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
          hasLiveTelemetry = true;
          const vp = (await vehiclesRes.json()) as {
            vehicles?: { tripId: string | null; delaySeconds: number | null; line: string }[];
          };
          for (const v of vp.vehicles ?? []) {
            if (v.tripId && (v.delaySeconds !== null || !(v.tripId in delayMap))) {
              byTrip.set(v.tripId, { delaySeconds: v.delaySeconds, line: v.line });
              delayMap[v.tripId] = v.delaySeconds;
            }
          }
        }

        if (railLiveRes?.ok) {
          hasLiveTelemetry = true;
          const rp = (await railLiveRes.json()) as {
            trains?: { tripId: string; line: string; delayMinutes: number | null }[];
          };
          for (const t of rp.trains ?? []) {
            if (t.tripId) {
              const delaySec = t.delayMinutes === null ? null : t.delayMinutes * 60;
              if (delaySec !== null || !(t.tripId in delayMap)) {
                byTrip.set(t.tripId, { delaySeconds: delaySec, line: t.line });
                delayMap[t.tripId] = delaySec;
              }
            }
          }
        }

        if (hasLiveTelemetry) {
          setLiveDelayByTripId(delayMap);

          const lastLeg = trip.journey.legs[trip.journey.legs.length - 1];
          const finalLegDelay = lastLeg ? (delayMap[lastLeg.tripExternalId] ?? null) : null;
          if (typeof finalLegDelay === "number" && finalLegDelay > 0) {
            recordActiveTripFinalDelay(finalLegDelay);
          }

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
                const detail = `${legA.mode === "TRAIN" ? "Pociąg" : "Pojazd"} ${legA.line} ma +${delayMin} min opóźnienia — możesz nie zdążyć na ${legB.line} (${legB.board.name}).`;
                nextIncidents.push({ key, kind: "transfer-risk", title, detail, transferLegIndex: i + 1 });
                sendSystemNotificationOnce(key, title, detail, prefs, notifiedKeysRef);
              }
            }
          }
        }

        if (active) setIncidents(nextIncidents);
      } catch {
        // Ignoruj chwilowy błąd sieci
      }
    }

    void checkLiveStatus();
    const timer = window.setInterval(() => void checkLiveStatus(), 35_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [prefs, shouldRunWatchers, trip]);

  // 2. Strażnik zaplanowanych podróży — sprawdza DOKŁADNE `tripExternalId` z GTFS-RT (zero fałszywych alarmów z innych linii!)
  useEffect(() => {
    if (variant !== "banner" || plannedTrips.length === 0) return;
    let active = true;

    async function checkPlannedTrips() {
      const now = Date.now();
      const leadMs = prefs.reminderLeadMinutes * 60_000;
      const foundWarnings: EmergencyIncident[] = [];

      const inWindow = plannedTrips
        .filter((p) => p.departureEpochMs - now <= leadMs && p.departureEpochMs - now >= -15 * 60_000)
        .slice(0, 3);

      // Śledź także aktualnie trwające lub kończące się zaplanowane podróże, żeby odnotować ewentualne duże opóźnienie (> 30 min)
      const inProgressForDelay = plannedTrips
        .filter((p) => p.departureEpochMs <= now && !isTripExpired(p, now))
        .slice(0, 4);

      for (const p of inWindow) {
        const minsUntil = Math.max(0, Math.round((p.departureEpochMs - now) / 60_000));
        const linesLabel = p.journey.legs.map((l) => l.line).join(" → ");
        const depClock = toClock(p.journey.totalDepartureSeconds);

        sendSystemNotificationOnce(
          `planned-reminder:${p.id}`,
          `Zaplanowana podróż za ${minsUntil > 0 ? `${minsUntil} min` : "chwilę"}`,
          `${linesLabel}: ${p.originLabel} → ${p.destinationLabel} (odjazd ${depClock})`,
          prefs,
          notifiedKeysRef,
          "light",
        );
      }

      const statusTargetsMap = new Map<string, PlannedTrip>();
      if (prefs.warnOnCancelled) {
        for (const p of inWindow) statusTargetsMap.set(p.id, p);
      }
      for (const p of inProgressForDelay) {
        statusTargetsMap.set(p.id, p);
      }
      const statusTargets = [...statusTargetsMap.values()];
      const needsAlerts =
        inWindow.length > 0 &&
        prefs.warnOnDisruptions &&
        inWindow.some((p) => p.journey.legs.some((l) => l.mode !== "TRAIN"));

      if (statusTargets.length > 0 || needsAlerts) {
        try {
          const allLegQueries = statusTargets.flatMap((p) =>
            p.journey.legs.map((l) => ({
              tripId: l.tripExternalId,
              mode: l.mode,
              serviceDate: p.journey.serviceDate,
            })),
          );

          const [statusRes, alertsRes] = await Promise.all([
            allLegQueries.length > 0
              ? fetch("/api/zditm/trip-status", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  cache: "no-store",
                  body: JSON.stringify({ trips: allLegQueries }),
                }).catch(() => null)
              : Promise.resolve(null),
            needsAlerts ? fetch("/api/zditm/alerts?includeCancelled=0", { cache: "no-store" }).catch(() => null) : Promise.resolve(null),
          ]);

          if (!active) return;

          const statuses = statusRes?.ok
            ? ((await statusRes.json()) as {
                statuses?: Record<string, { cancelled?: boolean; delaySeconds?: number | null }>;
              }).statuses ?? {}
            : {};
          const plannedDelayMap: Record<string, number | null> = {};
          for (const [id, st] of Object.entries(statuses)) {
            if (typeof st?.delaySeconds === "number" && Number.isFinite(st.delaySeconds)) {
              plannedDelayMap[id] = st.delaySeconds;
            }
          }
          if (Object.keys(plannedDelayMap).length > 0) {
            recordPlannedTripFinalDelays(plannedDelayMap);
          }

          const alertsList = alertsRes?.ok
            ? ((await alertsRes.json()) as { alerts?: { id: string; header: string; lines?: string[] }[] }).alerts ?? []
            : [];

          for (const p of inWindow) {
            const cancelledLegs = p.journey.legs.filter((l) => Boolean(statuses[l.tripExternalId]?.cancelled));
            if (prefs.warnOnCancelled && cancelledLegs.length > 0) {
              const summary = cancelledLegs
                .map((l) => `linia ${l.line} (${toClock(l.scheduledDepartureSeconds)} z ${l.board.name})`)
                .join(", ");
              const key = `planned-cancel:${p.id}:${cancelledLegs.map((l) => l.tripExternalId).join(",")}`;
              const title =
                cancelledLegs.length === 1
                  ? `Linia ${cancelledLegs[0].line} (${toClock(cancelledLegs[0].scheduledDepartureSeconds)}) — kurs odwołany!`
                  : `Odwołane kursy w zaplanowanej trasie (${cancelledLegs.map((l) => l.line).join(", ")})`;
              const detail = `Odwołany odjazd: ${summary} · ${p.originLabel} → ${p.destinationLabel}. Kliknij, aby zobaczyć trasę.`;
              foundWarnings.push({
                key,
                kind: "planned-warning",
                title,
                detail,
                plannedTrip: p,
                cancelledTripIds: cancelledLegs.map((l) => l.tripExternalId),
              });
              sendSystemNotificationOnce(key, title, detail, prefs, notifiedKeysRef);
              continue;
            }

            if (prefs.warnOnDisruptions && alertsList.length > 0) {
              const pLines = new Set(p.journey.legs.map((l) => l.line.toUpperCase()));
              const matchedAlert = alertsList.find((a) => (a.lines ?? []).some((ln) => pLines.has(ln.toUpperCase())));
              if (matchedAlert) {
                const matchedLine = (matchedAlert.lines ?? []).find((ln) => pLines.has(ln.toUpperCase())) ?? "";
                const key = `planned-alert:${p.id}:${matchedAlert.id}`;
                const title = `Utrudnienie na linii ${matchedLine} (zaplanowana trasa)`;
                foundWarnings.push({
                  key,
                  kind: "planned-warning",
                  title,
                  detail: matchedAlert.header,
                  plannedTrip: p,
                });
                sendSystemNotificationOnce(key, title, matchedAlert.header, prefs, notifiedKeysRef);
              }
            }
          }
        } catch {
          // Ignoruj chwilowy błąd sieci
        }
      }

      if (active) setPlannedWarnings(foundWarnings);
    }

    void checkPlannedTrips();
    const timer = window.setInterval(() => void checkPlannedTrips(), 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [plannedTrips, prefs, variant]);

  // Synchronizuj jedno przypięte aktywne powiadomienie (styl Bolt / Dynamic Island bridge!)
  useEffect(() => {
    if (!shouldRunWatchers || !trip || nowMs === 0) return;

    const prog = computeTripLiveProgress(trip, nowMs, liveDelayByTripId);
    const legs = trip.journey.legs;
    const currentLeg = legs[prog.currentLegIdx] ?? legs[0];
    const nextTransferLeg = prog.currentLegIdx < legs.length - 1 ? legs[prog.currentLegIdx + 1] : null;
    if (!currentLeg) return;

    if (prog.isFinished) {
      void closeLiveTripNotification(trip.id);
      return;
    }

    const phaseText = prog.isBeforeBoarding
      ? `Wsiadasz za ${Math.max(1, prog.minsToBoard)} min (${currentLeg.board.name})`
      : nextTransferLeg
        ? `Przesiadka: ${nextTransferLeg.board.name} → ${nextTransferLeg.line}`
        : `W trasie do: ${currentLeg.alight.name}`;

    const delaySec = liveDelayByTripId[currentLeg.tripExternalId] ?? null;

    void syncLiveTripNotification(
      {
        tripId: trip.id,
        line: currentLeg.line,
        destination: trip.destinationLabel,
        nextStop: currentLeg.alight.name,
        phaseText,
        etaClock: toClock(trip.journey.totalArrivalSeconds),
        minsLeft: prog.minsLeft,
        progressPct: Math.round(prog.progressPct),
        delayMinutes: delaySec === null ? null : Math.round(delaySec / 60),
        transferLine: nextTransferLeg?.line ?? null,
        transferStop: nextTransferLeg?.board.name ?? null,
        transferClock: nextTransferLeg ? toClock(nextTransferLeg.departureSeconds) : null,
        status: prog.isBeforeBoarding ? "boarding" : nextTransferLeg ? "transfer" : "riding",
      },
      { allowWebNotification: prefs.browserNotifications && prefs.liveProgressUpdates },
    );
  }, [liveDelayByTripId, nowMs, prefs.browserNotifications, prefs.liveProgressUpdates, shouldRunWatchers, trip]);

  // W zakładce /zaplanowane górny pasek (`variant="banner"`) ukrywa się wizualnie, żeby NIE dublować karty w miejscu!
  if (variant === "banner" && isPlannedPage) return null;

  const imminentPlanned =
    variant === "banner" && !trip && nowMs > 0
      ? plannedTrips.find(
          (p) =>
            !dismissedKeys.has(`imminent:${p.id}`) &&
            p.departureEpochMs - nowMs <= 20 * 60_000 &&
            p.departureEpochMs - nowMs >= -10 * 60_000,
        ) ?? null
      : null;

  const visiblePlannedWarnings = variant === "banner" ? plannedWarnings.filter((w) => !dismissedKeys.has(w.key)) : [];
  const visibleIncidents = incidents.filter((w) => !dismissedKeys.has(w.key));

  if (variant === "embedded" && !trip) return null;
  if (!trip && !imminentPlanned && visiblePlannedWarnings.length === 0) return null;

  const prog = trip && nowMs > 0 ? computeTripLiveProgress(trip, nowMs, liveDelayByTripId) : null;
  const legs = trip?.journey.legs ?? [];
  const currentLegIdx = prog?.currentLegIdx ?? 0;
  const currentLeg = legs[currentLegIdx] ?? legs[0] ?? null;
  const nextTransferLeg = currentLeg && currentLegIdx < legs.length - 1 ? legs[currentLegIdx + 1] : null;
  const totalSpanMs = prog ? Math.max(60_000, prog.arrivalEpochMs - prog.departureEpochMs) : 60_000;

  const distToBoardMeters = (() => {
    if (!userGps || !currentLeg?.stops?.[0]) return null;
    return Math.round(haversineMeters(userGps.lat, userGps.lon, currentLeg.stops[0].lat, currentLeg.stops[0].lon));
  })();

  const phaseText = (() => {
    if (!currentLeg || !prog) return "";
    if (prog.isFinished) return "Powinieneś być u celu — możesz zakończyć śledzenie";
    if (prog.isBeforeBoarding) {
      const distStr = distToBoardMeters !== null && distToBoardMeters < 2500 ? ` · ${distToBoardMeters} m` : "";
      return `Wsiadasz za ${Math.max(1, prog.minsToBoard)} min · ${currentLeg.board.name}${distStr}`;
    }
    if (nextTransferLeg) {
      return `Przesiadka: ${nextTransferLeg.board.name} → ${nextTransferLeg.line} o ${toClock(nextTransferLeg.departureSeconds)}`;
    }
    return `W trasie do: ${currentLeg.alight.name} (${toClock(currentLeg.arrivalSeconds)})`;
  })();

  const innerContent = (
    <div className="space-y-2">
      {trip && currentLeg && prog && (
        <div className="space-y-2">
          {/* Wiersz 1: Kliknięcie otwiera PEŁNE SZCZEGÓŁY I MAPĘ trasy (zero przepisywania w planerze!) */}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                triggerHaptic("light");
                setDetailOpen(true);
              }}
              title="Otwórz pełną trasę, przystanki i mapę przesiadek"
              className="flex min-w-0 flex-1 items-center gap-2 rounded-xl py-0.5 text-left transition hover:opacity-90"
            >
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-(--accent) text-white">
                <Navigation className="size-3.5" strokeWidth={2.2} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                  {(() => {
                    const isCurrentCancelled = cancelledTripIds.includes(currentLeg.tripExternalId);
                    const trainMeta =
                      currentLeg.mode === "TRAIN"
                        ? classifyRailTrain(
                            currentLeg.line,
                            currentLeg.direction,
                            currentLeg.stops?.map((s) => s.name),
                          )
                        : null;
                    return (
                      <>
                        <span
                          style={isCurrentCancelled || !trainMeta ? undefined : { backgroundColor: trainMeta.colorHex }}
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            isCurrentCancelled
                              ? "bg-zinc-500/80 text-white line-through opacity-75"
                              : trainMeta
                                ? "text-white"
                                : lineSolidBadgeClass(currentLeg.line, currentLeg.mode, Boolean(currentLeg.onDemand))
                          }`}
                        >
                          {currentLeg.line}
                        </span>
                        {cancelledTripIds.length > 0 && (
                          <span className="shrink-0 rounded bg-[#DC2626] px-1.5 py-px text-[9px] font-extrabold uppercase tracking-wide text-white">
                            ODWOŁANY
                          </span>
                        )}
                      </>
                    );
                  })()}
                  <span className="truncate">{trip.destinationLabel}</span>
                </div>
                <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-(--text-secondary) tabular-nums">
                  <span className="font-semibold text-foreground">
                    {prog.minsLeft > 0 ? `jeszcze ${prog.minsLeft} min` : "u celu"}
                  </span>
                  <span>({toClock(trip.journey.totalArrivalSeconds)})</span>
                  {legs.length > 1 && (
                    <span className="rounded bg-(--bg-elevated) px-1.5 py-px text-[10px] font-semibold">
                      etap {currentLegIdx + 1}/{legs.length}
                    </span>
                  )}
                </p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-semibold text-(--accent-text)">
                <span className="hidden sm:inline">Trasa</span>
                <ChevronRight className="size-4" strokeWidth={2.2} />
              </span>
            </button>

            {prog.isFinished ? (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic("light");
                  stopActiveTrip();
                }}
                aria-label="Zakończ śledzenie przejazdu"
                title="Zakończ śledzenie"
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-(--border-subtle) bg-(--bg-elevated) px-2.5 text-[11px] font-semibold text-(--text-secondary) hover:border-(--border-strong) hover:text-foreground sm:h-8 sm:px-2"
              >
                <X className="size-3.5" strokeWidth={2.2} />
                <span>Zakończ</span>
              </button>
            ) : (
              <HoldToConfirmButton
                onConfirm={() => stopActiveTrip()}
                holdMs={650}
                holdingLabel="Trzymaj…"
                hintLabel="Przytrzymaj"
                ariaLabel="Przytrzymaj, aby zakończyć śledzenie przejazdu"
                title="Przytrzymaj chwilę, aby zakończyć śledzenie"
                className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg border border-(--border-subtle) bg-(--bg-elevated) px-2.5 text-[11px] font-semibold text-(--text-secondary) hover:border-(--danger-border) hover:text-(--danger-text) sm:h-8 sm:px-2.5"
              >
                <X className="size-3.5" strokeWidth={2.2} />
                <span className="hidden sm:inline">Zakończ</span>
              </HoldToConfirmButton>
            )}
          </div>

          {/* Wiersz 2: Czytelny status GPS/etapu + przycisk „Alternatywa” */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex min-w-0 flex-1 items-center gap-1.5 text-[11px] text-(--text-secondary) tabular-nums">
              {userGps && <LocateFixed className="size-3.5 shrink-0 text-(--accent)" strokeWidth={2} />}
              <span className="truncate">{phaseText}</span>
            </p>
            <button
              type="button"
              disabled={missedAlts?.loading}
              onClick={() => void handleMissedConnection()}
              title="Pokaż wcześniejsze i kolejne alternatywne odjazdy z Twojego miejsca / przesiadki"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-(--warn-border) bg-(--warn-soft) px-2.5 text-[11px] font-bold text-(--warn-text) transition hover:brightness-110 disabled:opacity-50"
            >
              <RotateCcw className={`size-3 ${missedAlts?.loading ? "animate-spin" : ""}`} strokeWidth={2.2} />
              <span>Alternatywa</span>
            </button>
          </div>

          {/* Segmentowany pasek postępu liczony w dokładnych epoch ms */}
          <div className="relative flex h-2 w-full items-center overflow-hidden rounded-full bg-(--bg-elevated)">
            {legs.map((leg, idx) => {
              const legStartMs = computeJourneyEpochMs(trip.journey.serviceDate, leg.departureSeconds);
              const legEndMs = computeJourneyEpochMs(trip.journey.serviceDate, leg.arrivalSeconds);
              const segStartPct = Math.max(0, Math.min(96, ((legStartMs - prog.departureEpochMs) / totalSpanMs) * 100));
              const segEndPct = Math.max(segStartPct + 4, Math.min(100, ((legEndMs - prog.departureEpochMs) / totalSpanMs) * 100));
              const isLegCancelled = cancelledTripIds.includes(leg.tripExternalId);
              const hex = isLegCancelled
                ? "#71717A"
                : leg.mode === "TRAIN"
                  ? classifyRailTrain(
                      leg.line,
                      leg.direction,
                      leg.stops?.map((s) => s.name),
                    ).colorHex
                  : lineColorHex(leg.line, leg.mode, Boolean(leg.onDemand));
              return (
                <div
                  key={`${leg.tripExternalId}-${idx}`}
                  style={{
                    position: "absolute",
                    left: `${segStartPct}%`,
                    width: `${segEndPct - segStartPct}%`,
                    backgroundColor: hex,
                  }}
                  className="h-full rounded-full opacity-90"
                  title={`${leg.line}: ${toClock(leg.departureSeconds)} → ${toClock(leg.arrivalSeconds)}${isLegCancelled ? " (ODWOŁANY)" : ""}`}
                />
              );
            })}
            <div
              style={{ left: `calc(${prog.progressPct}% - 4px)` }}
              className="absolute top-1/2 z-10 size-2.5 -translate-y-1/2 rounded-full border-2 border-white bg-foreground shadow"
            />
          </div>

          {/* Lista alternatywnych połączeń (w tym 1–2 wcześniejsze / właśnie odjeżdżające) */}
          {missedAlts && (
            <div className="space-y-1.5 rounded-lg border border-(--border-strong) bg-(--bg-elevated) p-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold text-foreground">
                  Alternatywy od: <span className="text-(--accent-text)">{missedAlts.fromLabel}</span>
                </p>
                <div className="flex items-center gap-1.5">
                  {missedAlts.lookbackMinutes < 60 && (
                    <button
                      type="button"
                      disabled={missedAlts.loading}
                      onClick={() =>
                        void handleMissedConnection(missedAlts.forcedLegIdx, missedAlts.lookbackMinutes + 20)
                      }
                      className="rounded-md border border-(--border-subtle) bg-(--bg-card) px-2 py-0.5 text-[10px] font-semibold text-(--text-secondary) hover:border-(--border-strong) hover:text-foreground disabled:opacity-50"
                    >
                      Wcześniejsze (-{missedAlts.lookbackMinutes + 20} min)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMissedAlts(null)}
                    aria-label="Zamknij alternatywy"
                    className="rounded p-0.5 text-(--text-muted) hover:text-foreground"
                  >
                    <X className="size-3.5" strokeWidth={2} />
                  </button>
                </div>
              </div>

              {missedAlts.loading ? (
                <p className="flex items-center gap-1.5 py-1 text-(--text-secondary)">
                  <RefreshCw className="size-3.5 animate-spin" />
                  <span>Dobieram wcześniejsze i kolejne połączenia…</span>
                </p>
              ) : missedAlts.error ? (
                <p className="text-(--danger-text)">{missedAlts.error}</p>
              ) : missedAlts.journeys.length === 0 ? (
                <p className="text-(--text-secondary)">Nie znaleziono alternatywnego połączenia w tym oknie.</p>
              ) : (
                (() => {
                  let lastPastIdx = -1;
                  if (nowMs > 0) {
                    missedAlts.journeys.forEach((alt, i) => {
                      const depSec = alt.legs[0]?.departureSeconds ?? alt.totalDepartureSeconds;
                      if (computeJourneyEpochMs(alt.serviceDate, depSec) < nowMs) {
                        lastPastIdx = i;
                      }
                    });
                  }
                  const hasUpcomingAfterPast = lastPastIdx >= 0 && lastPastIdx < missedAlts.journeys.length - 1;
                  const nowClockStr = toWarsawDateAndHHMM(0).time;

                  return (
                    <div
                      ref={altsListRef}
                      className="relative max-h-64 space-y-1.5 overflow-y-auto pr-0.5"
                    >
                      {missedAlts.journeys.map((alt, idx) => {
                        const depSec = alt.legs[0]?.departureSeconds ?? alt.totalDepartureSeconds;
                        const depEpoch = computeJourneyEpochMs(alt.serviceDate, depSec);
                        const diffMin = nowMs > 0 ? Math.round((depEpoch - nowMs) / 60_000) : null;
                        const isSameCurrent =
                          alt.legs[0]?.tripExternalId === currentLeg.tripExternalId &&
                          alt.legs.length === legs.length;
                        const relLabel =
                          diffMin === null
                            ? null
                            : diffMin === 0
                              ? "teraz"
                              : diffMin > 0
                                ? `za ${diffMin} min`
                                : `${Math.abs(diffMin)} min temu`;

                        return (
                          <div key={`missed-${idx}-${alt.totalDepartureSeconds}`} className="space-y-1.5">
                            <div
                              data-alt-anchor={idx === lastPastIdx ? "last-past" : undefined}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2.5 py-2"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-bold text-foreground tabular-nums">
                                    {toClock(depSec)} →{" "}
                                    {toClock(alt.legs[alt.legs.length - 1]?.arrivalSeconds ?? alt.totalArrivalSeconds)}
                                  </span>
                                  {relLabel && (
                                    <span
                                      className={`rounded px-1.5 py-px text-[10px] font-bold tabular-nums ${
                                        diffMin !== null && diffMin < 0
                                          ? "bg-(--warn-soft) text-(--warn-text)"
                                          : diffMin !== null && diffMin <= 5
                                            ? "bg-(--accent-soft) text-(--accent-text)"
                                            : "bg-(--bg-elevated) text-(--text-secondary)"
                                      }`}
                                    >
                                      {relLabel}
                                    </span>
                                  )}
                                  <span className="text-[11px] text-(--text-secondary) tabular-nums">
                                    ({alt.totalDurationMinutes} min)
                                  </span>
                                  {isSameCurrent && (
                                    <span className="rounded bg-(--bg-elevated) px-1.5 py-px text-[9px] font-bold text-(--text-muted)">
                                      obecna
                                    </span>
                                  )}
                                  {alt.legs.map((l, li) => {
                                    const trainMeta =
                                      l.mode === "TRAIN"
                                        ? classifyRailTrain(
                                            l.line,
                                            l.direction,
                                            l.stops?.map((s) => s.name),
                                          )
                                        : null;
                                    return (
                                      <span
                                        key={`${l.tripExternalId}-${li}`}
                                        style={trainMeta ? { backgroundColor: trainMeta.colorHex } : undefined}
                                        className={`rounded px-1.5 py-px text-[10px] font-bold ${
                                          trainMeta ? "text-white" : lineSolidBadgeClass(l.line, l.mode, Boolean(l.onDemand))
                                        }`}
                                      >
                                        {l.line}
                                      </span>
                                    );
                                  })}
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
                                  const res = startActiveTrip({
                                    originLabel: alt.legs[0]?.board.name ?? missedAlts.fromLabel,
                                    destinationLabel: trip.destinationLabel,
                                    originPoint: alt.legs[0]
                                      ? { label: alt.legs[0].board.name, stopName: alt.legs[0].board.name }
                                      : trip.originPoint,
                                    destinationPoint: trip.destinationPoint,
                                    mode: trip.mode,
                                    journey: alt,
                                  });
                                  if (res.ok) {
                                    triggerHaptic("success");
                                    setMissedAlts(null);
                                  }
                                }}
                                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-(--accent) px-2.5 text-[11px] font-bold text-white hover:bg-(--accent-hover)"
                              >
                                <Navigation className="size-3" strokeWidth={2.2} />
                                <span>Jedź tą trasą</span>
                              </button>
                            </div>

                            {hasUpcomingAfterPast && idx === lastPastIdx && (
                              <div className="flex items-center gap-2 py-0.5 text-[10px] font-bold text-(--accent-text)">
                                <span className="h-px flex-1 bg-(--accent-border)" />
                                <span className="tabular-nums">Teraz · {nowClockStr}</span>
                                <span className="h-px flex-1 bg-(--accent-border)" />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()
              )}
            </div>
          )}

          {/* Alerty WYŁĄCZNIE awaryjne */}
          {visibleIncidents.map((inc) => (
            <div
              key={inc.key}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-(--danger-border) bg-(--danger-soft) px-3 py-2 text-xs text-(--danger-text)"
            >
              <button
                type="button"
                onClick={() => setDetailOpen(true)}
                className="flex min-w-0 flex-1 items-start gap-2 text-left"
              >
                {inc.kind === "transfer-risk" ? (
                  <ShieldAlert className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
                ) : (
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
                )}
                <div className="min-w-0">
                  <p className="font-bold">{inc.title}</p>
                  <p className="text-[11px] opacity-90">{inc.detail}</p>
                </div>
              </button>
              <div className="flex items-center gap-1.5">
                {inc.transferLegIndex !== undefined && (
                  <button
                    type="button"
                    disabled={missedAlts?.loading}
                    onClick={() => void handleMissedConnection(inc.transferLegIndex)}
                    className="inline-flex items-center gap-1 rounded-lg border border-current/30 bg-(--bg-card) px-2.5 py-1 text-[11px] font-bold text-foreground"
                  >
                    <RefreshCw className={`size-3 ${missedAlts?.loading ? "animate-spin" : ""}`} strokeWidth={2} />
                    <span>Alternatywa</span>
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

      {/* Zbliżająca się zaplanowana podróż (<= 20 min) */}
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
                const res = startActiveTrip({
                  originLabel: imminentPlanned.originLabel,
                  destinationLabel: imminentPlanned.destinationLabel,
                  originPoint: imminentPlanned.originPoint,
                  destinationPoint: imminentPlanned.destinationPoint,
                  mode: imminentPlanned.mode,
                  plannedTripId: imminentPlanned.id,
                  journey: imminentPlanned.journey,
                });
                if (res.ok) {
                  triggerHaptic("success");
                  removePlannedTrip(imminentPlanned.id);
                }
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

      {/* Awaryjne ostrzeżenia dla zaplanowanych podróży (klikalne -> otwiera trasę z przekreślonym odwołanym etapem!) */}
      {visiblePlannedWarnings.map((warn) => {
        const isCancelledWarn = Boolean(warn.cancelledTripIds && warn.cancelledTripIds.length > 0);
        return (
          <div
            key={warn.key}
            className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
              isCancelledWarn
                ? "border-(--danger-border) bg-(--danger-soft) text-(--danger-text)"
                : "border-(--warn-border) bg-(--warn-soft) text-(--warn-text)"
            }`}
          >
            <button
              type="button"
              disabled={!warn.plannedTrip}
              onClick={() => {
                if (warn.plannedTrip) {
                  triggerHaptic("light");
                  setPlannedModal({
                    trip: warn.plannedTrip,
                    cancelledTripIds: warn.cancelledTripIds ?? [],
                  });
                }
              }}
              className="flex min-w-0 flex-1 items-start gap-2 text-left"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
              <div className="min-w-0">
                <p className="font-bold">{warn.title}</p>
                <p className="text-[11px] opacity-90">{warn.detail}</p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setDismissedKeys((prev) => new Set(prev).add(warn.key))}
              aria-label="Zamknij alert"
              className="rounded p-1 hover:bg-black/10"
            >
              <X className="size-3.5" strokeWidth={2} />
            </button>
          </div>
        );
      })}
    </div>
  );

  const modalNode =
    detailOpen && trip ? (
      <JourneyDetailsModal
        journey={trip.journey}
        originLabel={trip.originLabel}
        destinationLabel={trip.destinationLabel}
        originPoint={trip.originPoint}
        destinationPoint={trip.destinationPoint}
        originCoord={
          typeof trip.originPoint?.latitude === "number" && typeof trip.originPoint?.longitude === "number"
            ? [trip.originPoint.latitude, trip.originPoint.longitude]
            : null
        }
        destCoord={
          typeof trip.destinationPoint?.latitude === "number" && typeof trip.destinationPoint?.longitude === "number"
            ? [trip.destinationPoint.latitude, trip.destinationPoint.longitude]
            : null
        }
        mode={trip.mode}
        cancelledTripIds={cancelledTripIds}
        onClose={() => setDetailOpen(false)}
      />
    ) : plannedModal ? (
      <JourneyDetailsModal
        journey={plannedModal.trip.journey}
        originLabel={plannedModal.trip.originLabel}
        destinationLabel={plannedModal.trip.destinationLabel}
        originPoint={plannedModal.trip.originPoint}
        destinationPoint={plannedModal.trip.destinationPoint}
        originCoord={
          typeof plannedModal.trip.originPoint?.latitude === "number" &&
          typeof plannedModal.trip.originPoint?.longitude === "number"
            ? [plannedModal.trip.originPoint.latitude, plannedModal.trip.originPoint.longitude]
            : null
        }
        destCoord={
          typeof plannedModal.trip.destinationPoint?.latitude === "number" &&
          typeof plannedModal.trip.destinationPoint?.longitude === "number"
            ? [plannedModal.trip.destinationPoint.latitude, plannedModal.trip.destinationPoint.longitude]
            : null
        }
        mode={plannedModal.trip.mode}
        cancelledTripIds={plannedModal.cancelledTripIds}
        onClose={() => setPlannedModal(null)}
      />
    ) : null;

  if (variant === "embedded") {
    return (
      <>
        <div className="rounded-2xl border border-(--accent-border) bg-(--bg-card) p-3.5 shadow-sm">
          <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-(--accent-text)">
            <span className="size-2 rounded-full bg-(--accent) animate-pulse" />
            <span>Aktywna podróż na żywo</span>
          </p>
          {innerContent}
        </div>
        {modalNode}
      </>
    );
  }

  return (
    <>
      <div className="border-b border-(--border-subtle) bg-(--bg-card)">
        <div className="mx-auto max-w-7xl px-3.5 py-2.5 sm:px-6 lg:px-8">{innerContent}</div>
      </div>
      {modalNode}
    </>
  );
}
