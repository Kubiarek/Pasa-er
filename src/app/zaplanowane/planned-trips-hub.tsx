"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Bell,
  BellOff,
  CalendarClock,
  Check,
  Clock,
  Compass,
  Lock,
  Navigation,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";

import { ActiveTripBanner } from "@/components/active-trip-banner";
import { JourneyDetailsModal } from "@/components/journey-details-modal";
import { SegmentedPillControl, SquashSwitch } from "@/components/ui-craft";
import { lineSolidBadgeClass } from "@/lib/line-style";
import { triggerHaptic } from "@/lib/native-bridge";
import { classifyRailTrain } from "@/lib/rail/config";
import {
  ACTIVE_TRIP_LEAD_MINUTES,
  canStartActiveTripNow,
  DEFAULT_NOTIFICATION_PREFS,
  journeyIdentityKey,
  pruneExpiredTrips,
  readActiveTrip,
  readNotificationPrefs,
  readPlannedTrips,
  recordPlannedTripFinalDelays,
  removePlannedTrip,
  saveNotificationPrefs,
  startActiveTrip,
  subscribeActiveTrip,
  subscribeNotificationPrefs,
  subscribePlannedTrips,
  type ActiveTrackedTrip,
  type NotificationPreferences,
  type PlannedTrip,
} from "@/lib/trip-tracker";

const toClock = (seconds: number) => {
  const norm = ((Math.round(seconds) % 86_400) + 86_400) % 86_400;
  return `${String(Math.floor(norm / 3600)).padStart(2, "0")}:${String(Math.floor((norm % 3600) / 60)).padStart(2, "0")}`;
};

function formatRelativeUntil(epochMs: number, nowMs: number): { label: string; isSoon: boolean; isPast: boolean } {
  const diffMin = Math.round((epochMs - nowMs) / 60_000);
  if (diffMin < -5) {
    return { label: "Czas odjazdu minął", isSoon: false, isPast: true };
  }
  if (diffMin <= 0) {
    return { label: "Odjazd teraz", isSoon: true, isPast: false };
  }
  if (diffMin < 60) {
    return { label: `za ${diffMin} min`, isSoon: diffMin <= ACTIVE_TRIP_LEAD_MINUTES, isPast: false };
  }
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  if (h < 24) {
    return { label: m > 0 ? `za ${h} godz. ${m} min` : `za ${h} godz.`, isSoon: false, isPast: false };
  }
  const days = Math.floor(h / 24);
  return { label: days === 1 ? "Jutro" : `za ${days} dni`, isSoon: false, isPast: false };
}

function formatDateBadge(dateKey: string | undefined): string {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return "Dziś";
  const todayKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  if (dateKey === todayKey) return "Dziś";
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat("pl-PL", {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(Date.UTC(y, m - 1, d, 12, 0, 0)));
}

export function PlannedTripsHub() {
  const [tab, setTab] = useState<"trips" | "settings">("trips");
  const [trips, setTrips] = useState<PlannedTrip[]>([]);
  const [activeTrip, setActiveTrip] = useState<ActiveTrackedTrip | null>(null);
  const [prefs, setPrefs] = useState<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFS);
  const [nowMs, setNowMs] = useState<number>(0);
  const [detailTrip, setDetailTrip] = useState<PlannedTrip | null>(null);
  const [cancelledTripIds, setCancelledTripIds] = useState<string[]>([]);
  const [liveDelayByTripId, setLiveDelayByTripId] = useState<Record<string, number | null>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [collapsingIds, setCollapsingIds] = useState<Set<string>>(() => new Set());
  const [startError, setStartError] = useState<string | null>(null);
  const [permState, setPermState] = useState<"granted" | "denied" | "default" | "unsupported">("default");
  const [testSent, setTestSent] = useState(false);

  useEffect(() => {
    const sync = () => {
      const now = Date.now();
      pruneExpiredTrips(now);
      setTrips(readPlannedTrips(now));
      setActiveTrip(readActiveTrip(now));
      setPrefs(readNotificationPrefs());
      setNowMs(now);
      if (typeof window !== "undefined") {
        if (!("Notification" in window)) setPermState("unsupported");
        else setPermState(Notification.permission);
      }
    };
    const t = window.setTimeout(sync, 0);
    const u1 = subscribePlannedTrips(() => setTrips(readPlannedTrips()));
    const u2 = subscribeNotificationPrefs(() => setPrefs(readNotificationPrefs()));
    const u3 = subscribeActiveTrip(() => setActiveTrip(readActiveTrip()));
    const clock = window.setInterval(() => {
      const now = Date.now();
      pruneExpiredTrips(now);
      setNowMs(now);
    }, 20_000);
    return () => {
      window.clearTimeout(t);
      u1();
      u2();
      u3();
      window.clearInterval(clock);
    };
  }, []);

  // Sprawdzaj na żywo w GTFS-RT, czy którykolwiek kurs z zapisanych podróży został odwołany lub opóźniony
  useEffect(() => {
    if (trips.length === 0) return;
    let active = true;
    const queries = trips.flatMap((t) =>
      t.journey.legs.map((l) => ({
        tripId: l.tripExternalId,
        mode: l.mode,
        serviceDate: t.journey.serviceDate,
      })),
    );
    if (queries.length === 0) return;

    const checkStatuses = async () => {
      try {
        const res = await fetch("/api/zditm/trip-status", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ trips: queries }),
        });
        if (!res.ok || !active) return;
        const payload = (await res.json()) as {
          statuses?: Record<string, { cancelled?: boolean; delaySeconds?: number | null }>;
        };
        const statuses = payload.statuses ?? {};
        const cancelled: string[] = [];
        const delayMap: Record<string, number | null> = {};
        for (const [id, st] of Object.entries(statuses)) {
          if (st?.cancelled) cancelled.push(id);
          if (typeof st?.delaySeconds === "number" && Number.isFinite(st.delaySeconds)) {
            delayMap[id] = st.delaySeconds;
          }
        }
        recordPlannedTripFinalDelays(delayMap);
        if (active) {
          setCancelledTripIds(cancelled);
          setLiveDelayByTripId(delayMap);
        }
      } catch {
        // Ignoruj chwilowy brak sieci
      }
    };

    void checkStatuses();
    const timer = window.setInterval(() => void checkStatuses(), 45_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [trips]);

  const updatePref = <K extends keyof NotificationPreferences>(key: K, value: NotificationPreferences[K]) => {
    triggerHaptic("selection");
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    saveNotificationPrefs(next);
  };

  const requestNotifPermission = async () => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    try {
      const res = await Notification.requestPermission();
      setPermState(res);
      if (res === "granted") {
        updatePref("browserNotifications", true);
        new Notification("Pasażer Szczecin", {
          body: `Powiadomienia włączone. Przypomnimy ${prefs.reminderLeadMinutes} min przed zaplanowanym wyjazdem.`,
          icon: "/icons/icon-192.png",
        });
        setTestSent(true);
        window.setTimeout(() => setTestSent(false), 3000);
      }
    } catch {
      // Ignoruj
    }
  };

  const collapseAndRemoveTrip = (id: string) => {
    setCollapsingIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setConfirmDeleteId(null);
    window.setTimeout(() => {
      removePlannedTrip(id);
      setCollapsingIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }, 210);
  };

  // Odfiltruj z listy nadchodzących podróż, która jest już wyświetlana jako aktywna w miejscu (zero dublowania!)
  const activeKey = activeTrip ? journeyIdentityKey(activeTrip.journey) : null;
  const upcomingTrips = trips.filter(
    (item) =>
      (!activeTrip || item.id !== activeTrip.plannedTripId) &&
      (!activeKey || journeyIdentityKey(item.journey) !== activeKey),
  );
  const totalBadgeCount = upcomingTrips.length + (activeTrip ? 1 : 0);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">Podróże</h1>
          <p className="text-xs text-(--text-secondary)">
            Aktywny przejazd na żywo, przyszłe podróże z przypomnieniem i ustawienia powiadomień
          </p>
        </div>

        <SegmentedPillControl
          value={tab}
          onChange={setTab}
          className="w-full bg-(--bg-card) sm:w-auto sm:min-w-72"
          buttonClassName="py-2 text-xs"
          options={[
            {
              id: "trips",
              label: (
                <>
                  <CalendarClock className="size-3.5" strokeWidth={2} />
                  <span>Przejazdy ({totalBadgeCount})</span>
                </>
              ),
            },
            {
              id: "settings",
              label: (
                <>
                  <SlidersHorizontal className="size-3.5" strokeWidth={2} />
                  <span>Powiadomienia</span>
                </>
              ),
            },
          ]}
        />
      </div>

      {tab === "trips" && (
        <div className="space-y-3">
          {/* Aktywna podróż wyświetlana W MIEJSCU w /zaplanowane (bez dublowania paska u góry!) */}
          <ActiveTripBanner variant="embedded" />

          {startError && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-(--warn-border) bg-(--warn-soft) px-3.5 py-2.5 text-xs font-semibold text-(--warn-text)">
              <span>{startError}</span>
              <button type="button" onClick={() => setStartError(null)} className="underline">
                OK
              </button>
            </div>
          )}

          {upcomingTrips.length === 0 && !activeTrip ? (
            <div className="rounded-2xl border border-dashed border-(--border-strong) bg-(--bg-card) p-6 text-center">
              <div className="mx-auto mb-2.5 flex size-10 items-center justify-center rounded-xl bg-(--accent-soft) text-(--accent-text)">
                <CalendarClock className="size-5" strokeWidth={2} />
              </div>
              <p className="text-sm font-bold text-foreground">Brak zaplanowanych podróży</p>
              <p className="mx-auto mt-1 max-w-md text-xs text-(--text-secondary)">
                Gdy wyszukasz połączenie na późniejszą godzinę lub inny dzień i klikniesz w kafelek, zamiast przycisku{" "}
                <strong className="text-foreground">Jedź</strong> pojawi się{" "}
                <strong className="text-foreground">Zaplanuj</strong>. Zapisana trasa pojawi się tutaj, a aplikacja
                przypomni Ci {prefs.reminderLeadMinutes} min przed wyjazdem i ostrzeże przy odwołaniu kursu.
              </p>
              <Link
                href="/"
                className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-(--accent) px-4 text-xs font-bold text-white transition hover:bg-(--accent-hover)"
              >
                <Compass className="size-3.5" strokeWidth={2} />
                <span>Wyszukaj przyszłe połączenie</span>
              </Link>
            </div>
          ) : upcomingTrips.length > 0 ? (
            <div className="space-y-2.5">
              {upcomingTrips.map((item) => {
                const rel = nowMs > 0 ? formatRelativeUntil(item.departureEpochMs, nowMs) : null;
                const lastLeg = item.journey.legs[item.journey.legs.length - 1];
                const finalDelay =
                  (lastLeg ? liveDelayByTripId[lastLeg.tripExternalId] : undefined) ??
                  item.lastKnownFinalDelaySeconds ??
                  null;
                const canStart =
                  nowMs > 0
                    ? canStartActiveTripNow(item.journey, nowMs, finalDelay)
                    : { allowed: false as const, reason: "too-early" as const, minutesUntil: 999 };
                const isExpiredTrip = !canStart.allowed && canStart.reason === "expired";
                const isConfirmingDelete = !isExpiredTrip && confirmDeleteId === item.id;
                const isCollapsing = collapsingIds.has(item.id);
                const itemCancelledLegs = item.journey.legs.filter((l) => cancelledTripIds.includes(l.tripExternalId));
                const hasCancelledLeg = itemCancelledLegs.length > 0;
                const finalDelayMin =
                  typeof finalDelay === "number" && Number.isFinite(finalDelay) && finalDelay >= 120
                    ? Math.round(finalDelay / 60)
                    : null;

                return (
                  <div
                    key={item.id}
                    data-collapsing={isCollapsing ? "true" : undefined}
                    className="pasazer-collapsible"
                  >
                    <div>
                      <article
                        className={`rounded-2xl border p-3.5 transition ${
                          hasCancelledLeg
                            ? "border-(--danger-border) bg-(--danger-soft)/35 hover:border-(--danger-border)"
                            : "border-(--border-subtle) bg-(--bg-card) hover:border-(--border-strong)"
                        }`}
                      >
                    <div className="flex flex-wrap items-start justify-between gap-2.5">
                      <button
                        type="button"
                        onClick={() => setDetailTrip(item)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md bg-(--bg-elevated) px-2 py-0.5 text-[11px] font-bold text-foreground">
                            {formatDateBadge(item.journey.serviceDate)}
                          </span>
                          <span className="text-base font-bold text-foreground tabular-nums">
                            {toClock(item.journey.totalDepartureSeconds)} → {toClock(item.journey.totalArrivalSeconds)}
                          </span>
                          <span className="text-xs text-(--text-secondary) tabular-nums">
                            {item.journey.totalDurationMinutes} min
                          </span>
                          {hasCancelledLeg && (
                            <span className="rounded-md bg-[#DC2626] px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
                              ODWOŁANY
                            </span>
                          )}
                          {!hasCancelledLeg && finalDelayMin !== null && (
                            <span className="rounded-md bg-(--warn-soft) px-1.5 py-0.5 text-[11px] font-bold text-(--warn-text) tabular-nums">
                              +{finalDelayMin} min
                            </span>
                          )}
                          {rel && (
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                                rel.isPast
                                  ? "bg-(--danger-soft) text-(--danger-text)"
                                  : rel.isSoon
                                    ? "bg-(--accent-soft) text-(--accent-text)"
                                    : "bg-(--bg-elevated) text-(--text-secondary)"
                              }`}
                            >
                              {rel.label}
                            </span>
                          )}
                        </div>

                        <p className="mt-1 truncate text-xs font-semibold text-foreground">
                          {item.originLabel} → {item.destinationLabel}
                        </p>

                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {item.journey.legs.map((leg, idx) => {
                            const isLegCancelled = cancelledTripIds.includes(leg.tripExternalId);
                            const trainMeta =
                              leg.mode === "TRAIN"
                                ? classifyRailTrain(
                                    leg.line,
                                    leg.direction,
                                    leg.stops?.map((s) => s.name),
                                  )
                                : null;
                            return (
                              <span key={`${leg.tripExternalId}-${idx}`} className="inline-flex items-center gap-1">
                                {idx > 0 && <span className="text-(--text-muted)">›</span>}
                                <span
                                  style={isLegCancelled || !trainMeta ? undefined : { backgroundColor: trainMeta.colorHex }}
                                  className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                                    isLegCancelled
                                      ? "bg-zinc-500/80 text-white line-through opacity-75"
                                      : trainMeta
                                        ? "text-white"
                                        : lineSolidBadgeClass(leg.line, leg.mode, Boolean(leg.onDemand))
                                  }`}
                                >
                                  {leg.line}
                                </span>
                              </span>
                            );
                          })}
                          {hasCancelledLeg ? (
                            <span className="ml-1 text-[11px] font-semibold text-(--danger-text)">
                              Odwołana linia: {itemCancelledLegs.map((l) => `${l.line} (${toClock(l.scheduledDepartureSeconds)})`).join(", ")}
                            </span>
                          ) : (
                            <span className="ml-1 inline-flex items-center gap-1 text-[11px] text-(--text-muted)">
                              <Bell className="size-3" strokeWidth={2} />
                              <span>Przypomnienie {prefs.reminderLeadMinutes} min przed</span>
                            </span>
                          )}
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {canStart.allowed ? (
                          <button
                            type="button"
                            onClick={() => {
                              const res = startActiveTrip({
                                originLabel: item.originLabel,
                                destinationLabel: item.destinationLabel,
                                originPoint: item.originPoint,
                                destinationPoint: item.destinationPoint,
                                mode: item.mode,
                                plannedTripId: item.id,
                                lastKnownFinalDelaySeconds: finalDelay,
                                journey: item.journey,
                              });
                              if (res.ok) {
                                setStartError(null);
                                triggerHaptic("success");
                              } else {
                                setStartError(res.message);
                                triggerHaptic("warning");
                              }
                            }}
                            className="inline-flex h-8 items-center gap-1 rounded-xl bg-(--accent) px-3 text-xs font-bold text-white transition hover:bg-(--accent-hover)"
                          >
                            <Navigation className="size-3.5" strokeWidth={2} />
                            <span>Jedź</span>
                          </button>
                        ) : (
                          <span
                            title={
                              isExpiredTrip
                                ? "Ta podróż już się zakończyła — zniknie automatycznie po 30 min od przyjazdu"
                                : `Przycisk „Jedź” odblokuje się automatycznie ${ACTIVE_TRIP_LEAD_MINUTES} min przed odjazdem`
                            }
                            className="inline-flex h-8 items-center gap-1 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-2.5 text-[11px] font-semibold text-(--text-muted)"
                          >
                            <Lock className="size-3" strokeWidth={2} />
                            <span>{isExpiredTrip ? "Zakończona" : "Zaplanowano"}</span>
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (isExpiredTrip) {
                              triggerHaptic("light");
                              collapseAndRemoveTrip(item.id);
                              return;
                            }
                            triggerHaptic("selection");
                            setConfirmDeleteId(isConfirmingDelete ? null : item.id);
                          }}
                          aria-label={isExpiredTrip ? "Usuń zakończony przejazd" : "Usuń zaplanowany przejazd"}
                          className="inline-flex size-9 items-center justify-center rounded-xl border border-(--border-subtle) bg-(--bg-elevated) text-(--text-muted) hover:text-(--danger-text) sm:size-8"
                        >
                          <Trash2 className="size-4 sm:size-3.5" strokeWidth={2} />
                        </button>
                      </div>
                    </div>

                    {/* Potwierdzenie usunięcia przyszłej zaplanowanej podróży (zakończone usuwają się 1 kliknięciem) */}
                    {isConfirmingDelete && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-(--danger-border) bg-(--danger-soft) px-3 py-2 text-xs">
                        <span className="font-semibold text-(--danger-text)">
                          Czy na pewno usunąć tę zaplanowaną podróż?
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2.5 py-1.5 text-[11px] font-semibold text-foreground sm:py-1"
                          >
                            Anuluj
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic("warning");
                              collapseAndRemoveTrip(item.id);
                            }}
                            className="rounded-lg bg-[#DC2626] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#B91C1C] sm:py-1"
                          >
                            Tak, usuń
                          </button>
                        </div>
                      </div>
                    )}
                      </article>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      )}

      {tab === "settings" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-4">
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-(--accent-soft) text-(--accent-text)">
                {permState === "granted" ? (
                  <Bell className="size-4.5" strokeWidth={2} />
                ) : (
                  <BellOff className="size-4.5" strokeWidth={2} />
                )}
              </span>
              <div>
                <p className="text-sm font-bold text-foreground">Powiadomienia systemowe i pasek aktywnej jazdy</p>
                <p className="text-xs text-(--text-secondary)">
                  {permState === "granted"
                    ? "Aktywne — przypomnimy przed wyjazdem i przypniemy jedno ciche powiadomienie z postępem w trakcie jazdy."
                    : permState === "denied"
                      ? "Zablokowane w ustawieniach przeglądarki. Odblokuj je w ustawieniach witryny."
                      : permState === "unsupported"
                        ? "Na iPhone dodaj aplikację do ekranu głównego (Udostępnij → Do ekranu początkowego), aby odbierać powiadomienia."
                        : "Zezwól na powiadomienia, aby otrzymywać przypomnienia oraz aktywny pasek postępu podczas jazdy."}
                </p>
              </div>
            </div>
            {permState !== "unsupported" && permState !== "denied" && (
              <button
                type="button"
                onClick={() => void requestNotifPermission()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-(--accent) px-3.5 text-xs font-bold text-white transition hover:bg-(--accent-hover)"
              >
                {testSent ? <Check className="size-3.5" strokeWidth={2.2} /> : <Bell className="size-3.5" strokeWidth={2} />}
                <span>{permState === "granted" ? (testSent ? "Wysłano test!" : "Testuj powiadomienie") : "Włącz powiadomienia"}</span>
              </button>
            )}
          </div>

          <div className="rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-4">
            <div className="flex items-center gap-2">
              <Clock className="size-4 text-(--accent)" strokeWidth={2} />
              <p className="text-sm font-bold text-foreground">Przypomnienie przed zaplanowanym wyjazdem</p>
            </div>
            <p className="mt-1 text-xs text-(--text-secondary)">
              Ile wcześniej chcesz otrzymać przypomnienie o zbliżającej się podróży?
            </p>
            <div className="mt-3 grid grid-cols-4 gap-1.5">
              {([15, 30, 60, 90] as const).map((min) => (
                <button
                  key={min}
                  type="button"
                  onClick={() => updatePref("reminderLeadMinutes", min)}
                  className={`h-9 rounded-xl border text-xs font-bold tabular-nums transition ${
                    prefs.reminderLeadMinutes === min
                      ? "border-(--accent) bg-(--accent) text-white"
                      : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground"
                  }`}
                >
                  {min === 60 ? "1 godz." : `${min} min`}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-(--border-subtle) overflow-hidden rounded-2xl border border-(--border-subtle) bg-(--bg-card)">
            {(
              [
                {
                  key: "warnOnCancelled",
                  title: "Odwołany kurs",
                  desc: "Natychmiastowy alert, jeśli ZDiTM lub PKP odwoła kurs z Twojej trasy.",
                },
                {
                  key: "warnOnDisruptions",
                  title: "Utrudnienia ZDiTM na trasie",
                  desc: "Informuj wyłącznie, gdy komunikat dotyczy linii z Twojej zaplanowanej lub aktywnej podróży.",
                },
                {
                  key: "warnOnTransferRisk",
                  title: "Zagrożona przesiadka",
                  desc: "Ostrzegaj, gdy opóźnienie pierwszego pojazdu zmniejszy czas na przesiadkę i zaproponuj Plan B.",
                },
                {
                  key: "liveProgressUpdates",
                  title: "Przypięte powiadomienie w trakcie „Jedź”",
                  desc: "Jedno ciche, aktywne powiadomienie z aktualną linią, czasem i przyciskiem „Alternatywa” (automatycznie znika po przyjeździe).",
                },
                {
                  key: "useGpsTracking",
                  title: "Lokalizacja GPS w trakcie podróży",
                  desc: "Pokazuje odległość do przystanku i automatycznie dobiera połączenia w „Alternatywa” z Twojej pozycji.",
                },
              ] as const
            ).map((row) => {
              const checked = prefs[row.key];
              return (
                <SquashSwitch
                  key={row.key}
                  checked={checked}
                  onChange={(next) => updatePref(row.key, next)}
                  className="rounded-none border-0 bg-transparent px-4 py-3.5 hover:bg-(--bg-hover)/40"
                >
                  <p className="text-sm font-semibold text-foreground">{row.title}</p>
                  <p className="text-xs text-(--text-secondary)">{row.desc}</p>
                </SquashSwitch>
              );
            })}
          </div>
        </div>
      )}

      {detailTrip && (
        <JourneyDetailsModal
          journey={detailTrip.journey}
          originLabel={detailTrip.originLabel}
          destinationLabel={detailTrip.destinationLabel}
          originPoint={detailTrip.originPoint}
          destinationPoint={detailTrip.destinationPoint}
          mode={detailTrip.mode}
          cancelledTripIds={cancelledTripIds}
          onClose={() => setDetailTrip(null)}
        />
      )}
    </section>
  );
}
