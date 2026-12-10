"use client";

import { useEffect, useRef, useState } from "react";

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

function formatShortPolishDate(dateKey: string): string {
  if (!dateKey) return "Wybierz datę";
  const parsed = new Date(`${dateKey}T12:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return dateKey;
  return new Intl.DateTimeFormat("pl-PL", {
    weekday: "short",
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

function nowWarsawClock(offsetMinutes = 0, roundUpTo5 = false): string {
  return nowWarsawDateTime(offsetMinutes, roundUpTo5).time;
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
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const [viewYear, setViewYear] = useState(2026);
  const [viewMonth, setViewMonth] = useState(0);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setCalendarOpen(false);
        setTimeOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setCalendarOpen(false);
        setTimeOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const openCalendar = () => {
    const refDate = date || todayKey;
    if (refDate && /^\d{4}-\d{2}-\d{2}$/.test(refDate)) {
      const [y, m] = refDate.split("-").map(Number);
      setViewYear(y);
      setViewMonth(m - 1);
    }
    setTimeOpen(false);
    setCalendarOpen((prev) => !prev);
  };

  const openTimePopover = () => {
    setCalendarOpen(false);
    setTimeOpen((prev) => !prev);
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(next.getUTCFullYear());
    setViewMonth(next.getUTCMonth());
  };

  const isCustomDate = Boolean(date && date !== todayKey && date !== tomorrowKey && date !== dayAfterKey);
  const { hour: selectedHour, minute: selectedMinute } = parseTimeParts(time || "08:00");
  const calendarCells = buildCalendarCells(viewYear, viewMonth);

  // Bieżący czas w Warszawie (wyliczany wyłącznie po hydracji, gdy `todayKey` jest już ustawione)
  const isSelectedToday = Boolean(todayKey && date === todayKey);
  const currentNow = todayKey ? nowWarsawDateTime(0) : null;
  const currentNowParts = currentNow ? parseTimeParts(currentNow.time) : null;
  const minTodayTotalMin =
    isSelectedToday && currentNow && currentNow.date === todayKey && currentNowParts
      ? currentNowParts.hour * 60 + currentNowParts.minute
      : null;

  const isHourDisabledToday = (h: number): boolean => {
    if (minTodayTotalMin === null) return false;
    return h * 60 + 59 < minTodayTotalMin;
  };

  const isMinuteDisabledToday = (h: number, m: number): boolean => {
    if (minTodayTotalMin === null) return false;
    return h * 60 + m < minTodayTotalMin;
  };

  const canStepBackward = (deltaMinutes: number): boolean => {
    if (minTodayTotalMin === null) return true;
    const baseTime = time || currentNow?.time || "00:00";
    const shifted = addMinutesToClock(date || todayKey, baseTime, deltaMinutes);
    if (shifted.date < todayKey) return false;
    if (shifted.date === todayKey && currentNow && shifted.time < currentNow.time) return false;
    return true;
  };

  const stepTime = (deltaMinutes: number) => {
    const baseTime = time || nowWarsawClock();
    const baseDate = date || todayKey;
    const shifted = addMinutesToClock(baseDate, baseTime, deltaMinutes);
    // Nie pozwalaj cofać zegara w przeszłość poniżej bieżącej minuty na „Dziś”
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
      // Jeśli wcześniej było „Teraz”, proponujemy przyjazd za +30 min (z poprawną zmianą daty po 23:30!).
      if (isLiveNow) {
        const next = nowWarsawDateTime(30, true);
        onChange({ date: next.date, time: next.time, timeType: "arrive", isLiveNow: false });
      } else {
        onChange({ date: date || todayKey, time: time || "11:30", timeType: "arrive", isLiveNow: false });
      }
    } else {
      const current = nowWarsawDateTime(0);
      onChange({ date: date || current.date, time: time || current.time, timeType: "depart", isLiveNow: false });
    }
  };

  // Jeśli użytkownik ma wybrane „Dziś” i klika stały skrót (np. 08:00 o 23:27),
  // a ta godzina już dziś minęła, automatycznie przełączamy na „Jutro”.
  const resolveFixedPresetDate = (presetTime: string): string => {
    const activeDate = date || todayKey;
    if (activeDate === todayKey && tomorrowKey && presetTime < nowWarsawClock(0)) {
      return tomorrowKey;
    }
    return activeDate;
  };

  const quickPresets =
    timeType === "arrive"
      ? [
          {
            label: "Za 30 min",
            action: () => {
              const next = nowWarsawDateTime(30, true);
              onChange({ date: next.date, time: next.time, timeType: "arrive", isLiveNow: false });
            },
          },
          {
            label: "Za 1 godz.",
            action: () => {
              const next = nowWarsawDateTime(60, true);
              onChange({ date: next.date, time: next.time, timeType: "arrive", isLiveNow: false });
            },
          },
          { label: "08:00", action: () => onChange({ date: resolveFixedPresetDate("08:00"), time: "08:00", timeType: "arrive", isLiveNow: false }) },
          { label: "09:00", action: () => onChange({ date: resolveFixedPresetDate("09:00"), time: "09:00", timeType: "arrive", isLiveNow: false }) },
          { label: "11:30", action: () => onChange({ date: resolveFixedPresetDate("11:30"), time: "11:30", timeType: "arrive", isLiveNow: false }) },
          { label: "16:00", action: () => onChange({ date: resolveFixedPresetDate("16:00"), time: "16:00", timeType: "arrive", isLiveNow: false }) },
        ]
      : [
          {
            label: "+15 min",
            action: () => {
              const next = nowWarsawDateTime(15);
              onChange({ date: next.date, time: next.time, timeType: "depart", isLiveNow: false });
            },
          },
          {
            label: "+30 min",
            action: () => {
              const next = nowWarsawDateTime(30);
              onChange({ date: next.date, time: next.time, timeType: "depart", isLiveNow: false });
            },
          },
          { label: "Rano 07:30", action: () => onChange({ date: resolveFixedPresetDate("07:30"), time: "07:30", timeType: "depart", isLiveNow: false }) },
          { label: "08:00", action: () => onChange({ date: resolveFixedPresetDate("08:00"), time: "08:00", timeType: "depart", isLiveNow: false }) },
          { label: "12:00", action: () => onChange({ date: resolveFixedPresetDate("12:00"), time: "12:00", timeType: "depart", isLiveNow: false }) },
          { label: "16:00", action: () => onChange({ date: resolveFixedPresetDate("16:00"), time: "16:00", timeType: "depart", isLiveNow: false }) },
        ];

  return (
    <div ref={wrapperRef} className="relative mt-4 rounded-2xl border border-[#e6ece8] bg-[#f8faf9] p-3 sm:p-3.5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Wybór dnia + własny kalendarz */}
        <div className="relative flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-xl bg-[#eaefec] p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setCalendarOpen(false);
                const now = nowWarsawDateTime(0);
                // Jeśli wcześniej wybrana godzina (np. z Jutra 08:00) już dziś minęła, nie ustawiaj przeszłości!
                const currentTimeVal = time || now.time;
                if (currentTimeVal < now.time) {
                  if (timeType === "arrive") {
                    const nextArrive = nowWarsawDateTime(30, true);
                    onChange({ date: nextArrive.date, time: nextArrive.time, timeType: "arrive", isLiveNow: false });
                  } else {
                    onChange({ date: now.date, time: now.time, timeType: "depart", isLiveNow: true });
                  }
                } else {
                  onChange({ date: todayKey, time: currentTimeVal, timeType, isLiveNow: false });
                }
              }}
              className={`rounded-lg px-3 py-1.5 transition ${
                Boolean(todayKey) && date === todayKey
                  ? "bg-white text-[#14211d] shadow-2xs"
                  : "text-[#56665f] hover:text-[#14211d]"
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
              className={`rounded-lg px-3 py-1.5 transition ${
                Boolean(tomorrowKey) && date === tomorrowKey
                  ? "bg-white text-[#14211d] shadow-2xs"
                  : "text-[#56665f] hover:text-[#14211d]"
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
              className={`rounded-lg px-3 py-1.5 transition ${
                Boolean(dayAfterKey) && date === dayAfterKey
                  ? "bg-white text-[#14211d] shadow-2xs"
                  : "text-[#56665f] hover:text-[#14211d]"
              }`}
            >
              Pojutrze
            </button>
          </div>

          <button
            type="button"
            aria-expanded={calendarOpen}
            onClick={openCalendar}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              isCustomDate || calendarOpen
                ? "border-[#29725a] bg-[#eaf5ef] text-[#1c5743]"
                : "border-[#d6e0da] bg-white text-[#34453e] hover:border-[#29725a]"
            }`}
          >
            <span aria-hidden="true">📅</span>
            <span>{isCustomDate ? formatShortPolishDate(date) : "Inny dzień"}</span>
          </button>

          {calendarOpen && (
            <div className="absolute left-0 top-full z-40 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-[#d6e0da] bg-white p-3.5 shadow-[0_20px_50px_rgba(20,33,29,0.18)]">
              <div className="mb-3 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => shiftMonth(-1)}
                  aria-label="Poprzedni miesiąc"
                  className="flex size-8 items-center justify-center rounded-xl text-sm font-bold text-[#495a53] transition hover:bg-[#edf5f0]"
                >
                  ‹
                </button>
                <span className="text-sm font-bold text-[#14211d]">{formatMonthYear(viewYear, viewMonth)}</span>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  aria-label="Następny miesiąc"
                  className="flex size-8 items-center justify-center rounded-xl text-sm font-bold text-[#495a53] transition hover:bg-[#edf5f0]"
                >
                  ›
                </button>
              </div>

              <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-semibold text-[#788780]">
                {WEEKDAY_HEADERS.map((day) => (
                  <span key={day} className="py-1">
                    {day}
                  </span>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1 text-center text-xs">
                {calendarCells.map((cellDate, idx) => {
                  if (!cellDate) return <span key={`empty-${idx}`} />;
                  const dayNum = Number(cellDate.slice(8, 10));
                  const isSelected = cellDate === date;
                  const isToday = cellDate === todayKey;
                  const isPast = Boolean(todayKey && cellDate < todayKey);

                  return (
                    <button
                      key={cellDate}
                      type="button"
                      disabled={isPast}
                      onClick={() => {
                        const now = nowWarsawDateTime(0);
                        const chosenTime = cellDate !== todayKey && isLiveNow ? "08:00" : time || "08:00";
                        if (cellDate === now.date && chosenTime < now.time) {
                          if (timeType === "arrive") {
                            const nextArrive = nowWarsawDateTime(30, true);
                            onChange({ date: nextArrive.date, time: nextArrive.time, timeType: "arrive", isLiveNow: false });
                          } else {
                            onChange({ date: now.date, time: now.time, timeType: "depart", isLiveNow: true });
                          }
                        } else {
                          onChange({
                            date: cellDate,
                            time: chosenTime,
                            timeType,
                            isLiveNow: false,
                          });
                        }
                        setCalendarOpen(false);
                      }}
                      className={`flex h-8 w-full items-center justify-center rounded-xl font-semibold transition ${
                        isSelected
                          ? "bg-[#29725a] text-white shadow-2xs"
                          : isToday
                            ? "bg-[#e7f4ed] text-[#1c5743] ring-1 ring-[#99cbb4]"
                            : isPast
                              ? "cursor-not-allowed text-[#c2ccc7]"
                              : "text-[#14211d] hover:bg-[#edf5f0]"
                      }`}
                    >
                      {dayNum}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Przełącznik Odjazd / Przyjazd na + godzina */}
        <div className="relative flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-[#eaefec] p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => switchTimeType("depart")}
              className={`rounded-lg px-2.5 py-1.5 transition ${
                timeType === "depart" ? "bg-white text-[#14211d] shadow-2xs" : "text-[#56665f] hover:text-[#14211d]"
              }`}
            >
              Odjazd
            </button>
            <button
              type="button"
              onClick={() => switchTimeType("arrive")}
              className={`rounded-lg px-2.5 py-1.5 transition ${
                timeType === "arrive" ? "bg-[#14211d] text-white shadow-2xs" : "text-[#56665f] hover:text-[#14211d]"
              }`}
            >
              Przyjazd na
            </button>
          </div>

          {timeType === "depart" && (
            <button
              type="button"
              onClick={() => {
                setTimeOpen(false);
                const now = nowWarsawDateTime(0);
                onChange({ date: now.date, time: now.time, timeType: "depart", isLiveNow: true });
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                isLiveNow
                  ? "bg-[#29725a] text-white shadow-2xs"
                  : "border border-[#d6e0da] bg-white text-[#205a47] hover:border-[#29725a] hover:bg-[#edf6f1]"
              }`}
            >
              <span className={`inline-block size-2 rounded-full ${isLiveNow ? "bg-[#9df0cb]" : "bg-[#29725a]"}`} />
              Teraz
            </button>
          )}

          <div className="inline-flex items-center overflow-hidden rounded-xl border border-[#cfd9d3] bg-white shadow-2xs">
            <button
              type="button"
              disabled={!canStepBackward(-5)}
              onClick={() => stepTime(-5)}
              title={canStepBackward(-5) ? "5 minut wcześniej" : "Nie można cofnąć w przeszłość (użyj „Pokaż wcześniejsze” nad wynikami)"}
              className="px-2.5 py-1.5 text-xs font-bold text-[#52615b] transition hover:bg-[#edf5f0] hover:text-[#14211d] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
            >
              −5m
            </button>
            <button
              type="button"
              aria-expanded={timeOpen}
              onClick={openTimePopover}
              className={`inline-flex items-center gap-1.5 border-x border-[#e5ebe7] px-3 py-1.5 text-sm font-bold tabular-nums transition ${
                timeOpen ? "bg-[#eaf5ef] text-[#1c5743]" : "text-[#14211d] hover:bg-[#f4f8f6]"
              }`}
            >
              <span>{time || "08:00"}</span>
              <span className="text-[11px] text-[#6d7d76]" aria-hidden="true">
                ▾
              </span>
            </button>
            <button
              type="button"
              onClick={() => stepTime(5)}
              title="5 minut później"
              className="px-2.5 py-1.5 text-xs font-bold text-[#52615b] transition hover:bg-[#edf5f0] hover:text-[#14211d]"
            >
              +5m
            </button>
          </div>

          {timeOpen && (
            <div className="absolute left-0 top-full z-40 mt-2 w-[296px] max-w-[calc(100vw-2rem)] rounded-2xl border border-[#d6e0da] bg-white p-3.5 shadow-[0_20px_50px_rgba(20,33,29,0.18)] sm:left-auto sm:right-0">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#5b6b64]">
                  {timeType === "arrive" ? "Na którą być?" : "Godzina odjazdu"}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={!canStepBackward(-1)}
                    onClick={() => stepTime(-1)}
                    className="rounded-lg bg-[#f1f5f3] px-2 py-0.5 text-[11px] font-bold text-[#3f5049] hover:bg-[#e1ede7] disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    −1m
                  </button>
                  <span className="min-w-[46px] text-center text-sm font-bold text-[#14211d] tabular-nums">
                    {formatTimeParts(selectedHour, selectedMinute)}
                  </span>
                  <button
                    type="button"
                    onClick={() => stepTime(1)}
                    className="rounded-lg bg-[#f1f5f3] px-2 py-0.5 text-[11px] font-bold text-[#3f5049] hover:bg-[#e1ede7]"
                  >
                    +1m
                  </button>
                </div>
              </div>

              {isSelectedToday && tomorrowKey && minTodayTotalMin !== null && minTodayTotalMin >= 60 && (
                <div className="mb-2.5 flex items-center justify-between gap-2 rounded-xl bg-[#f3f7f5] px-2.5 py-1.5 text-[11px] text-[#4c5e56]">
                  <span>Minione godziny na dziś są zablokowane.</span>
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        date: tomorrowKey,
                        time: "08:00",
                        timeType,
                        isLiveNow: false,
                      })
                    }
                    className="shrink-0 font-bold text-[#1f604a] hover:underline"
                  >
                    Jutro →
                  </button>
                </div>
              )}

              <p className="mb-1.5 text-[11px] font-semibold text-[#6e7d76]">Godzina</p>
              <div className="grid grid-cols-6 gap-1">
                {HOURS.map((h) => {
                  const disabledHour = isHourDisabledToday(h);
                  return (
                    <button
                      key={h}
                      type="button"
                      disabled={disabledHour}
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
                      className={`rounded-lg py-1.5 text-xs font-bold tabular-nums transition ${
                        h === selectedHour && !disabledHour
                          ? "bg-[#29725a] text-white shadow-2xs"
                          : disabledHour
                            ? "cursor-not-allowed bg-[#f5f7f6] text-[#c3ccc7]"
                            : "bg-[#f5f8f6] text-[#14211d] hover:bg-[#e4f2eb]"
                      }`}
                    >
                      {String(h).padStart(2, "0")}
                    </button>
                  );
                })}
              </div>

              <p className="mb-1.5 mt-3 text-[11px] font-semibold text-[#6e7d76]">Minuty</p>
              <div className="grid grid-cols-6 gap-1">
                {MINUTE_STEPS.map((m) => {
                  const disabledMin = isMinuteDisabledToday(selectedHour, m);
                  return (
                    <button
                      key={m}
                      type="button"
                      disabled={disabledMin}
                      onClick={() => {
                        onChange({
                          date: date || todayKey,
                          time: formatTimeParts(selectedHour, m),
                          timeType,
                          isLiveNow: false,
                        });
                        setTimeOpen(false);
                      }}
                      className={`rounded-lg py-1.5 text-xs font-bold tabular-nums transition ${
                        m === selectedMinute && !disabledMin
                          ? "bg-[#14211d] text-white shadow-2xs"
                          : disabledMin
                            ? "cursor-not-allowed bg-[#f5f7f6] text-[#c3ccc7]"
                            : "bg-[#f5f8f6] text-[#14211d] hover:bg-[#e4f2eb]"
                      }`}
                    >
                      :{String(m).padStart(2, "0")}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Szybkie skróty godzinowe — na telefonach ukryte, aby cały formularz + „Szukaj trasy” mieściły się na 1 ekranie */}
      <div className="mt-2.5 hidden flex-wrap items-center gap-1.5 border-t border-[#e8eeea] pt-2.5 text-[11px] font-semibold md:flex">
        <span className="mr-1 text-[#718079]">{timeType === "arrive" ? "Dotrzeć na:" : "Szybko:"}</span>
        {quickPresets.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => {
              setCalendarOpen(false);
              setTimeOpen(false);
              preset.action();
            }}
            className="rounded-lg bg-white px-2.5 py-1 text-[#485952] ring-1 ring-[#dde5e0] transition hover:bg-[#edf6f1] hover:text-[#1f5c48] hover:ring-[#b7d6c6]"
          >
            {preset.label}
          </button>
        ))}
      </div>
    </div>
  );
}
