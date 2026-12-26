import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  formatOperatingDayLabels,
  resolveActiveServiceIdsForDay,
  type ServiceCalendarRecord,
  type ServiceExceptionRecord,
} from "../src/lib/zditm/schedule-core";

describe("schedule service calendar resolution", () => {
  const weekdayCalendar: ServiceCalendarRecord = {
    serviceId: "POW",
    startDate: new Date("2026-09-01T00:00:00.000Z"),
    endDate: new Date("2027-03-31T00:00:00.000Z"),
    monday: true,
    tuesday: true,
    wednesday: true,
    thursday: true,
    friday: true,
    saturday: false,
    sunday: false,
  };

  const holidayCalendar: ServiceCalendarRecord = {
    serviceId: "SW",
    startDate: new Date("2026-09-01T00:00:00.000Z"),
    endDate: new Date("2027-03-31T00:00:00.000Z"),
    monday: false,
    tuesday: false,
    wednesday: false,
    thursday: false,
    friday: false,
    saturday: false,
    sunday: true,
  };

  it("excludes weekday-only line services on a holiday Saturday and activates them on Monday", () => {
    const satHoliday = new Date("2026-12-26T00:00:00.000Z");
    const monday = new Date("2026-12-28T00:00:00.000Z");
    const exceptions: ServiceExceptionRecord[] = [
      { serviceId: "SW", date: satHoliday, exceptionType: 1 },
    ];

    const activeSat = resolveActiveServiceIdsForDay([weekdayCalendar, holidayCalendar], exceptions, satHoliday, "saturday");
    assert.equal(activeSat.has("POW"), false);
    assert.equal(activeSat.has("SW"), true);

    const activeMon = resolveActiveServiceIdsForDay([weekdayCalendar, holidayCalendar], exceptions, monday, "monday");
    assert.equal(activeMon.has("POW"), true);
    assert.equal(activeMon.has("SW"), false);
  });

  it("removes a service when exceptionType === 2 cancels it on a regular weekday", () => {
    const christmasFri = new Date("2026-12-25T00:00:00.000Z");
    const exceptions: ServiceExceptionRecord[] = [
      { serviceId: "POW", date: christmasFri, exceptionType: 2 },
      { serviceId: "SW", date: christmasFri, exceptionType: 1 },
    ];

    const active = resolveActiveServiceIdsForDay([weekdayCalendar, holidayCalendar], exceptions, christmasFri, "friday");
    assert.equal(active.has("POW"), false);
    assert.equal(active.has("SW"), true);
  });

  it("formats Polish operating day labels deterministically in UTC", () => {
    const monday = new Date("2026-12-28T00:00:00.000Z");
    const { label, shortLabel } = formatOperatingDayLabels(monday);
    assert.match(label, /poniedziałek/i);
    assert.match(label, /28/);
    assert.match(shortLabel, /28/);
  });
});
