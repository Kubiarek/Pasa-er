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

/**
 * Sprawdza, czy wieloetapowa podróż zawraca przez którykolwiek przystanek odwiedzony we wcześniejszym etapie
 * (np. Szczecin Zdroje → Stargard → Szczecin Główny → [Szczecin Zdroje] → Kolin
 * albo Stargard → [Szczecin Dąbie] → Szczecin Główny → Szczecin Dąbie → Goleniów).
 * Każdy element `legStopNames[k]` to znormalizowane nazwy przystanków od wsiadania do wysiadania na etapie `k`.
 */
export function hasIntermediateStopLoop(legStopNames: readonly (readonly string[])[]): boolean {
  if (legStopNames.length < 2) return false;
  const visited = new Set<string>();
  for (let legIdx = 0; legIdx < legStopNames.length; legIdx += 1) {
    const names = legStopNames[legIdx];
    if (legIdx > 0) {
      // Punkt wsiadania (p === 0) może mieć tę samą nazwę co wysiadka z poprzedniego etapu;
      // każdy kolejny przystanek (p >= 1) NIE może powtarzać żadnego wcześniej odwiedzonego przystanku.
      for (let p = 1; p < names.length; p += 1) {
        if (visited.has(names[p])) return true;
      }
    }
    for (let p = 0; p < names.length; p += 1) {
      visited.add(names[p]);
    }
  }
  return false;
}

/**
 * Wykrywa absurdalną kolejową „zawrotkę” (overshoot + powrót po tej samej linii w przeciwnym kierunku ~180°),
 * np. Szczecin Dąbie → Choszczno (59 km na pd.-wsch.) + Choszczno → Kolin (24 km z powrotem na pn.-zach.)
 * lub Szczecin Zdroje → Szczecin Dąbie (na wsch.) + Szczecin Dąbie → Szczecin Główny (na zach.).
 * Zachowuje wszystkie naturalne przesiadki na rozwidleniach węzłowych (kąty do ~150°: np. Gryfino → Główny → Stargard,
 * Stargard → Dąbie → Goleniów, Nowogard → Dąbie → Stargard).
 */
export function isRailBacktrackTransfer(
  prev: { fromLat: number; fromLon: number; toLat: number; toLon: number },
  next: { fromLat: number; fromLon: number; toLat: number; toLon: number },
): boolean {
  const rad = Math.PI / 180;
  const meanLat = ((prev.fromLat + prev.toLat + next.fromLat + next.toLat) / 4) * rad;
  const cosLat = Math.cos(meanLat);
  const metersPerDeg = 111_195;

  const v1x = (prev.toLon - prev.fromLon) * cosLat * metersPerDeg;
  const v1y = (prev.toLat - prev.fromLat) * metersPerDeg;
  const v2x = (next.toLon - next.fromLon) * cosLat * metersPerDeg;
  const v2y = (next.toLat - next.fromLat) * metersPerDeg;

  const len1 = Math.hypot(v1x, v1y);
  const len2 = Math.hypot(v2x, v2y);
  if (Math.min(len1, len2) < 1_000) return false;

  const cosAngle = (v1x * v2x + v1y * v2y) / (len1 * len2);
  return cosAngle < -0.82;
}
