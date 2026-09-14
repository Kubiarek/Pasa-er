type WarsawClock = {
  date: Date;
  dateKey: string;
  secondsSinceMidnight: number;
  weekday: "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday" | "sunday";
};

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
  const hours = value("hour");
  const minutes = value("minute");
  const seconds = value("second");
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekdays: WarsawClock["weekday"][] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

  return {
    date,
    dateKey: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    secondsSinceMidnight: hours * 3600 + minutes * 60 + seconds,
    weekday: weekdays[date.getUTCDay()],
  };
}

export function formatGtfsTime(seconds: number) {
  const normalized = seconds % 86_400;
  return `${String(Math.floor(normalized / 3600)).padStart(2, "0")}:${String(Math.floor((normalized % 3600) / 60)).padStart(2, "0")}`;
}
