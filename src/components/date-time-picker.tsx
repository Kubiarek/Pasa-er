"use client";

import { useEffect, useRef, useState } from "react";
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, Clock, Minus, Plus, X } from "lucide-react";

export type TimeType = "depart" | "arrive";

type DateTimePickerProps = {
  date: string;
  time: string;
  timeType: TimeType;
  isLiveNow: boolean;
  todayKey: string;
  tomorrowKey: string;
  dayAfterKey: string;
  onChange: (next: { date: string; time: string; timeType: TimeType; isLiveNow: boolean }) => void;
};

const WEEKDAY_HEADERS = ["Pn", "Wt", "Śr", "Cz", "Pt", "So", "Nd"];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTE_STEPS = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

function formatShortPolishDate(dateKey: string, todayKey: string, tomorrowKey: string): string {
  if (!dateKey || dateKey === todayKey) return "Dziś";
  if (dateKey === tomorrowKey) return "Jutro";
  const parsed = new Date(`${dateKey}T12:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return dateKey;
  return new Intl.DateTimeFormat("pl-PL", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(parsed);
}

function formatMonthYear(year: number, monthIndex: number): string {
  const d = new Date(Date.UTC(year, monthIndex, 1));
  const raw = new Intl.DateTimeFormat("pl-PL", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function addMinutesToClock(dateKey: string, timeStr: string, deltaMinutes: number): { date: string; time: string } {
  const [h, m] = timeStr.split(":").map(Number);
  const baseMinutes = (Number.isInteger(h) ? h : 0) * 60 + (Number.isInteger(m) ? m : 0) + deltaMinutes;
  const dayShift = Math.floor(baseMinutes / 1440);
  const normalizedMin = ((baseMinutes % 1440) + 1440) % 1440;

  let nextDate = dateKey;
  if (dayShift !== 0 && dateKey) {
    const d = new Date(`${dateKey}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime())) {
      d.setUTCDate(d.getUTCDate() + dayShift);
      nextDate = d.toISOString().slice(0, 10);
    }
  }
  const hh = String(Math.floor(normalizedMin / 60)).padStart(2, "0");
  const mm = String(normalizedMin % 60).padStart(2, "0");
  return { date: nextDate, time: `${hh}:${mm}` };
}

function nowWarsawDateTime(offsetMinutes = 0, roundUpTo5 = false): { date: string; time: string } {
  let targetMs = Date.now() + offsetMinutes * 60_000;
  if (roundUpTo5) {
    const fiveMin = 5 * 60_000;
    targetMs = Math.ceil(targetMs / fiveMin) * fiveMin;
  }
  const target = new Date(targetMs);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(target);
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "00";
  const hh = String(Number(pick("hour")) % 24).padStart(2, "0");
  return {
    date: `${pick("year")}-${pick("month")}-${pick("day")}`,
    time: `${hh}:${pick("minute")}`,
  };
}

function parseTimeParts(timeStr: string): { hour: number; minute: number } {
  const [h, m] = timeStr.split(":").map(Number);
  return {
    hour: Number.isInteger(h) && h >= 0 && h <= 23 ? h : 8,
    minute: Number.isInteger(m) && m >= 0 && m <= 59 ? m : 0,
  };
}

function formatTimeParts(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function buildCalendarCells(year: number, monthIndex: number): (string | null)[] {
  const firstDay = new Date(Date.UTC(year, monthIndex, 1));
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const startOffset = (firstDay.getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array.from({ length: startOffset }, () => null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    const iso = `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    cells.push(iso);
  }
  return cells;
}

/**
 * Kompaktowa pigułka wyboru czasu (`Odjazd: Teraz ▾` / `Przyjazd: 12:00 ▾`).
 * Kliknięcie otwiera czysty popover (desktop) lub bottom sheet (mobile).
 */
export function DateTimePicker({
  date,
  time,
  timeType,
  isLiveNow,
  todayKey,
  tomorrowKey,
  dayAfterKey,
  onChange,
}: DateTimePickerProps) {
  const [open, setOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [viewYear, setViewYear] = useState(2026);
  const [viewMonth, setViewMonth] = useState(0);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onPointerDown = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  const { hour: selectedHour, minute: selectedMinute } = parseTimeParts(time || "08:00");
  const isSelectedToday = Boolean(todayKey && date === todayKey);
  const currentNow = todayKey ? nowWarsawDateTime(0) : null;
  const currentNowParts = currentNow ? parseTimeParts(currentNow.time) : null;
  const minTodayTotalMin =
    isSelectedToday && currentNow && currentNow.date === todayKey && currentNowParts
      ? currentNowParts.hour * 60 + currentNowParts.minute
      : null;

  const isHourDisabledToday = (h: number) => minTodayTotalMin !== null && h * 60 + 59 < minTodayTotalMin;
  const isMinuteDisabledToday = (h: number, m: number) => minTodayTotalMin !== null && h * 60 + m < minTodayTotalMin;

  const canStepBackward = (deltaMinutes: number): boolean => {
    if (minTodayTotalMin === null) return true;
    const shifted = addMinutesToClock(date || todayKey, time || currentNow?.time || "00:00", deltaMinutes);
    if (shifted.date < todayKey) return false;
    if (shifted.date === todayKey && currentNow && shifted.time < currentNow.time) return false;
    return true;
  };

  const stepTime = (deltaMinutes: number) => {
    const now = nowWarsawDateTime(0);
    const shifted = addMinutesToClock(date || now.date, time || now.time, deltaMinutes);
    if (deltaMinutes < 0 && todayKey && currentNow) {
      if (shifted.date < todayKey || (shifted.date === todayKey && shifted.time < currentNow.time)) {
        onChange({ date: currentNow.date, time: currentNow.time, timeType, isLiveNow: timeType === "depart" });
        return;
      }
    }
    onChange({ date: shifted.date, time: shifted.time, timeType, isLiveNow: false });
  };

  const switchTimeType = (nextType: TimeType) => {
    if (nextType === timeType) return;
    if (nextType === "arrive") {
      if (isLiveNow) {
        const next = nowWarsawDateTime(30, true);
        onChange({ date: next.date, time: next.time, timeType: "arrive", isLiveNow: false });
      } else {
        onChange({ date: date || todayKey, time: time || "12:00", timeType: "arrive", isLiveNow: false });
      }
    } else {
      const current = nowWarsawDateTime(0);
      onChange({ date: current.date, time: current.time, timeType: "depart", isLiveNow: true });
    }
  };

  const toggleCalendar = () => {
    const refDate = date || todayKey;
    if (refDate && /^\d{4}-\d{2}-\d{2}$/.test(refDate)) {
      const [y, m] = refDate.split("-").map(Number);
      setViewYear(y);
      setViewMonth(m - 1);
    }
    setCalendarOpen((prev) => !prev);
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(next.getUTCFullYear());
    setViewMonth(next.getUTCMonth());
  };

  const calendarCells = buildCalendarCells(viewYear, viewMonth);
  const dayLabel = formatShortPolishDate(date, todayKey, tomorrowKey);
  const pillSummary =
    timeType === "depart" && isLiveNow
      ? "Odjazd: Teraz"
      : `${timeType === "arrive" ? "Przyjazd" : "Odjazd"}: ${dayLabel !== "Dziś" ? `${dayLabel}, ` : ""}${time || "08:00"}`;

  return (
    <div ref={wrapperRef} className="relative min-w-0 flex-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen((prev) => !prev);
          setCalendarOpen(false);
        }}
        className={`flex h-10 w-full items-center justify-between gap-2 rounded-xl border px-3 text-xs font-semibold transition ${
          open || timeType === "arrive" || !isLiveNow
            ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <Clock className="size-3.5 shrink-0" strokeWidth={2} />
          <span className="truncate tabular-nums">{pillSummary}</span>
        </span>
        <ChevronDown
          className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          strokeWidth={2}
        />
      </button>

      {open && (
        <>
          {/* Tło przyciemniające tylko na mobile (bottom sheet) */}
          <div
            className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs md:hidden"
            onClick={() => setOpen(false)}
          />
          <div className="fixed inset-x-0 bottom-0 z-50 max-h-[84dvh] overflow-y-auto rounded-t-2xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl md:absolute md:inset-x-auto md:bottom-auto md:left-0 md:top-full md:mt-2 md:w-[340px] md:rounded-2xl md:p-4">
            <div className="mb-3 flex items-center justify-between md:hidden">
              <span className="text-sm font-bold text-[var(--text-primary)]">Czas podróży</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Zamknij wybór czasu"
                className="rounded-lg p-1 text-[var(--text-secondary)]"
              >
                <X className="size-4" strokeWidth={2} />
              </button>
            </div>

            {/* Przełącznik Odjazd o / Przyjazd na */}
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => switchTimeType("depart")}
                className={`rounded-lg py-1.5 transition ${
                  timeType === "depart"
                    ? "bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Odjazd o
              </button>
              <button
                type="button"
                onClick={() => switchTimeType("arrive")}
                className={`rounded-lg py-1.5 transition ${
                  timeType === "arrive"
                    ? "bg-[var(--accent)] text-white shadow-xs"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Przyjazd na
              </button>
            </div>

            {/* Szybkie skróty */}
            <div className="mt-3 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const now = nowWarsawDateTime(0);
                  onChange({ date: now.date, time: now.time, timeType: "depart", isLiveNow: true });
                  setOpen(false);
                }}
                className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                  timeType === "depart" && isLiveNow
                    ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Teraz
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = nowWarsawDateTime(15);
                  onChange({ date: next.date, time: next.time, timeType, isLiveNow: false });
                }}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] tabular-nums transition hover:text-[var(--text-primary)]"
              >
                +15 min
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = nowWarsawDateTime(30, timeType === "arrive");
                  onChange({ date: next.date, time: next.time, timeType, isLiveNow: false });
                }}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] tabular-nums transition hover:text-[var(--text-primary)]"
              >
                +30 min
              </button>
              {timeType === "arrive" && (
                <button
                  type="button"
                  onClick={() => {
                    const next = nowWarsawDateTime(60, true);
                    onChange({ date: next.date, time: next.time, timeType: "arrive", isLiveNow: false });
                  }}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] tabular-nums transition hover:text-[var(--text-primary)]"
                >
                  Za 1 godz.
                </button>
              )}
            </div>

            {/* Wybór dnia */}
            <div className="mt-3 flex items-center gap-1.5">
              <div className="grid flex-1 grid-cols-3 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setCalendarOpen(false);
                    const now = nowWarsawDateTime(0);
                    if (timeType === "depart") {
                      onChange({ date: now.date, time: now.time, timeType: "depart", isLiveNow: true });
                    } else if ((time || now.time) < now.time) {
                      const next = nowWarsawDateTime(30, true);
                      onChange({ date: next.date, time: next.time, timeType: "arrive", isLiveNow: false });
                    } else {
                      onChange({ date: now.date, time: time || now.time, timeType: "arrive", isLiveNow: false });
                    }
                  }}
                  className={`rounded-lg py-1 transition ${
                    date === todayKey
                      ? "bg-[var(--bg-card)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Dziś
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCalendarOpen(false);
                    onChange({
                      date: tomorrowKey,
                      time: date === todayKey && isLiveNow ? "08:00" : time || "08:00",
                      timeType,
                      isLiveNow: false,
                    });
                  }}
                  className={`rounded-lg py-1 transition ${
                    date === tomorrowKey
                      ? "bg-[var(--bg-card)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Jutro
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCalendarOpen(false);
                    onChange({
                      date: dayAfterKey,
                      time: date === todayKey && isLiveNow ? "08:00" : time || "08:00",
                      timeType,
                      isLiveNow: false,
                    });
                  }}
                  className={`rounded-lg py-1 transition ${
                    date === dayAfterKey
                      ? "bg-[var(--bg-card)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Pojutrze
                </button>
              </div>
              <button
                type="button"
                onClick={toggleCalendar}
                aria-label="Wybierz inną datę"
                className={`inline-flex h-8.5 items-center justify-center rounded-xl border px-2.5 transition ${
                  calendarOpen
                    ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Calendar className="size-3.5" strokeWidth={2} />
              </button>
            </div>

            {calendarOpen && (
              <div className="mt-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
                <div className="mb-2 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => shiftMonth(-1)}
                    aria-label="Poprzedni miesiąc"
                    className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    <ChevronLeft className="size-4" strokeWidth={2} />
                  </button>
                  <span className="text-xs font-bold text-[var(--text-primary)]">
                    {formatMonthYear(viewYear, viewMonth)}
                  </span>
                  <button
                    type="button"
                    onClick={() => shiftMonth(1)}
                    aria-label="Następny miesiąc"
                    className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    <ChevronRight className="size-4" strokeWidth={2} />
                  </button>
                </div>
                <div className="mb-1 grid grid-cols-7 text-center text-[10px] font-semibold text-[var(--text-muted)]">
                  {WEEKDAY_HEADERS.map((d) => (
                    <span key={d}>{d}</span>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1 text-center text-xs tabular-nums">
                  {calendarCells.map((cellDate, idx) => {
                    if (!cellDate) return <span key={`e-${idx}`} />;
                    const isPast = Boolean(todayKey && cellDate < todayKey);
                    const isSelected = cellDate === date;
                    return (
                      <button
                        key={cellDate}
                        type="button"
                        disabled={isPast}
                        onClick={() => {
                          const now = nowWarsawDateTime(0);
                          if (cellDate === now.date && timeType === "depart") {
                            onChange({ date: now.date, time: now.time, timeType: "depart", isLiveNow: true });
                          } else {
                            const chosen = cellDate !== todayKey && isLiveNow ? "08:00" : time || "08:00";
                            if (cellDate === now.date && chosen < now.time) {
                              const nextArr = nowWarsawDateTime(30, true);
                              onChange({ date: nextArr.date, time: nextArr.time, timeType: "arrive", isLiveNow: false });
                            } else {
                              onChange({ date: cellDate, time: chosen, timeType, isLiveNow: false });
                            }
                          }
                          setCalendarOpen(false);
                        }}
                        className={`h-7 rounded-lg font-semibold transition ${
                          isSelected
                            ? "bg-[var(--accent)] text-white"
                            : isPast
                              ? "cursor-not-allowed text-[var(--text-muted)] opacity-35"
                              : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        {Number(cellDate.slice(8, 10))}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Precyzyjny wybór godziny i minut */}
            <div className="mt-3 flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[var(--text-secondary)]">Godzina i minuty</span>
              <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
                <button
                  type="button"
                  disabled={!canStepBackward(-1)}
                  onClick={() => stepTime(-1)}
                  aria-label="Minuta wcześniej"
                  className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
                >
                  <Minus className="size-3.5" strokeWidth={2} />
                </button>
                <span className="min-w-12 text-center text-xs font-bold text-[var(--text-primary)] tabular-nums">
                  {formatTimeParts(selectedHour, selectedMinute)}
                </span>
                <button
                  type="button"
                  onClick={() => stepTime(1)}
                  aria-label="Minuta później"
                  className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  <Plus className="size-3.5" strokeWidth={2} />
                </button>
              </div>
            </div>

            {isSelectedToday && tomorrowKey && minTodayTotalMin !== null && minTodayTotalMin >= 60 && (
              <div className="mt-2 flex items-center justify-between rounded-lg bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]">
                <span>Minione godziny na dziś są zablokowane.</span>
                <button
                  type="button"
                  onClick={() => onChange({ date: tomorrowKey, time: "08:00", timeType, isLiveNow: false })}
                  className="font-bold text-[var(--accent-text)] hover:underline"
                >
                  Jutro
                </button>
              </div>
            )}

            <div className="mt-2 grid grid-cols-6 gap-1 tabular-nums">
              {HOURS.map((h) => {
                const disabled = isHourDisabledToday(h);
                return (
                  <button
                    key={h}
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      let nextMin = selectedMinute;
                      if (minTodayTotalMin !== null && h * 60 + nextMin < minTodayTotalMin) {
                        nextMin = Math.min(59, Math.ceil((minTodayTotalMin - h * 60) / 5) * 5);
                        if (h * 60 + nextMin < minTodayTotalMin) nextMin = minTodayTotalMin - h * 60;
                      }
                      onChange({
                        date: date || todayKey,
                        time: formatTimeParts(h, nextMin),
                        timeType,
                        isLiveNow: false,
                      });
                    }}
                    className={`rounded-lg py-1.5 text-xs font-bold transition ${
                      h === selectedHour && !disabled
                        ? "bg-[var(--accent)] text-white"
                        : disabled
                          ? "cursor-not-allowed bg-[var(--bg-elevated)] text-[var(--text-muted)] opacity-35"
                          : "bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    {String(h).padStart(2, "0")}
                  </button>
                );
              })}
            </div>

            <div className="mt-2 grid grid-cols-6 gap-1 tabular-nums">
              {MINUTE_STEPS.map((m) => {
                const disabled = isMinuteDisabledToday(selectedHour, m);
                return (
                  <button
                    key={m}
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      onChange({
                        date: date || todayKey,
                        time: formatTimeParts(selectedHour, m),
                        timeType,
                        isLiveNow: false,
                      });
                      setOpen(false);
                    }}
                    className={`rounded-lg py-1.5 text-xs font-bold transition ${
                      m === selectedMinute && !disabled
                        ? "border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                        : disabled
                          ? "cursor-not-allowed bg-[var(--bg-elevated)] text-[var(--text-muted)] opacity-35"
                          : "bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    :{String(m).padStart(2, "0")}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setOpen(false)}
              className="mt-3 h-9 w-full rounded-xl bg-[var(--accent)] text-xs font-bold text-white transition hover:bg-[var(--accent-hover)]"
            >
              Gotowe
            </button>
          </div>
        </>
      )}
    </div>
  );
}
