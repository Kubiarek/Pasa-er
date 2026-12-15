import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { isRailStopId } from "@/lib/rail/config";
import { getRailRealtimeTripUpdates } from "@/lib/rail/realtime";
import { getRailFeedIdCached } from "@/lib/rail/shapes";
import { checkRateLimit } from "@/lib/rate-limit";
import { getServiceAlerts } from "@/lib/zditm/alerts";
import { triggerZditmAutoSyncIfStale } from "@/lib/zditm/auto-sync";
import { zditm } from "@/lib/zditm/config";
import { prewarmGtfsShapes } from "@/lib/zditm/gtfs";
import { getLinesMeta } from "@/lib/zditm/lines-meta";
import {
  planRaptorJourneys,
  type PlanCursor,
  type PlannedJourney,
  type PlannerPoint,
  type RouteFilters,
  type TimeType,
  type TravelStyle,
} from "@/lib/zditm/raptor";
import { getRealtimeTripUpdates } from "@/lib/zditm/realtime";
import { formatGtfsTime, parseClockTime, parseDateKey, shiftDateKey, warsawClock, type WarsawClock } from "@/lib/zditm/service-date";
import { getLiveVehicles, indexVehiclesByTripId } from "@/lib/zditm/vehicles";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

type CursorBody = {
  kind: PlanCursor["kind"];
  date: string;
  seconds: number;
  anchorOtherSeconds?: number;
  excludeKeys?: string[];
};

type Body = {
  origin: PlannerPoint;
  destination: PlannerPoint;
  date?: string;
  time?: string;
  timeType?: TimeType;
  direction?: "earlier" | "later";
  mode?: TravelStyle;
  showMore?: boolean;
  filters?: RouteFilters;
  cursor?: CursorBody | null;
};

/**
 * Zwraca bieżący czas Warszawy w sekundach względem danej daty rozkładu:
 * - dla „dziś”: `clock.secondsSinceMidnight` (0..86399)
 * - dla „jutro” późnym wieczorem (>= 18:00): ujemny offset (np. o 23:27 to -1980 s),
 *   dzięki czemu kursy o 23:45 -> 00:30 dostają dane na żywo ZDiTM i poprawny filtr „nie uciekło”.
 * - dla pozostałych przyszłych/przeszłych dni: `null`.
 */
function computeNowRelative(targetDate: Date, clock: WarsawClock): number | null {
  const diffDays = Math.round((targetDate.getTime() - clock.date.getTime()) / 86_400_000);
  if (diffDays === 0) return clock.secondsSinceMidnight;
  if (diffDays === 1 && clock.secondsSinceMidnight >= 18 * 3600) {
    return clock.secondsSinceMidnight - 86_400;
  }
  if (diffDays === -1 && clock.secondsSinceMidnight < 3 * 3600) {
    return clock.secondsSinceMidnight + 86_400;
  }
  return null;
}

export async function POST(request: NextRequest) {
  const rl = checkRateLimit(request, "plan-route", 60, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Zbyt wiele zapytań planowania. Odczekaj chwilę i spróbuj ponownie." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Nieprawidłowe żądanie JSON." }, { status: 400 });
  }

  try {
    if (
      !body ||
      !body.origin ||
      !body.destination ||
      typeof body.origin.label !== "string" ||
      typeof body.destination.label !== "string" ||
      !body.origin.label.trim() ||
      !body.destination.label.trim() ||
      body.origin.label.length > 160 ||
      body.destination.label.length > 160
    ) {
      return NextResponse.json({ error: "Wybierz początek i cel podróży." }, { status: 400 });
    }
    for (const pt of [body.origin, body.destination]) {
      if (pt.latitude !== undefined && (!Number.isFinite(pt.latitude) || Math.abs(pt.latitude) > 90)) {
        return NextResponse.json({ error: "Nieprawidłowa szerokość geograficzna." }, { status: 400 });
      }
      if (pt.longitude !== undefined && (!Number.isFinite(pt.longitude) || Math.abs(pt.longitude) > 180)) {
        return NextResponse.json({ error: "Nieprawidłowa długość geograficzna." }, { status: 400 });
      }
    }

    const travelStyle: TravelStyle =
      body.mode === "rush" || body.mode === "relaxed" ? body.mode : "optimal";
    const showMore = body.showMore === true;
    // Automatycznie włącz pociągi, jeśli użytkownik wybrał stację kolejową jako start lub cel!
    const endpointIsRail = Boolean(
      body.origin.isRail ||
        body.destination.isRail ||
        isRailStopId(body.origin.stopId) ||
        isRailStopId(body.destination.stopId),
    );
    const trainsOnly = body.filters?.trainsOnly === true;
    const effectiveIncludeTrains = trainsOnly || body.filters?.includeTrains === true || endpointIsRail;
    const filters: RouteFilters = {
      directOnly: body.filters?.directOnly === true,
      tramsOnly: trainsOnly ? false : body.filters?.tramsOnly === true,
      excludeFast: body.filters?.excludeFast === true,
      includeTrains: effectiveIncludeTrains,
      trainsOnly,
    };

    const clock = warsawClock();
    const parsedDate = body.date ? parseDateKey(body.date) : null;
    if (body.date && !parsedDate) {
      return NextResponse.json({ error: "Nieprawidłowa data podróży." }, { status: 400 });
    }
    let serviceDate = parsedDate?.date ?? clock.date;
    let dateKey = parsedDate?.dateKey ?? clock.dateKey;
    let weekday = parsedDate?.weekday ?? clock.weekday;

    const parsedTime = body.time ? parseClockTime(body.time) : null;
    if (body.time && parsedTime === null) {
      return NextResponse.json({ error: "Nieprawidłowa godzina podróży." }, { status: 400 });
    }
    const afterSeconds = parsedTime ?? clock.secondsSinceMidnight;
    const timeType: TimeType = body.timeType === "arrive" ? "arrive" : "depart";
    const direction = body.direction === "earlier" ? "earlier" : "later";

    // 1. Późnym wieczorem (>= 20:00) godzina nocna (00:00–05:59) na „Dziś” oznacza nadchodzącą noc (jutrzejszą dobę).
    // 2. W trybie „Przyjazd na” na „Dziś” każda godzina, która już minęła ponad 30 min temu (np. 13:20 o 23:39),
    //    również oznacza „Jutro”, żeby nie pokazywać absurdalnych „+683 min po czasie”!
    let autoRolledToNextDay = false;
    const isEveningNightHour = clock.secondsSinceMidnight >= 20 * 3600 && afterSeconds < 6 * 3600;
    const isPastArriveToday = timeType === "arrive" && afterSeconds < clock.secondsSinceMidnight - 30 * 60;
    if (!body.cursor && dateKey === clock.dateKey && (isEveningNightHour || isPastArriveToday)) {
      const nextDay = shiftDateKey(dateKey, 1);
      serviceDate = nextDay.date;
      dateKey = nextDay.dateKey;
      weekday = nextDay.weekday;
      autoRolledToNextDay = true;
    }

    // Rozgrzej w tle polilinie GTFS (bez blokowania odpowiedzi), żeby mapa trasy otwierała się natychmiast!
    prewarmGtfsShapes();

    const [feed, railFeedId] = await Promise.all([
      db.transitFeed.findUnique({
        where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
        select: { id: true, validUntil: true },
      }),
      effectiveIncludeTrains ? getRailFeedIdCached() : Promise.resolve(null),
    ]);
    const extraFeedIds = railFeedId ? [railFeedId] : undefined;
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

    const nowRelative = computeNowRelative(serviceDate, clock);
    const isToday = dateKey === clock.dateKey;

    // --- TRYB ROZRASTAJĄCEJ SIĘ LISTY (KURSOR: ↑ WCZEŚNIEJSZE / ↓ PÓŹNIEJSZE) ---
    if (body.cursor && typeof body.cursor.seconds === "number" && Number.isFinite(body.cursor.seconds)) {
      const cursor = body.cursor;
      const cursorDayShift = Math.floor(cursor.seconds / 86_400);
      const cursorNormSec = ((Math.round(cursor.seconds) % 86_400) + 86_400) % 86_400;
      const cursorOtherNormSec =
        typeof cursor.anchorOtherSeconds === "number" && Number.isFinite(cursor.anchorOtherSeconds)
          ? Math.round(cursor.anchorOtherSeconds) - cursorDayShift * 86_400
          : undefined;
      const cursorBase = parseDateKey(cursor.date) ?? { date: serviceDate, dateKey, weekday };
      const cursorDateObj = cursorDayShift === 0 ? cursorBase : shiftDateKey(cursorBase.dateKey, cursorDayShift);
      const cursorNowRel = computeNowRelative(cursorDateObj.date, clock);
      const cursorUseRealtime = cursorNowRel !== null;

      const [realtimeSnapshot, railRealtimeSnapshot, vehiclesSnapshot, alertsSnapshot, linesMeta] = await Promise.all([
        cursorUseRealtime && !trainsOnly ? getRealtimeTripUpdates().catch(() => null) : Promise.resolve(null),
        cursorUseRealtime && railFeedId ? getRailRealtimeTripUpdates().catch(() => null) : Promise.resolve(null),
        cursorUseRealtime && !trainsOnly ? getLiveVehicles().catch(() => null) : Promise.resolve(null),
        trainsOnly ? Promise.resolve(null) : getServiceAlerts().catch(() => null),
        trainsOnly ? Promise.resolve(new Map()) : getLinesMeta(),
      ]);

      const vehiclesByTripId = vehiclesSnapshot ? indexVehiclesByTripId(vehiclesSnapshot) : undefined;
      const excludeKeys = new Set(Array.isArray(cursor.excludeKeys) ? cursor.excludeKeys : []);
      const cursorShared = {
        feedId: trainsOnly && railFeedId ? railFeedId : feed.id,
        extraFeedIds: trainsOnly ? undefined : extraFeedIds,
        nowSeconds: clock.secondsSinceMidnight,
        origin: body.origin,
        destination: body.destination,
        realtimeMap: realtimeSnapshot?.updates ?? null,
        railRealtimeMap: railRealtimeSnapshot?.updates ?? null,
        vehiclesByTripId,
        allAlerts: alertsSnapshot?.alerts ?? [],
        linesMeta,
        timeType,
        direction: cursor.kind.startsWith("before") ? ("earlier" as const) : ("later" as const),
        mode: travelStyle,
        showMore,
        filters,
      };

      const MAX_PAST_LOOKBACK_SEC = 2 * 3600; // Maksymalnie 2 godz. w tył przy podglądzie „co już odjechało”

      const runCursorSearch = async (targetDay: typeof cursorDateObj, sec: number, otherSec: number | undefined, winMin: number) => {
        const targetNowRel = computeNowRelative(targetDay.date, clock);
        const minDepartureSeconds =
          cursor.kind === "before_departure" && targetNowRel !== null
            ? targetNowRel - MAX_PAST_LOOKBACK_SEC
            : undefined;
        return planRaptorJourneys({
          ...cursorShared,
          serviceDate: targetDay.date,
          dateKey: targetDay.dateKey,
          weekday: targetDay.weekday,
          nowRelativeToServiceDate: targetNowRel,
          isToday: targetDay.dateKey === clock.dateKey,
          afterSeconds: sec,
          windowMinutes: winMin,
          strictCursor: {
            kind: cursor.kind,
            seconds: sec,
            anchorOtherSeconds: otherSec,
            minDepartureSeconds,
            excludeKeys,
          },
        });
      };

      let usedDateObj = cursorDateObj;
      let cursorResult = await runCursorSearch(cursorDateObj, cursorNormSec, cursorOtherNormSec, 240);

      // Jeśli w nocy okno 4 h nie wystarczyło (np. przerwa między 01:30 a 05:00), rozszerz do 8 h
      if (cursorResult.journeys.length === 0) {
        cursorResult = await runCursorSearch(cursorDateObj, cursorNormSec, cursorOtherNormSec, 480);
      }

      // Jeśli przesuwamy się dalej po 21:00 i nadal brak kursów, przejdź płynnie na kolejną dobę
      if (cursorResult.journeys.length === 0 && cursor.kind.startsWith("after") && cursorNormSec >= 20 * 3600) {
        const nextDayObj = shiftDateKey(cursorDateObj.dateKey, 1);
        usedDateObj = nextDayObj;
        cursorResult = await runCursorSearch(
          nextDayObj,
          cursorNormSec - 86_400,
          cursorOtherNormSec !== undefined ? cursorOtherNormSec - 86_400 : undefined,
          480,
        );
      }

      // Jeśli cofamy się przed 04:00 i brak kursów, przejdź płynnie na poprzednią dobę (o ile nie w przeszłość przy arrive)
      if (cursorResult.journeys.length === 0 && cursor.kind.startsWith("before") && cursorNormSec <= 4 * 3600) {
        const prevDayObj = shiftDateKey(cursorDateObj.dateKey, -1);
        if (prevDayObj.date >= clock.date || timeType === "depart") {
          usedDateObj = prevDayObj;
          cursorResult = await runCursorSearch(
            prevDayObj,
            cursorNormSec + 86_400,
            cursorOtherNormSec !== undefined ? cursorOtherNormSec + 86_400 : undefined,
            360,
          );
        }
      }

      // Uzupełnij etykiety „min zapasu” / „+X min po czasie” względem ORYGINALNEJ godziny docelowej z planera
      const origDayDiff = Math.round((serviceDate.getTime() - usedDateObj.date.getTime()) / 86_400_000);
      const origTargetRelSec = afterSeconds + origDayDiff * 86_400;

      const annotatedCursorJourneys: PlannedJourney[] = cursorResult.journeys.map((j) => {
        if (timeType !== "arrive") return j;
        if (j.totalArrivalSeconds <= origTargetRelSec) {
          return {
            ...j,
            arriveBeforeMinutes: Math.max(0, Math.round((origTargetRelSec - j.totalArrivalSeconds) / 60)),
            arriveLateByMinutes: undefined,
          };
        }
        return {
          ...j,
          arriveBeforeMinutes: undefined,
          arriveLateByMinutes: Math.max(1, Math.round((j.totalArrivalSeconds - origTargetRelSec) / 60)),
        };
      });

      return NextResponse.json({
        source: zditm.agency,
        date: dateKey,
        time: formatGtfsTime(afterSeconds),
        timeType,
        direction,
        mode: travelStyle,
        showMore,
        isToday,
        nowSeconds: clock.secondsSinceMidnight,
        realtimeAvailable: trainsOnly ? railRealtimeSnapshot !== null : realtimeSnapshot !== null || railRealtimeSnapshot !== null,
        realtimeFetchedAt: (trainsOnly ? railRealtimeSnapshot?.fetchedAt : realtimeSnapshot?.fetchedAt ?? railRealtimeSnapshot?.fetchedAt) ?? null,
        skippedCancelledCount: cursorResult.skippedCancelledCount,
        cancelledTrips: cursorResult.cancelledTrips,
        walkingOption: cursorResult.walkingOption,
        journeys: annotatedCursorJourneys,
        isCursorBatch: true,
        hasMore: annotatedCursorJourneys.length > 0,
        origin: body.origin,
        destination: body.destination,
        message: null,
      });
    }

    // --- BAZOWE WYSZUKIWANIE ---
    const useRealtime = nowRelative !== null;
    const [realtimeSnapshot, railRealtimeSnapshot, vehiclesSnapshot, alertsSnapshot, linesMeta] = await Promise.all([
      useRealtime && !trainsOnly ? getRealtimeTripUpdates().catch(() => null) : Promise.resolve(null),
      useRealtime && railFeedId ? getRailRealtimeTripUpdates().catch(() => null) : Promise.resolve(null),
      useRealtime && !trainsOnly ? getLiveVehicles().catch(() => null) : Promise.resolve(null),
      trainsOnly ? Promise.resolve(null) : getServiceAlerts().catch(() => null),
      trainsOnly ? Promise.resolve(new Map()) : getLinesMeta(),
    ]);

    const vehiclesByTripId = vehiclesSnapshot ? indexVehiclesByTripId(vehiclesSnapshot) : undefined;
    const sharedArgs = {
      feedId: trainsOnly && railFeedId ? railFeedId : feed.id,
      extraFeedIds: trainsOnly ? undefined : extraFeedIds,
      serviceDate,
      dateKey,
      weekday,
      nowSeconds: clock.secondsSinceMidnight,
      nowRelativeToServiceDate: nowRelative,
      isToday,
      origin: body.origin,
      destination: body.destination,
      realtimeMap: realtimeSnapshot?.updates ?? null,
      railRealtimeMap: railRealtimeSnapshot?.updates ?? null,
      vehiclesByTripId,
      allAlerts: alertsSnapshot?.alerts ?? [],
      linesMeta,
      filters,
    };

    let result = await planRaptorJourneys({
      ...sharedArgs,
      afterSeconds,
      timeType,
      direction,
      mode: travelStyle,
      showMore,
      windowMinutes: trainsOnly ? 240 : effectiveIncludeTrains ? 210 : undefined,
    });

    const isSamePlace = result.journeys.length === 0 && result.walkingOption !== null && result.walkingOption.meters < 120;
    const desiredCount = showMore ? 8 : timeType === "arrive" ? 4 : 6;

    // W godzinach nocnych (rzadkie kursy co 60 min) lub dla rzadszych połączeń kolejowych automatycznie rozszerz okno,
    // żeby od razu pokazać pełną listę kolejnych połączeń!
    if (
      !isSamePlace &&
      result.journeys.length < desiredCount &&
      result.originStopsCount > 0 &&
      result.destinationStopsCount > 0
    ) {
      const widened = await planRaptorJourneys({
        ...sharedArgs,
        afterSeconds,
        timeType,
        direction,
        mode: travelStyle,
        showMore,
        windowMinutes: trainsOnly ? 480 : 300,
      });
      if (widened.journeys.length > result.journeys.length) {
        result = widened;
      }
    }

    // 1. Inteligentny fallback na sąsiednie przystanki (gdy z głównego przystanku nic sensownego nie jedzie)
    const earliestMainDep = result.journeys
      .filter((j) => j.earlierByMinutes === undefined)
      .reduce((min, j) => Math.min(min, j.totalDepartureSeconds), Number.MAX_SAFE_INTEGER);
    const primaryWaitTooLong =
      !isSamePlace &&
      (result.journeys.length === 0 ||
        (timeType === "depart" && direction === "later" && Number.isFinite(earliestMainDep) && earliestMainDep - afterSeconds > 25 * 60));

    if (!trainsOnly && !showMore && travelStyle !== "relaxed" && primaryWaitTooLong && result.originStopsCount > 0 && result.destinationStopsCount > 0) {
      const expanded = await planRaptorJourneys({
        ...sharedArgs,
        afterSeconds,
        timeType,
        direction,
        mode: travelStyle,
        showMore: false,
        windowMinutes: 300,
        forceNearbyRadiusMeters: 650,
      });
      if (expanded.journeys.length > 0) {
        result = expanded;
      }
    }

    // 2. FALLBACK „PRZYJAZD NA” PO CZASIE:
    // Jeśli użytkownik ustawił „Przyjazd na HH:MM” i nie da się już zdążyć <= HH:MM,
    // znajdujemy najbliższe możliwe połączenia po czasie (pierwsze = absolutnie najwcześniejsze dotarcie po czasie,
    // potem kolejne po kolei!), z pełnym poszanowaniem bieżącego czasu (nigdy z przeszłości!) oraz trybu i showMore!
    let arriveMissed = false;
    let earliestPossibleArrivalTime: string | null = null;
    let earliestLateByMinutes: number | null = null;
    let canMakeItInRush = false;

    if (
      timeType === "arrive" &&
      !isSamePlace &&
      result.journeys.length === 0 &&
      result.originStopsCount > 0 &&
      result.destinationStopsCount > 0
    ) {
      // Sprawdź czy w trybie „Spieszy mi się” udałoby się jednak zdążyć na czas (z tym samym ograniczeniem czasu realnego!)
      if (travelStyle !== "rush") {
        const rushCheck = await planRaptorJourneys({
          ...sharedArgs,
          afterSeconds,
          timeType: "arrive",
          direction: "later",
          mode: "rush",
          showMore,
          windowMinutes: 240,
        });
        if (rushCheck.journeys.length > 0) {
          canMakeItInRush = true;
        }
      }

      // Punkt startowy szukania najbliższego możliwego odjazdu:
      // - jeśli cel jest dziś / tej nocy (w ciągu 3 h od teraz albo już minął): ZAWSZE od teraz (`nowRelative`)!
      // - jeśli w dalszej przyszłości: od `afterSeconds - 45 min` (nie wcześniej niż `nowRelative`).
      const fallbackStartSeconds =
        nowRelative !== null
          ? afterSeconds <= nowRelative + 3 * 3600
            ? nowRelative
            : Math.max(nowRelative, afterSeconds - 45 * 60)
          : Math.max(0, afterSeconds - 45 * 60);

      let lateSearch = await planRaptorJourneys({
        ...sharedArgs,
        afterSeconds: fallbackStartSeconds,
        timeType: "depart",
        direction: "later",
        mode: travelStyle,
        showMore,
        windowMinutes: 300,
      });

      if (lateSearch.journeys.length === 0) {
        lateSearch = await planRaptorJourneys({
          ...sharedArgs,
          afterSeconds: fallbackStartSeconds,
          timeType: "depart",
          direction: "later",
          mode: travelStyle,
          showMore,
          windowMinutes: 480,
          forceNearbyRadiusMeters: 650,
        });
      }

      // Sortuj wyłącznie chronologicznie po godzinie przyjazdu (#1 = najszybsze możliwe dotarcie po czasie, potem kolejne po kolei!)
      const upcomingLate = lateSearch.journeys
        .filter((j) => j.earlierByMinutes === undefined)
        .sort((a, b) => a.totalArrivalSeconds - b.totalArrivalSeconds || b.totalDepartureSeconds - a.totalDepartureSeconds);

      if (upcomingLate.length > 0) {
        arriveMissed = true;
        const firstArrival = upcomingLate[0].totalArrivalSeconds;
        const shortestDuration = upcomingLate.reduce((min, j) => Math.min(min, j.totalDurationMinutes), Number.MAX_SAFE_INTEGER);
        const longestDuration = upcomingLate.reduce((max, j) => Math.max(max, j.totalDurationMinutes), 0);
        const hasSpread = upcomingLate.length > 1 && shortestDuration < longestDuration;

        earliestPossibleArrivalTime = formatGtfsTime(firstArrival);
        earliestLateByMinutes = Math.max(1, Math.round((firstArrival - afterSeconds) / 60));

        const annotated: PlannedJourney[] = upcomingLate.map((j, idx) => ({
          ...j,
          isBestArriveMatch: false,
          isEarliestArrival: idx === 0,
          isFastest: hasSpread && j.totalDurationMinutes === shortestDuration,
          lowArriveMargin: false,
          arriveBeforeMinutes: undefined,
          arriveLateByMinutes: Math.max(1, Math.round((j.totalArrivalSeconds - afterSeconds) / 60)),
        }));

        result = {
          ...lateSearch,
          journeys: annotated,
        };
      }
    }

    if (result.originStopsCount === 0 || result.destinationStopsCount === 0) {
      return NextResponse.json(
        { error: "Nie znaleźliśmy przystanku w pobliżu wybranego miejsca. Wybierz przystanek z listy albo inny adres." },
        { status: 422 },
      );
    }

    return NextResponse.json({
      source: zditm.agency,
      date: dateKey,
      autoRolledToNextDay,
      time: formatGtfsTime(afterSeconds),
      timeType,
      direction,
      mode: travelStyle,
      showMore,
      filters,
      trainsAutoEnabled: endpointIsRail && body.filters?.includeTrains !== true,
      isToday,
      nowRelativeToServiceDate: nowRelative,
      nowSeconds: clock.secondsSinceMidnight,
      realtimeAvailable: trainsOnly ? railRealtimeSnapshot !== null : realtimeSnapshot !== null,
      realtimeFetchedAt: trainsOnly ? (railRealtimeSnapshot?.fetchedAt ?? null) : (realtimeSnapshot?.fetchedAt ?? null),
      skippedCancelledCount: result.skippedCancelledCount,
      cancelledTrips: result.cancelledTrips,
      walkingOption: result.walkingOption,
      arriveMissed,
      earliestPossibleArrivalTime,
      earliestLateByMinutes,
      canMakeItInRush,
      origin: body.origin,
      destination: body.destination,
      journeys: result.journeys,
      message: result.journeys.length
        ? null
        : isSamePlace
          ? "Punkt początkowy i docelowy znajdują się w tym samym miejscu — nie potrzebujesz komunikacji miejskiej."
          : timeType === "arrive"
            ? `Nie znaleźliśmy żadnego połączenia w pobliżu godziny ${formatGtfsTime(afterSeconds)}. Zmień godzinę albo dzień podróży.`
            : travelStyle === "relaxed"
              ? "Brak spokojnego połączenia z dużym zapasem w tym oknie. Przełącz na tryb optymalny albo zmień godzinę."
              : "Nie znaleźliśmy połączenia w tym czasie. Spróbuj zmienić godzinę albo włącz „Więcej opcji i dojść”.",
    });
  } catch {
    return NextResponse.json({ error: "Nie udało się zaplanować podróży." }, { status: 502 });
  }
}
