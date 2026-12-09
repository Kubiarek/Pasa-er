import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { getServiceAlerts } from "@/lib/zditm/alerts";
import { triggerZditmAutoSyncIfStale } from "@/lib/zditm/auto-sync";
import { zditm } from "@/lib/zditm/config";
import { getLinesMeta } from "@/lib/zditm/lines-meta";
import { planRaptorJourneys, type PlannerPoint, type TimeType, type TravelStyle } from "@/lib/zditm/raptor";
import { getRealtimeTripUpdates } from "@/lib/zditm/realtime";
import { formatGtfsTime, parseClockTime, parseDateKey, warsawClock } from "@/lib/zditm/service-date";
import { getLiveVehicles, indexVehiclesByTripId } from "@/lib/zditm/vehicles";

type Body = {
  origin: PointAlias;
  destination: PointAlias;
  date?: string;
  time?: string;
  timeType?: TimeType;
  direction?: "earlier" | "later";
  mode?: TravelStyle;
  showMore?: boolean;
};

type PointAlias = PlannerPoint;

export async function POST(request: NextRequest) {
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Nieprawidłowe żądanie JSON." }, { status: 400 });
  }

  try {
    if (!body || !body.origin || !body.destination || !body.origin.label || !body.destination.label) {
      return NextResponse.json({ error: "Wybierz początek i cel podróży." }, { status: 400 });
    }

    const travelStyle: TravelStyle =
      body.mode === "rush" || body.mode === "relaxed" ? body.mode : "optimal";
    const showMore = body.showMore === true;

    const clock = warsawClock();
    const parsedDate = body.date ? parseDateKey(body.date) : null;
    if (body.date && !parsedDate) {
      return NextResponse.json({ error: "Nieprawidłowa data podróży." }, { status: 400 });
    }
    const serviceDate = parsedDate?.date ?? clock.date;
    const dateKey = parsedDate?.dateKey ?? clock.dateKey;
    const weekday = parsedDate?.weekday ?? clock.weekday;

    const parsedTime = body.time ? parseClockTime(body.time) : null;
    if (body.time && parsedTime === null) {
      return NextResponse.json({ error: "Nieprawidłowa godzina podróży." }, { status: 400 });
    }
    const afterSeconds = parsedTime ?? clock.secondsSinceMidnight;
    const timeType: TimeType = body.timeType === "arrive" ? "arrive" : "depart";
    const direction = body.direction === "earlier" ? "earlier" : "later";
    const isToday = dateKey === clock.dateKey;

    const feed = await db.transitFeed.findUnique({
      where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
      select: { id: true, validUntil: true },
    });
    if (!feed) {
      triggerZditmAutoSyncIfStale();
      return NextResponse.json(
        { error: "Brak zaimportowanych danych ZDiTM. Trwa synchronizacja rozkładu…" },
        { status: 503 },
      );
    }
    if (feed.validUntil && feed.validUntil < clock.date) {
      triggerZditmAutoSyncIfStale();
    }

    const [realtimeSnapshot, vehiclesSnapshot, alertsSnapshot, linesMeta] = await Promise.all([
      isToday ? getRealtimeTripUpdates().catch(() => null) : Promise.resolve(null),
      isToday ? getLiveVehicles().catch(() => null) : Promise.resolve(null),
      getServiceAlerts().catch(() => null),
      getLinesMeta(),
    ]);

    let result = await planRaptorJourneys({
      feedId: feed.id,
      serviceDate,
      dateKey,
      weekday,
      afterSeconds,
      nowSeconds: clock.secondsSinceMidnight,
      isToday,
      timeType,
      direction,
      mode: travelStyle,
      showMore,
      origin: body.origin,
      destination: body.destination,
      realtimeMap: realtimeSnapshot?.updates ?? null,
      vehiclesByTripId: indexVehiclesByTripId(vehiclesSnapshot),
      allAlerts: alertsSnapshot?.alerts ?? [],
      linesMeta,
    });

    // Inteligentny fallback: jeśli z głównego przystanku nic sensownego nie jedzie (brak tras albo czekanie > 25 min),
    // automatycznie rozszerzamy szukanie na sąsiednie przystanki (do 650 m — np. podejście na tramwaj 2 gdy B nie kursuje!).
    const earliestMainDep = result.journeys
      .filter((j) => j.earlierByMinutes === undefined)
      .reduce((min, j) => Math.min(min, j.totalDepartureSeconds), Number.MAX_SAFE_INTEGER);
    const primaryWaitTooLong =
      result.journeys.length === 0 ||
      (timeType === "depart" && direction === "later" && Number.isFinite(earliestMainDep) && earliestMainDep - afterSeconds > 25 * 60);

    if (!showMore && travelStyle !== "relaxed" && primaryWaitTooLong && result.originStopsCount > 0 && result.destinationStopsCount > 0) {
      const expanded = await planRaptorJourneys({
        feedId: feed.id,
        serviceDate,
        dateKey,
        weekday,
        afterSeconds,
        nowSeconds: clock.secondsSinceMidnight,
        isToday,
        timeType,
        direction,
        mode: travelStyle,
        showMore: false,
        forceNearbyRadiusMeters: 650,
        origin: body.origin,
        destination: body.destination,
        realtimeMap: realtimeSnapshot?.updates ?? null,
        vehiclesByTripId: indexVehiclesByTripId(vehiclesSnapshot),
        allAlerts: alertsSnapshot?.alerts ?? [],
        linesMeta,
      });
      if (expanded.journeys.length > 0) {
        result = expanded;
      }
    }

    if (result.originStopsCount === 0 || result.destinationStopsCount === 0) {
      return NextResponse.json(
        { error: "Nie znaleźliśmy przystanku w pobliżu wybranego miejsca. Wybierz przystanek z listy albo inny adres." },
        { status: 422 },
      );
    }

    const isSamePlace = result.journeys.length === 0 && result.walkingOption !== null && result.walkingOption.meters < 120;

    return NextResponse.json({
      source: zditm.agency,
      date: dateKey,
      time: formatGtfsTime(afterSeconds),
      timeType,
      direction,
      mode: travelStyle,
      showMore,
      isToday,
      realtimeAvailable: realtimeSnapshot !== null,
      realtimeFetchedAt: realtimeSnapshot?.fetchedAt ?? null,
      skippedCancelledCount: result.skippedCancelledCount,
      walkingOption: result.walkingOption,
      origin: body.origin,
      destination: body.destination,
      journeys: result.journeys,
      message: result.journeys.length
        ? null
        : isSamePlace
          ? "Punkt początkowy i docelowy znajdują się w tym samym miejscu — nie potrzebujesz komunikacji miejskiej."
          : timeType === "arrive"
            ? `Nie znaleźliśmy połączenia z dotarciem do ${formatGtfsTime(afterSeconds)}. Ustaw późniejszą godzinę przyjazdu albo włącz „Więcej opcji”.`
            : travelStyle === "relaxed"
              ? "Brak spokojnego połączenia z dużym zapasem w tym oknie. Przełącz na tryb optymalny albo zmień godzinę."
              : "Nie znaleźliśmy połączenia w tym czasie. Spróbuj zmienić godzinę albo włącz „Więcej opcji i dojść”.",
    });
  } catch {
    return NextResponse.json({ error: "Nie udało się zaplanować podróży." }, { status: 502 });
  }
}
