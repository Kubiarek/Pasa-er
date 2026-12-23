import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { isRailStopId } from "@/lib/rail/config";
import { getRailRealtimeTripUpdates, peekRailRealtimeTripUpdatesCache } from "@/lib/rail/realtime";
import { getRailFeedIdCached } from "@/lib/rail/shapes";
import { checkRateLimit } from "@/lib/rate-limit";
import { sanitizeTextInput } from "@/lib/security";
import { getServiceAlerts, peekServiceAlertsCache } from "@/lib/zditm/alerts";
import { triggerZditmAutoSyncIfStale } from "@/lib/zditm/auto-sync";
import { zditm } from "@/lib/zditm/config";
import { prewarmGtfsShapes } from "@/lib/zditm/gtfs";
import { getLinesMeta, peekLinesMetaCache } from "@/lib/zditm/lines-meta";
import {
  planRaptorJourneys,
  preloadDayTimetable,
  type PlanCursor,
  type PlannedJourney,
  type PlannerPoint,
  type RouteFilters,
  type TimeType,
  type TravelStyle,
} from "@/lib/zditm/raptor";
import { isNightHourSeconds, raceWithBudget } from "@/lib/zditm/raptor-slice";
import { getRealtimeTripUpdates, peekRealtimeTripUpdatesCache } from "@/lib/zditm/realtime";
import {
  formatGtfsTime,
  parseClockTime,
  parseDateKey,
  shiftDateKey,
  warsawClock,
  type WarsawClock,
} from "@/lib/zditm/service-date";
import { getLiveVehicles, indexVehiclesByTripId, peekLiveVehiclesCache } from "@/lib/zditm/vehicles";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

type ZditmFeedMeta = { id: string; validUntil: Date | null };
const FEED_CACHE_TTL_MS = 10 * 60_000;
const globalForRouteFeed = globalThis as unknown as {
  __pasazerZditmFeedMeta?: { data: ZditmFeedMeta | null; savedAt: number };
};

async function getZditmFeedCached(): Promise<ZditmFeedMeta | null> {
  const cached = globalForRouteFeed.__pasazerZditmFeedMeta;
  if (cached && cached.data && Date.now() - cached.savedAt < FEED_CACHE_TTL_MS) {
    return cached.data;
  }
  const feed = await db.transitFeed.findUnique({
    where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
    select: { id: true, validUntil: true },
  });
  if (feed) {
    globalForRouteFeed.__pasazerZditmFeedMeta = { data: feed, savedAt: Date.now() };
  }
  return feed;
}

// Budżety czasu dla zewnętrznych API na trasie krytycznej planera (gdy ZDiTM/PKP przytnie,
// używamy ostatniego cache zamiast zawieszać wyszukiwanie na 3–6,5 s).
const RT_BUDGET_MS = 1_600;
const RAIL_RT_BUDGET_MS = 2_000;
const VEHICLES_BUDGET_MS = 1_600;
const ALERTS_BUDGET_MS = 800;
const LINES_META_BUDGET_MS = 800;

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

/**
 * Ciche rozgrzewanie funkcji serverless, puli Postgresa, bieżącego wycinka rozkładu
 * oraz feedów realtime, gdy użytkownik otwiera planer i wpisuje przystanki.
 */
export async function GET(request: NextRequest) {
  const rl = checkRateLimit(request, "plan-route-warmup", 12, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ ok: false }, { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } });
  }

  const t0 = Date.now();
  try {
    const clock = warsawClock();
    const feed = await getZditmFeedCached();
    if (!feed) {
      return NextResponse.json({ ok: false, warmed: false }, { headers: { "Cache-Control": "no-store" } });
    }

    const nowSec = clock.secondsSinceMidnight;
    await Promise.all([
      raceWithBudget(
        preloadDayTimetable({
          feedId: feed.id,
          serviceDate: clock.date,
          dateKey: clock.dateKey,
          weekday: clock.weekday,
          anchorSec: nowSec,
          reqMinSec: nowSec - 60 * 60,
          reqMaxSec: nowSec + 4 * 3600,
        }),
        4_500,
        null,
      ),
      raceWithBudget(getRealtimeTripUpdates(), RT_BUDGET_MS, peekRealtimeTripUpdatesCache()),
      raceWithBudget(getLiveVehicles(), VEHICLES_BUDGET_MS, peekLiveVehiclesCache()),
      raceWithBudget(getServiceAlerts(), ALERTS_BUDGET_MS, peekServiceAlertsCache()),
      raceWithBudget(getLinesMeta(), LINES_META_BUDGET_MS, peekLinesMetaCache() ?? new Map()),
    ]);

    return NextResponse.json(
      { ok: true, warmed: true, ms: Date.now() - t0 },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json({ ok: false, warmed: false }, { headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST(request: NextRequest) {
  const reqStartedAt = Date.now();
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
      body.origin.label.length > 160 ||
      body.destination.label.length > 160
    ) {
      return NextResponse.json({ error: "Wybierz początek i cel podróży." }, { status: 400 });
    }
    const sanitizePoint = (pt: PlannerPoint): PlannerPoint | null => {
      const label = sanitizeTextInput(pt.label, 160);
      if (!label) return null;
      if (pt.latitude !== undefined && (!Number.isFinite(pt.latitude) || Math.abs(pt.latitude) > 90)) return null;
      if (pt.longitude !== undefined && (!Number.isFinite(pt.longitude) || Math.abs(pt.longitude) > 180)) return null;
      const stopName = pt.stopName !== undefined ? sanitizeTextInput(pt.stopName, 160) || undefined : undefined;
      const stopId = pt.stopId !== undefined ? sanitizeTextInput(pt.stopId, 128) || undefined : undefined;
      return {
        label,
        stopName,
        stopId,
        latitude: pt.latitude,
        longitude: pt.longitude,
        isRail: typeof pt.isRail === "boolean" ? pt.isRail : undefined,
      };
    };
    const cleanOrigin = sanitizePoint(body.origin);
    const cleanDestination = sanitizePoint(body.destination);
    if (!cleanOrigin || !cleanDestination) {
      return NextResponse.json({ error: "Nieprawidłowe parametry punktu startowego lub docelowego." }, { status: 400 });
    }
    body.origin = cleanOrigin;
    body.destination = cleanDestination;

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
      getZditmFeedCached(),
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

    const activeFeedId = trainsOnly && railFeedId ? railFeedId : feed.id;
    const activeExtraFeedIds = trainsOnly ? undefined : extraFeedIds;
    const nowRelative = computeNowRelative(serviceDate, clock);
    const isToday = dateKey === clock.dateKey;

    // --- TRYB ROZRASTAJĄCEJ SIĘ LISTY (KURSOR: ↑ WCZEŚNIEJSZE / ↓ PÓŹNIEJSZE) ---
    const VALID_CURSOR_KINDS = new Set<PlanCursor["kind"]>([
      "after_departure",
      "before_departure",
      "after_arrival",
      "before_arrival",
    ]);
    if (body.cursor && typeof body.cursor.seconds === "number" && Number.isFinite(body.cursor.seconds)) {
      const cursor = body.cursor;
      if (!VALID_CURSOR_KINDS.has(cursor.kind) || Math.abs(cursor.seconds) > 172_800) {
        return NextResponse.json({ error: "Nieprawidłowy kursor paginacji." }, { status: 400 });
      }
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

      const cursorMinReq = trainsOnly
        ? cursor.kind.startsWith("before")
          ? cursorNormSec - 16 * 3600
          : cursorNormSec - 2 * 3600
        : cursor.kind.startsWith("before")
          ? cursorNormSec - 6 * 3600
          : cursorNormSec - 60 * 60;
      const cursorMaxReq = trainsOnly
        ? cursor.kind.startsWith("before")
          ? cursorNormSec + 2 * 3600
          : cursorNormSec + 18 * 3600
        : cursor.kind.startsWith("before")
          ? cursorNormSec + 90 * 60
          : cursorNormSec + 6 * 3600;

      // Równoległe ładowanie wycinka rozkładu z DB + wszystkich feedów z bezpiecznymi limitami czasu
      const [preloadedTt, realtimeSnapshot, railRealtimeSnapshot, vehiclesSnapshot, alertsSnapshot, linesMeta] =
        await Promise.all([
          preloadDayTimetable({
            feedId: activeFeedId,
            extraFeedIds: activeExtraFeedIds,
            serviceDate: cursorDateObj.date,
            dateKey: cursorDateObj.dateKey,
            weekday: cursorDateObj.weekday,
            anchorSec: cursorNormSec,
            reqMinSec: cursorMinReq,
            reqMaxSec: cursorMaxReq,
          }),
          cursorUseRealtime && !trainsOnly
            ? raceWithBudget(getRealtimeTripUpdates(), RT_BUDGET_MS, peekRealtimeTripUpdatesCache())
            : Promise.resolve(null),
          cursorUseRealtime && railFeedId
            ? raceWithBudget(getRailRealtimeTripUpdates(), RAIL_RT_BUDGET_MS, peekRailRealtimeTripUpdatesCache())
            : Promise.resolve(null),
          cursorUseRealtime && !trainsOnly
            ? raceWithBudget(getLiveVehicles(), VEHICLES_BUDGET_MS, peekLiveVehiclesCache())
            : Promise.resolve(null),
          trainsOnly
            ? Promise.resolve(null)
            : raceWithBudget(getServiceAlerts(), ALERTS_BUDGET_MS, peekServiceAlertsCache()),
          trainsOnly
            ? Promise.resolve(new Map())
            : raceWithBudget(getLinesMeta(), LINES_META_BUDGET_MS, peekLinesMetaCache() ?? new Map()),
        ]);

      const prepMs = Date.now() - reqStartedAt;
      const raptorStart = Date.now();

      const vehiclesByTripId = vehiclesSnapshot ? indexVehiclesByTripId(vehiclesSnapshot) : undefined;
      const excludeKeys = new Set(
        Array.isArray(cursor.excludeKeys)
          ? cursor.excludeKeys
              .filter((k): k is string => typeof k === "string" && k.length > 0 && k.length <= 256)
              .slice(0, 80)
          : [],
      );
      const cursorShared = {
        feedId: activeFeedId,
        extraFeedIds: activeExtraFeedIds,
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
          timetable: targetDay.dateKey === cursorDateObj.dateKey ? preloadedTt : undefined,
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
      let cursorResult = await runCursorSearch(cursorDateObj, cursorNormSec, cursorOtherNormSec, trainsOnly ? 480 : 240);

      // Jeśli w nocy lub na rzadkiej linii kolejowej pierwsze okno nie wystarczyło, rozszerz mocniej
      if (cursorResult.journeys.length === 0) {
        cursorResult = await runCursorSearch(cursorDateObj, cursorNormSec, cursorOtherNormSec, trainsOnly ? 1080 : 480);
      }

      // Jeśli przesuwamy się dalej po 20:00 (lub dla kolei skończyły się pociągi w bieżącej dobie), przejdź płynnie na kolejną dobę
      if (cursorResult.journeys.length === 0 && cursor.kind.startsWith("after") && (trainsOnly || cursorNormSec >= 20 * 3600)) {
        const nextDayObj = shiftDateKey(cursorDateObj.dateKey, 1);
        usedDateObj = nextDayObj;
        cursorResult = await runCursorSearch(
          nextDayObj,
          cursorNormSec - 86_400,
          cursorOtherNormSec !== undefined ? cursorOtherNormSec - 86_400 : undefined,
          trainsOnly ? 1080 : 480,
        );
      }

      // Jeśli cofamy się przed 04:00 (lub przed pierwszym pociągiem dnia w trybie kolejowym), przejdź płynnie na poprzednią dobę
      if (cursorResult.journeys.length === 0 && cursor.kind.startsWith("before") && (trainsOnly || cursorNormSec <= 4 * 3600)) {
        const prevDayObj = shiftDateKey(cursorDateObj.dateKey, -1);
        if (prevDayObj.date >= clock.date || timeType === "depart") {
          usedDateObj = prevDayObj;
          cursorResult = await runCursorSearch(
            prevDayObj,
            cursorNormSec + 86_400,
            cursorOtherNormSec !== undefined ? cursorOtherNormSec + 86_400 : undefined,
            trainsOnly ? 1080 : 360,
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

      const raptorMs = Date.now() - raptorStart;
      const totalMs = Date.now() - reqStartedAt;

      return NextResponse.json(
        {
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
        },
        {
          headers: {
            "Server-Timing": `prep;dur=${prepMs}, raptor;dur=${raptorMs}, total;dur=${totalMs}`,
          },
        },
      );
    }

    // --- BAZOWE WYSZUKIWANIE ---
    const isNightSearch = isNightHourSeconds(afterSeconds);
    const baseWindowMin = trainsOnly
      ? 480
      : isNightSearch
        ? 240
        : effectiveIncludeTrains
          ? 210
          : timeType === "arrive"
            ? 180
            : 120;
    const baseReqMin = trainsOnly
      ? timeType === "arrive" || direction === "earlier"
        ? afterSeconds - 16 * 3600
        : afterSeconds - 2 * 3600
      : timeType === "arrive" || direction === "earlier"
        ? afterSeconds - Math.max(baseWindowMin, 240) * 60
        : afterSeconds - 60 * 60;
    const baseReqMax = trainsOnly
      ? timeType === "arrive"
        ? afterSeconds + 8 * 3600
        : afterSeconds + 24 * 3600
      : timeType === "arrive"
        ? afterSeconds + 5 * 3600
        : afterSeconds + Math.max(baseWindowMin, 300) * 60;

    const useRealtime = nowRelative !== null;
    // Równoległe załadowanie wycinka rozkładu z DB + feedów realtime (każdy zewnętrzny feed z twardym budżetem czasu!)
    const [preloadedTt, realtimeSnapshot, railRealtimeSnapshot, vehiclesSnapshot, alertsSnapshot, linesMeta] =
      await Promise.all([
        preloadDayTimetable({
          feedId: activeFeedId,
          extraFeedIds: activeExtraFeedIds,
          serviceDate,
          dateKey,
          weekday,
          anchorSec: afterSeconds,
          reqMinSec: baseReqMin,
          reqMaxSec: baseReqMax,
        }),
        useRealtime && !trainsOnly
          ? raceWithBudget(getRealtimeTripUpdates(), RT_BUDGET_MS, peekRealtimeTripUpdatesCache())
          : Promise.resolve(null),
        useRealtime && railFeedId
          ? raceWithBudget(getRailRealtimeTripUpdates(), RAIL_RT_BUDGET_MS, peekRailRealtimeTripUpdatesCache())
          : Promise.resolve(null),
        useRealtime && !trainsOnly
          ? raceWithBudget(getLiveVehicles(), VEHICLES_BUDGET_MS, peekLiveVehiclesCache())
          : Promise.resolve(null),
        trainsOnly
          ? Promise.resolve(null)
          : raceWithBudget(getServiceAlerts(), ALERTS_BUDGET_MS, peekServiceAlertsCache()),
        trainsOnly
          ? Promise.resolve(new Map())
          : raceWithBudget(getLinesMeta(), LINES_META_BUDGET_MS, peekLinesMetaCache() ?? new Map()),
      ]);

    const prepMs = Date.now() - reqStartedAt;
    const raptorStart = Date.now();

    const vehiclesByTripId = vehiclesSnapshot ? indexVehiclesByTripId(vehiclesSnapshot) : undefined;
    const sharedArgs = {
      feedId: activeFeedId,
      extraFeedIds: activeExtraFeedIds,
      timetable: preloadedTt,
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
      windowMinutes: trainsOnly ? 480 : isNightSearch ? 240 : effectiveIncludeTrains ? 210 : undefined,
    });

    const isSamePlace = result.journeys.length === 0 && result.walkingOption !== null && result.walkingOption.meters < 120;
    const desiredCount = trainsOnly ? 8 : showMore ? 8 : timeType === "arrive" ? 4 : 6;

    // W godzinach nocnych (rzadkie kursy co 60 min) lub dla rzadszych połączeń kolejowych automatycznie rozszerz okno,
    // żeby od razu pokazać pełną listę kolejnych połączeń (dla kolei aż do 24h)!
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
        windowMinutes: trainsOnly ? 1440 : isNightSearch ? 420 : 300,
      });
      if (widened.journeys.length > result.journeys.length) {
        result = widened;
      }
    }

    // 1. Inteligentny fallback na sąsiednie przystanki (gdy z głównego przystanku nic sensownego nie jedzie)
    const earliestMainDep = result.journeys
      .filter((j) => j.earlierByMinutes === undefined)
      .reduce((min, j) => Math.min(min, j.totalDepartureSeconds), Number.MAX_SAFE_INTEGER);
    const maxPrimaryWaitSec = isNightSearch ? 65 * 60 : 25 * 60;
    const primaryWaitTooLong =
      !isSamePlace &&
      (result.journeys.length === 0 ||
        (timeType === "depart" &&
          direction === "later" &&
          Number.isFinite(earliestMainDep) &&
          earliestMainDep - afterSeconds > maxPrimaryWaitSec));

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

    const raptorMs = Date.now() - raptorStart;
    const totalMs = Date.now() - reqStartedAt;

    return NextResponse.json(
      {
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
      },
      {
        headers: {
          "Server-Timing": `prep;dur=${prepMs}, raptor;dur=${raptorMs}, total;dur=${totalMs}`,
        },
      },
    );
  } catch {
    return NextResponse.json({ error: "Nie udało się zaplanować podróży." }, { status: 502 });
  }
}
