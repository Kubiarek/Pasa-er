"use client";

import { useEffect, useRef, useState } from "react";
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, Clock, X } from "lucide-react";

import { triggerHaptic } from "@/lib/native-bridge";

export type TimeType = "depart" | "arrive";

type DateTimePickerProps = {
  date: string;
  time: string;
  timeType: TimeType;
  isLiveNow: boolean;
  todayKey: string;
  tomorrowKey: string;
  dayAfterKey: string;
  disabled?: boolean;
  onChange: (next: { date: string; time: string; timeType: TimeType; isLiveNow: boolean }) => void;
};

const WEEKDAY_HEADERS = ["Pn", "Wt", "Śr", "Cz", "Pt", "So", "Nd"];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);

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

const WHEEL_ITEM_H = 36;

/**
 * Płynne przewijane koło wyboru (scroll-snap + kółko myszy + kliknięcie) — intuicyjne jak w Jakdojade/iOS!
 */
function ScrollWheelColumn({
  items,
  selected,
  isDisabled,
  onSelect,
  ariaLabel,
}: {
  items: number[];
  selected: number;
  isDisabled: (val: number) => boolean;
  onSelect: (val: number) => void;
  ariaLabel: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const programmaticRef = useRef(false);

  // Przewiń płynnie do wybranej wartości po otwarciu lub zmianie zewnętrznej
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const targetTop = selected * WHEEL_ITEM_H;
    if (Math.abs(el.scrollTop - targetTop) > 2) {
      programmaticRef.current = true;
      el.scrollTo({ top: targetTop, behavior: "smooth" });
      window.setTimeout(() => {
        programmaticRef.current = false;
      }, 240);
    }
  }, [selected]);

  const handleScroll = () => {
    if (programmaticRef.current) return;
    if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(() => {
      const el = listRef.current;
      if (!el) return;
      const idx = Math.max(0, Math.min(items.length - 1, Math.round(el.scrollTop / WHEEL_ITEM_H)));
      const val = items[idx];
      if (val !== undefined && val !== selected && !isDisabled(val)) {
        triggerHaptic("selection");
        onSelect(val);
      }
    }, 90);
  };

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
    };
  }, []);

  return (
    <div className="relative h-45 flex-1 overflow-hidden rounded-xl border border-(--border-subtle) bg-(--bg-elevated)">
      {/* Podświetlony pasek środka (aktywna linia wyboru) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-1.5 top-1/2 z-10 h-9 -translate-y-1/2 rounded-lg border border-(--accent-border) bg-(--accent-soft)/65"
      />
      <div
        ref={listRef}
        onScroll={handleScroll}
        aria-label={ariaLabel}
        className="relative z-20 h-full snap-y snap-mandatory overflow-y-auto py-18 no-scrollbar"
      >
        {items.map((val) => {
          const disabled = isDisabled(val);
          const isSelected = val === selected;
          return (
            <button
              key={val}
              type="button"
              disabled={disabled}
              onClick={() => {
                if (disabled) return;
                triggerHaptic("selection");
                onSelect(val);
              }}
              className={`flex h-9 w-full snap-center items-center justify-center text-base font-bold tabular-nums transition ${
                isSelected
                  ? "scale-105 text-foreground"
                  : disabled
                    ? "cursor-not-allowed text-(--text-muted)/30"
                    : "text-(--text-secondary) hover:text-foreground"
              }`}
            >
              {String(val).padStart(2, "0")}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Kompaktowa pigułka wyboru czasu (`Odjazd: Teraz ▾` / `Przyjazd: 12:00 ▾`)
 * z płynnym scroll-wheel pickerem godzin i minut (komfortowym na telefonie i komputerze).
 */
export function DateTimePicker({
  date,
  time,
  timeType,
  isLiveNow,
  todayKey,
  tomorrowKey,
  dayAfterKey,
  disabled = false,
  onChange,
}: DateTimePickerProps) {
  const [open, setOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [viewYear, setViewYear] = useState(2026);
  const [viewMonth, setViewMonth] = useState(0);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const isOpen = open && !disabled;

  useEffect(() => {
    if (!isOpen) return;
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
  }, [isOpen]);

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

  const handleSelectHour = (h: number) => {
    let m = selectedMinute;
    if (isMinuteDisabledToday(h, m) && currentNowParts) {
      m = currentNowParts.minute;
    }
    onChange({
      date: date || todayKey,
      time: formatTimeParts(h, m),
      timeType,
      isLiveNow: false,
    });
  };

  const handleSelectMinute = (m: number) => {
    onChange({
      date: date || todayKey,
      time: formatTimeParts(selectedHour, m),
      timeType,
      isLiveNow: false,
    });
  };

  const selectDay = (targetDateKey: string) => {
    setCalendarOpen(false);
    const now = nowWarsawDateTime(0);
    if (targetDateKey === todayKey && timeType === "depart") {
      onChange({ date: now.date, time: now.time, timeType: "depart", isLiveNow: true });
      return;
    }
    let nextTime = time || now.time;
    if (targetDateKey === todayKey && nextTime < now.time) {
      nextTime = nowWarsawDateTime(30, true).time;
    }
    onChange({ date: targetDateKey, time: nextTime, timeType, isLiveNow: false });
  };

  const openCalendar = () => {
    const base = date || todayKey;
    if (base && /^\d{4}-\d{2}-\d{2}$/.test(base)) {
      setViewYear(Number(base.slice(0, 4)));
      setViewMonth(Number(base.slice(5, 7)) - 1);
    }
    setCalendarOpen((prev) => !prev);
  };

  const shiftMonth = (delta: number) => {
    const d = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(d.getUTCFullYear());
    setViewMonth(d.getUTCMonth());
  };

  const shortDay = formatShortPolishDate(date, todayKey, tomorrowKey);
  const triggerSummary =
    timeType === "depart" && isLiveNow
      ? "Odjazd: Teraz"
      : `${timeType === "arrive" ? "Przyjazd" : "Odjazd"}: ${shortDay !== "Dziś" ? `${shortDay}, ` : ""}${time || "…"}`;

  const isCustomDay = Boolean(date && date !== todayKey && date !== tomorrowKey && date !== dayAfterKey);

  return (
    <div ref={wrapperRef} className="relative min-w-0 flex-1">
      <button
        type="button"
        disabled={disabled}
        aria-expanded={isOpen}
        onClick={() => {
          if (disabled) return;
          setCalendarOpen(false);
          setOpen((prev) => !prev);
        }}
        className={`flex h-10 w-full items-center justify-between gap-2 rounded-xl border px-3 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-55 ${
          isOpen || !isLiveNow || timeType === "arrive"
            ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
            : "border-(--border-subtle) bg-(--bg-elevated) text-foreground hover:border-(--border-strong)"
        }`}
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate tabular-nums">
          <Clock className="size-3.5 shrink-0" strokeWidth={2} />
          <span className="truncate">{triggerSummary}</span>
        </span>
        <ChevronDown className={`size-3.5 shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`} strokeWidth={2} />
      </button>

      {isOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs md:hidden"
            onClick={() => setOpen(false)}
          />
          <div className="fixed inset-x-0 bottom-0 z-50 max-h-[88dvh] overflow-y-auto rounded-t-2xl border border-(--border-strong) bg-(--bg-card) p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl md:absolute md:inset-x-auto md:bottom-auto md:left-0 md:top-full md:mt-2 md:w-88 md:rounded-2xl">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-bold text-foreground">Kiedy jedziesz?</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Zamknij wybór godziny"
                className="rounded-lg p-1 text-(--text-secondary) hover:bg-(--bg-hover)"
              >
                <X className="size-4" strokeWidth={2} />
              </button>
            </div>

            {/* Tryb: Odjazd / Przyjazd na */}
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  const now = nowWarsawDateTime(0);
                  onChange({ date: now.date, time: now.time, timeType: "depart", isLiveNow: true });
                }}
                className={`rounded-lg py-1.5 transition ${
                  timeType === "depart"
                    ? "bg-(--accent) text-white"
                    : "text-(--text-secondary) hover:text-foreground"
                }`}
              >
                Odjazd o
              </button>
              <button
                type="button"
                onClick={() => {
                  const now = nowWarsawDateTime(0);
                  let nextTime = time || now.time;
                  let nextDate = date || now.date;
                  if (isLiveNow || (nextDate === now.date && nextTime <= now.time)) {
                    const rounded = nowWarsawDateTime(45, true);
                    nextDate = rounded.date;
                    nextTime = rounded.time;
                  }
                  onChange({ date: nextDate, time: nextTime, timeType: "arrive", isLiveNow: false });
                }}
                className={`rounded-lg py-1.5 transition ${
                  timeType === "arrive"
                    ? "bg-(--accent) text-white"
                    : "text-(--text-secondary) hover:text-foreground"
                }`}
              >
                Przyjazd na
              </button>
            </div>

            {/* Szybkie skróty */}
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {timeType === "depart" && (
                <button
                  type="button"
                  onClick={() => {
                    const now = nowWarsawDateTime(0);
                    onChange({ date: now.date, time: now.time, timeType: "depart", isLiveNow: true });
                    setOpen(false);
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                    isLiveNow
                      ? "border-(--accent) bg-(--accent) text-white"
                      : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground"
                  }`}
                >
                  Teraz
                </button>
              )}
              {[15, 30, 60].map((offset) => (
                <button
                  key={offset}
                  type="button"
                  onClick={() => {
                    const next = nowWarsawDateTime(offset);
                    onChange({ date: next.date, time: next.time, timeType, isLiveNow: false });
                  }}
                  className="rounded-lg border border-(--border-subtle) bg-(--bg-elevated) px-2.5 py-1 text-xs font-semibold text-(--text-secondary) tabular-nums transition hover:border-(--border-strong) hover:text-foreground"
                >
                  +{offset === 60 ? "1 godz." : `${offset} min`}
                </button>
              ))}
            </div>

            {/* Dzień */}
            <div className="mt-2.5 grid grid-cols-4 gap-1 text-xs font-semibold">
              {[
                { key: todayKey, label: "Dziś" },
                { key: tomorrowKey, label: "Jutro" },
                { key: dayAfterKey, label: "Pojutrze" },
              ].map((d) => (
                <button
                  key={d.label}
                  type="button"
                  disabled={!d.key}
                  onClick={() => d.key && selectDay(d.key)}
                  className={`rounded-lg border py-1.5 transition ${
                    date === d.key
                      ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                      : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground"
                  }`}
                >
                  {d.label}
                </button>
              ))}
              <button
                type="button"
                onClick={openCalendar}
                className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 transition ${
                  calendarOpen || isCustomDay
                    ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                    : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground"
                }`}
              >
                <Calendar className="size-3" strokeWidth={2} />
                <span>{isCustomDay ? shortDay : "Inny"}</span>
              </button>
            </div>

            {calendarOpen && (
              <div className="mt-2.5 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) p-2.5">
                <div className="mb-2 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => shiftMonth(-1)}
                    aria-label="Poprzedni miesiąc"
                    className="rounded-lg p-1 text-(--text-secondary) hover:bg-(--bg-hover)"
                  >
                    <ChevronLeft className="size-4" strokeWidth={2} />
                  </button>
                  <span className="text-xs font-bold text-foreground">{formatMonthYear(viewYear, viewMonth)}</span>
                  <button
                    type="button"
                    onClick={() => shiftMonth(1)}
                    aria-label="Następny miesiąc"
                    className="rounded-lg p-1 text-(--text-secondary) hover:bg-(--bg-hover)"
                  >
                    <ChevronRight className="size-4" strokeWidth={2} />
                  </button>
                </div>
                <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-(--text-muted)">
                  {WEEKDAY_HEADERS.map((w) => (
                    <span key={w}>{w}</span>
                  ))}
                </div>
                <div className="mt-1 grid grid-cols-7 gap-1 text-center text-xs tabular-nums">
                  {buildCalendarCells(viewYear, viewMonth).map((iso, idx) => {
                    if (!iso) return <span key={`empty-${idx}`} />;
                    const disabled = Boolean(todayKey && iso < todayKey);
                    const isSelected = iso === date;
                    return (
                      <button
                        key={iso}
                        type="button"
                        disabled={disabled}
                        onClick={() => selectDay(iso)}
                        className={`rounded-lg py-1 font-semibold transition ${
                          isSelected
                            ? "bg-(--accent) text-white"
                            : disabled
                              ? "cursor-not-allowed text-(--text-muted)/35"
                              : "text-foreground hover:bg-(--bg-hover)"
                        }`}
                      >
                        {Number(iso.slice(8, 10))}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Płynne koła przewijania Godzina : Minuta (scroll / dotyk / klik) */}
            <div className="mt-3">
              <div className="mb-1.5 flex items-center justify-between px-1 text-[10px] font-semibold uppercase tracking-wider text-(--text-muted)">
                <span>Godzina (przewiń)</span>
                <span className="font-mono text-xs font-bold text-foreground tabular-nums">
                  {formatTimeParts(selectedHour, selectedMinute)}
                </span>
                <span>Minuta (przewiń)</span>
              </div>
              <div className="flex items-center gap-2">
                <ScrollWheelColumn
                  items={HOURS}
                  selected={selectedHour}
                  isDisabled={isHourDisabledToday}
                  onSelect={handleSelectHour}
                  ariaLabel="Wybierz godzinę"
                />
                <span className="text-xl font-bold text-(--text-muted)">:</span>
                <ScrollWheelColumn
                  items={MINUTES}
                  selected={selectedMinute}
                  isDisabled={(m) => isMinuteDisabledToday(selectedHour, m)}
                  onSelect={handleSelectMinute}
                  ariaLabel="Wybierz minutę"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => setOpen(false)}
              className="mt-3 flex h-10 w-full items-center justify-center rounded-xl bg-(--accent) text-xs font-bold text-white transition hover:bg-(--accent-hover)"
            >
              Zatwierdź ({formatTimeParts(selectedHour, selectedMinute)})
            </button>
          </div>
        </>
      )}
    </div>
  );
}
