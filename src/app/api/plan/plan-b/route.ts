import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { isRailStopId } from "@/lib/rail/config";
import { getRailRealtimeTripUpdates } from "@/lib/rail/realtime";
import { getRailFeedIdCached } from "@/lib/rail/shapes";
import { checkRateLimit } from "@/lib/rate-limit";
import { getServiceAlerts } from "@/lib/zditm/alerts";
import { zditm } from "@/lib/zditm/config";
import { getLinesMeta } from "@/lib/zditm/lines-meta";
import { planRaptorJourneys, type PlannerPoint, type RouteFilters, type TravelStyle } from "@/lib/zditm/raptor";
import { getRealtimeTripUpdates } from "@/lib/zditm/realtime";
import { formatGtfsTime, parseDateKey, warsawClock } from "@/lib/zditm/service-date";
import { getLiveVehicles, indexVehiclesByTripId } from "@/lib/zditm/vehicles";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

type PlanBBody = {
  transferStopName: string;
  transferStopId?: string;
  destination: PlannerPoint;
  date?: string;
  earliestDepartureSeconds: number;
  excludeTripId?: string;
  mode?: TravelStyle;
  filters?: RouteFilters;
};

/**
 * „Plan B” dla Radaru Przesiadek:
 * gdy pierwszy pojazd ma opóźnienie i zagrożona jest przesiadka, zwraca do 3 najbliższych
 * zapasowych odjazdów / alternatywnych linii z tego samego węzła przesiadkowego do celu!
 */
export async function POST(request: NextRequest) {
  const rl = checkRateLimit(request, "plan-b", 45, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { alternatives: [], error: "Zbyt wiele zapytań o Plan B. Spróbuj za chwilę." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  let body: PlanBBody;
  try {
    body = (await request.json()) as PlanBBody;
  } catch {
    return NextResponse.json({ error: "Nieprawidłowy JSON." }, { status: 400 });
  }

  if (
    !body.transferStopName ||
    typeof body.transferStopName !== "string" ||
    body.transferStopName.length > 160 ||
    !body.destination?.label ||
    typeof body.destination.label !== "string" ||
    body.destination.label.length > 160 ||
    !Number.isFinite(body.earliestDepartureSeconds)
  ) {
    return NextResponse.json({ error: "Brak wymaganych parametrów dla Planu B." }, { status: 400 });
  }

  try {
    const clock = warsawClock();
    const parsedDate = body.date ? parseDateKey(body.date) : null;
    const serviceDate = parsedDate?.date ?? clock.date;
    const dateKey = parsedDate?.dateKey ?? clock.dateKey;
    const weekday = parsedDate?.weekday ?? clock.weekday;
    const isToday = dateKey === clock.dateKey;

    const includeTrains = Boolean(
      body.filters?.includeTrains ||
        isRailStopId(body.transferStopId) ||
        body.destination?.isRail ||
        isRailStopId(body.destination?.stopId),
    );
    const [feed, railFeedId] = await Promise.all([
      db.transitFeed.findUnique({
        where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
        select: { id: true },
      }),
      includeTrains ? getRailFeedIdCached() : Promise.resolve(null),
    ]);
    if (!feed) {
      return NextResponse.json({ alternatives: [] });
    }

    const [realtimeSnapshot, railRealtimeSnapshot, vehiclesSnapshot, alertsSnapshot, linesMeta] = await Promise.all([
      isToday ? getRealtimeTripUpdates().catch(() => null) : Promise.resolve(null),
      isToday && railFeedId ? getRailRealtimeTripUpdates().catch(() => null) : Promise.resolve(null),
      isToday ? getLiveVehicles().catch(() => null) : Promise.resolve(null),
      getServiceAlerts().catch(() => null),
      getLinesMeta(),
    ]);

    const result = await planRaptorJourneys({
      feedId: feed.id,
      extraFeedIds: railFeedId ? [railFeedId] : undefined,
      serviceDate,
      dateKey,
      weekday,
      afterSeconds: Math.round(body.earliestDepartureSeconds),
      nowSeconds: clock.secondsSinceMidnight,
      nowRelativeToServiceDate: isToday ? clock.secondsSinceMidnight : null,
      isToday,
      timeType: "depart",
      direction: "later",
      mode: body.mode === "rush" || body.mode === "relaxed" ? body.mode : "optimal",
      showMore: true,
      filters: { ...body.filters, includeTrains },
      windowMinutes: includeTrains ? 180 : 90,
      origin: {
        label: body.transferStopName,
        stopName: body.transferStopName,
        stopId: body.transferStopId,
        isRail: isRailStopId(body.transferStopId),
      },
      destination: body.destination,
      realtimeMap: realtimeSnapshot?.updates ?? null,
      railRealtimeMap: railRealtimeSnapshot?.updates ?? null,
      vehiclesByTripId: vehiclesSnapshot ? indexVehiclesByTripId(vehiclesSnapshot) : undefined,
      allAlerts: alertsSnapshot?.alerts ?? [],
      linesMeta,
    });

    const alternatives = result.journeys
      .filter((j) => j.earlierByMinutes === undefined && j.legs[0]?.tripExternalId !== body.excludeTripId)
      .slice(0, 3)
      .map((j) => {
        const first = j.legs[0];
        return {
          journeyKey: j.journeyKey,
          departureTime: formatGtfsTime(j.totalDepartureSeconds),
          arrivalTime: formatGtfsTime(j.totalArrivalSeconds),
          durationMinutes: j.totalDurationMinutes,
          lines: j.legs.map((l) => ({ line: l.line, mode: l.mode, onDemand: Boolean(l.onDemand) })),
          boardStopName: first.board.name,
          boardStopId: first.board.externalId,
          direction: first.direction,
          delayMinutes: first.delayMinutes,
          transfers: j.legs.length - 1,
        };
      });

    return NextResponse.json(
      { alternatives },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch {
    return NextResponse.json({ alternatives: [], error: "Nie udało się obliczyć Planu B." }, { status: 502 });
  }
}
