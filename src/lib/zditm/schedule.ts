import { db } from "@/lib/db";
import type { Weekday } from "./service-date";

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
      select: { serviceId: true, exceptionType: true },
    }),
  ]);

  const active = new Set(calendars.filter((calendar) => calendar[weekday]).map((calendar) => calendar.serviceId));
  for (const exception of exceptions) {
    if (exception.exceptionType === 1) active.add(exception.serviceId);
    else if (exception.exceptionType === 2) active.delete(exception.serviceId);
  }
  return active;
}
