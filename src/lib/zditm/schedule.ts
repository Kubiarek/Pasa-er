import { db } from "@/lib/db";
import {
  formatOperatingDayLabels,
  resolveActiveServiceIdsForDay,
  type ServiceCalendarRecord,
  type ServiceExceptionRecord,
} from "./schedule-core";
import { shiftDateKey, type Weekday } from "./service-date";

export { formatOperatingDayLabels, resolveActiveServiceIdsForDay, type ServiceCalendarRecord, type ServiceExceptionRecord };

/**
 * Zwraca zbiór aktywnych `service_id` w danym dniu rozkładowym, łącząc
 * bazowy kalendarz (`calendar.txt`) z wyjątkami (`calendar_dates.txt`).
 */
export async function getActiveServiceIds(feedId: string, date: Date, weekday: Weekday): Promise<Set<string>> {
  const [calendars, exceptions] = await Promise.all([
    db.serviceCalendar.findMany({
      where: { feedId, startDate: { lte: date }, endDate: { gte: date } },
      select: {
        serviceId: true,
        startDate: true,
        endDate: true,
        monday: true,
        tuesday: true,
        wednesday: true,
        thursday: true,
        friday: true,
        saturday: true,
        sunday: true,
      },
    }),
    db.serviceException.findMany({
      where: { feedId, date },
      select: { serviceId: true, date: true, exceptionType: true },
    }),
  ]);

  return resolveActiveServiceIdsForDay(calendars, exceptions, date, weekday);
}

export type NextOperatingDay = {
  dateKey: string;
  date: Date;
  weekday: Weekday;
  activeServiceIds: Set<string>;
  label: string;
  shortLabel: string;
};

/**
 * Szuka najbliższego przyszłego dnia (do `maxDaysAhead` dni w przód), w którym
 * dana lista `serviceId` (np. wszystkie warianty kursowania linii) ma aktywne kursy.
 * Wykonuje wyłącznie 2 zbiorcze zapytania do bazy (bez N+1).
 */
export async function findNextOperatingDayForServices(
  feedId: string,
  routeServiceIds: Set<string>,
  fromDateKey: string,
  startOffsetDays = 1,
  maxDaysAhead = 14,
): Promise<NextOperatingDay | null> {
  if (routeServiceIds.size === 0 || maxDaysAhead < startOffsetDays) return null;

  const firstDay = shiftDateKey(fromDateKey, startOffsetDays);
  const lastDay = shiftDateKey(fromDateKey, maxDaysAhead);
  const serviceList = [...routeServiceIds];

  const [calendars, exceptions] = await Promise.all([
    db.serviceCalendar.findMany({
      where: {
        feedId,
        serviceId: { in: serviceList },
        startDate: { lte: lastDay.date },
        endDate: { gte: firstDay.date },
      },
      select: {
        serviceId: true,
        startDate: true,
        endDate: true,
        monday: true,
        tuesday: true,
        wednesday: true,
        thursday: true,
        friday: true,
        saturday: true,
        sunday: true,
      },
    }),
    db.serviceException.findMany({
      where: {
        feedId,
        serviceId: { in: serviceList },
        date: { gte: firstDay.date, lte: lastDay.date },
      },
      select: { serviceId: true, date: true, exceptionType: true },
    }),
  ]);

  for (let offset = startOffsetDays; offset <= maxDaysAhead; offset += 1) {
    const candidate = shiftDateKey(fromDateKey, offset);
    const active = resolveActiveServiceIdsForDay(calendars, exceptions, candidate.date, candidate.weekday);
    if (active.size > 0) {
      const { label, shortLabel } = formatOperatingDayLabels(candidate.date);
      return {
        dateKey: candidate.dateKey,
        date: candidate.date,
        weekday: candidate.weekday,
        activeServiceIds: active,
        label,
        shortLabel,
      };
    }
  }

  return null;
}
