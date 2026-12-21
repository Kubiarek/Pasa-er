/**
 * Czyste helpery planowania wycinka czasowego rozkładu (time-sliced DayTimetable)
 * oraz bezpiecznego ograniczania czasu oczekiwania na zewnętrzne feedy.
 * Zero importów bazy ani Next.js — w pełni testowalne jednostkowo.
 */

export type TimetableSliceSpec = {
  sliceStartSec: number;
  sliceEndSec: number;
  todayMinSec: number;
  todayMaxSec: number;
  needPrevDay: boolean;
  prevMinRawSec: number;
  needNextDay: boolean;
  nextMaxRawSec: number;
};

const RT_SLACK_SEC = 30 * 60;
const DAY_SEC = 86_400;

/** Czy podana godzina w sekundach przypada na porę nocną (22:30–05:30), gdy kursy są rzadsze (co 30–60 min). */
export function isNightHourSeconds(seconds: number): boolean {
  const norm = ((seconds % DAY_SEC) + DAY_SEC) % DAY_SEC;
  return norm < 5 * 3600 + 30 * 60 || norm >= 22 * 3600 + 30 * 60;
}

/**
 * Wyznacza bezpieczny przedział czasowy kursów do pobrania z bazy dla danego zapytania.
 * Zamiast ściągać ~400 000 wierszy StopTime z całej doby przy zimnym starcie,
 * pobieramy szczodry wycinek (9–13 godz.) wokół żądanej godziny z zapasem na opóźnienia RT,
 * rozszerzanie okna i kolejne kliknięcia „Wcześniejsze / Późniejsze”.
 * W dzień (06:00–15:00) całkowicie pomija zbędne zapytania do poprzedniej i następnej doby.
 */
export function computeTimetableSlice(params: {
  anchorSec: number;
  reqMinSec: number;
  reqMaxSec: number;
}): TimetableSliceSpec {
  const { anchorSec, reqMinSec, reqMaxSec } = params;
  const night = isNightHourSeconds(anchorSec);

  const forwardPad = night ? 10 * 3600 : 7 * 3600;
  const backwardPad = 3 * 3600;

  // Wyrównaj granice do pełnych godzin, żeby równoległe / kolejne zapytania lepiej trafiały w cache
  const rawStart = Math.min(reqMinSec, anchorSec - backwardPad) - 3600;
  const rawEnd = Math.max(reqMaxSec, anchorSec + forwardPad) + 3600;
  const sliceStartSec = Math.floor(rawStart / 3600) * 3600;
  const sliceEndSec = Math.ceil(rawEnd / 3600) * 3600;

  // Poprzednia doba (dayOffset = -86400) może wnieść kursy tylko gdy wycinek sięga przed 03:00
  const needPrevDay = sliceStartSec < 3 * 3600;
  const prevMinRawSec = Math.max(20 * 3600, Math.min(23 * 3600, sliceStartSec + DAY_SEC - RT_SLACK_SEC));

  // Następna doba (dayOffset = +86400) może wnieść kursy tylko gdy wycinek sięga po 23:00
  const needNextDay = sliceEndSec > 23 * 3600;
  const nextMaxRawSec = Math.max(2 * 3600, Math.min(8 * 3600, sliceEndSec - DAY_SEC + RT_SLACK_SEC));

  return {
    sliceStartSec,
    sliceEndSec,
    todayMinSec: sliceStartSec - RT_SLACK_SEC,
    todayMaxSec: sliceEndSec + RT_SLACK_SEC,
    needPrevDay,
    prevMinRawSec,
    needNextDay,
    nextMaxRawSec,
  };
}

/** Sprawdza, czy załadowany w pamięci wycinek rozkładu w pełni pokrywa wymagany przedział zapytania. */
export function sliceCoversRange(
  cached: { sliceStartSec: number; sliceEndSec: number },
  reqMinSec: number,
  reqMaxSec: number,
): boolean {
  return reqMinSec >= cached.sliceStartSec && reqMaxSec <= cached.sliceEndSec;
}

/**
 * Ściga obietnicę (np. zewnętrzne API ZDiTM/PKP) z limitem czasu bez wycieku timera.
 * Jeśli źródło nie zdąży w `budgetMs`, natychmiast zwraca `fallback` (np. ostatni cache),
 * a obietnica w tle kończy się bezpiecznie bez nieobsłużonego błędu.
 */
export async function raceWithBudget<T>(
  promise: Promise<T>,
  budgetMs: number,
  fallback: T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const safePromise = promise.catch(() => fallback);
  const timeoutPromise = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      timer = null;
      resolve(fallback);
    }, budgetMs);
  });

  try {
    return await Promise.race([safePromise, timeoutPromise]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
