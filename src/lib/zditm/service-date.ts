export type Weekday = "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday" | "sunday";

export type WarsawClock = {
  date: Date;
  dateKey: string;
  secondsSinceMidnight: number;
  weekday: Weekday;
};

export type ParsedServiceDate = {
  date: Date;
  dateKey: string;
  weekday: Weekday;
};

const WEEKDAYS: readonly Weekday[] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export function warsawClock(now = new Date()): WarsawClock {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  const year = value("year");
  const month = value("month");
  const day = value("day");
  const hours = value("hour") % 24;
  const minutes = value("minute");
  const seconds = value("second");
  const date = new Date(Date.UTC(year, month - 1, day));

  return {
    date,
    dateKey: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    secondsSinceMidnight: hours * 3600 + minutes * 60 + seconds,
    weekday: WEEKDAYS[date.getUTCDay()],
  };
}

export function parseDateKey(value: string | null | undefined): ParsedServiceDate | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return {
    date,
    dateKey: value,
    weekday: WEEKDAYS[date.getUTCDay()],
  };
}

export function shiftDateKey(dateKey: string, deltaDays: number): ParsedServiceDate {
  const parsed = parseDateKey(dateKey);
  const base = parsed ? parsed.date : warsawClock().date;
  const shifted = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + deltaDays));
  return {
    date: shifted,
    dateKey: shifted.toISOString().slice(0, 10),
    weekday: WEEKDAYS[shifted.getUTCDay()],
  };
}

export function parseClockTime(value: string | null | undefined): number | null {
  if (!value || !/^\d{1,2}:\d{2}$/.test(value)) return null;
  const [hours, minutes] = value.split(":").map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null;
  }
  return hours * 3600 + minutes * 60;
}

/**
 * Formatuje sekundy GTFS (w tym wartości >= 86400 po północy oraz ujemne przy
 * przyspieszeniu tuż po północy) jako HH:MM.
 */
export function formatGtfsTime(seconds: number): string {
  const normalized = ((Math.round(seconds) % 86_400) + 86_400) % 86_400;
  const hours = Math.floor(normalized / 3600);
  const minutes = Math.floor((normalized % 3600) / 60);
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * Zwraca dokładny znacznik Unix (w sekundach) dla północy `00:00:00` w strefie Europe/Warsaw
 * w dniu `dateKey` (YYYY-MM-DD), z pełnym poszanowaniem czasu letniego/zimowego (CET/CEST).
 */
export function warsawMidnightUnix(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  // Startujemy od południa UTC tego dnia, sprawdzamy offset Warszawy w tym dniu
  // i obliczamy północ (00:00:00 czasu lokalnego Warszawy).
  const utcMidnightMs = Date.UTC(y, m - 1, d, 0, 0, 0);
  // Sprawdź godzinę w Warszawie dla 00:00 UTC (będzie 01:00 w CET albo 02:00 w CEST)
  const probe = new Date(utcMidnightMs);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(probe);
  const val = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const warsawHourAtUtcMidnight = val("hour") % 24;
  const warsawMinAtUtcMidnight = val("minute");
  const offsetSeconds = warsawHourAtUtcMidnight * 3600 + warsawMinAtUtcMidnight * 60;
  return Math.floor(utcMidnightMs / 1000) - offsetSeconds;
}
