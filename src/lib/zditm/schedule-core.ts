import type { Weekday } from "./service-date";

export type ServiceCalendarRecord = {
  serviceId: string;
  startDate: Date;
  endDate: Date;
  monday: boolean;
  tuesday: boolean;
  wednesday: boolean;
  thursday: boolean;
  friday: boolean;
  saturday: boolean;
  sunday: boolean;
};

export type ServiceExceptionRecord = {
  serviceId: string;
  date: Date;
  exceptionType: number;
};

export function resolveActiveServiceIdsForDay(
  calendars: ServiceCalendarRecord[],
  exceptions: ServiceExceptionRecord[],
  date: Date,
  weekday: Weekday,
): Set<string> {
  const dateMs = date.getTime();
  const active = new Set<string>();
  for (const cal of calendars) {
    if (cal.startDate.getTime() <= dateMs && cal.endDate.getTime() >= dateMs && cal[weekday]) {
      active.add(cal.serviceId);
    }
  }
  for (const ex of exceptions) {
    if (ex.date.getTime() !== dateMs) continue;
    if (ex.exceptionType === 1) active.add(ex.serviceId);
    else if (ex.exceptionType === 2) active.delete(ex.serviceId);
  }
  return active;
}

export function formatOperatingDayLabels(date: Date): { label: string; shortLabel: string } {
  const label = new Intl.DateTimeFormat("pl-PL", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "short",
  }).format(date);
  const shortLabel = new Intl.DateTimeFormat("pl-PL", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(date);
  return { label, shortLabel };
}
