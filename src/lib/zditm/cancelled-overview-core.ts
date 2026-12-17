/**
 * Czysta logika zbiorczej listy odwołanych kursów (bez importu bazy — testowalna jednostkowo).
 */

export type OverviewSortable = {
  tripExternalId: string;
  line: string;
  departureSeconds: number;
};

export const OVERVIEW_LIMIT = 60;
export const MAX_IDS_PER_SOURCE = 60;
export const ACTIVE_GRACE_SECONDS = 45 * 60;

/** Deterministyczne sortowanie: godzina odjazdu, linia (naturalnie), id kursu. */
export function sortAndLimitOverview<T extends OverviewSortable>(items: T[], limit = OVERVIEW_LIMIT): T[] {
  return [...items]
    .sort(
      (a, b) =>
        a.departureSeconds - b.departureSeconds ||
        a.line.localeCompare(b.line, "pl", { numeric: true }) ||
        a.tripExternalId.localeCompare(b.tripExternalId),
    )
    .slice(0, limit);
}

/** Deterministyczne ucięcie identyfikatorów: najpierw pełne odwołania, potem id rosnąco. */
export function capCancelledIds<V extends { partial: boolean }>(
  entries: Array<[string, V]>,
  max = MAX_IDS_PER_SOURCE,
): Map<string, V> {
  const sorted = [...entries].sort(
    (a, b) => Number(a[1].partial) - Number(b[1].partial) || a[0].localeCompare(b[0]),
  );
  return new Map(sorted.slice(0, max));
}

/**
 * Czy kurs wciąż jest „aktualny” (nie zakończył się ponad 45 min temu).
 * Kursy kolejowe z wczorajszej doby (przed 3:00) mają sekundy liczone od wczorajszej północy,
 * więc „teraz” przesuwamy o dobę (dayShift = 1).
 */
export function isTripStillRelevant(params: {
  lastArrivalSeconds: number;
  nowSecondsSinceMidnight: number;
  dayShift?: 0 | 1;
}): boolean {
  const now = params.nowSecondsSinceMidnight + (params.dayShift ?? 0) * 86400;
  return params.lastArrivalSeconds >= now - ACTIVE_GRACE_SECONDS;
}

/** Zwraca przesunięcie doby dla daty startu kursu kolejowego (YYYYMMDD) względem dzisiaj. */
export function railDayShift(startDate: string | null | undefined, todayCompact: string): 0 | 1 {
  return startDate && startDate !== todayCompact ? 1 : 0;
}

export type OverviewResolver<T> = {
  get: () => Promise<T[]>;
  peek: () => T[] | null;
};

/**
 * Cache + deduplikacja żądań. Po błędzie źródła zwraca ostatnie dane (lub []) i zapamiętuje
 * ten wynik na krótki errorTtlMs, żeby nie uderzać w awaryjny feed przy każdym wywołaniu.
 */
export function createOverviewResolver<T>(
  build: () => Promise<T[]>,
  options: { ttlMs?: number; errorTtlMs?: number; now?: () => number } = {},
): OverviewResolver<T> {
  const ttlMs = options.ttlMs ?? 30_000;
  const errorTtlMs = options.errorTtlMs ?? 15_000;
  const now = options.now ?? Date.now;
  let cached: { data: T[]; expiresAt: number } | null = null;
  let inFlight: Promise<T[]> | null = null;

  return {
    peek: () => cached?.data ?? null,
    get: () => {
      if (cached && now() < cached.expiresAt) return Promise.resolve(cached.data);
      if (!inFlight) {
        inFlight = build()
          .then((data) => {
            cached = { data, expiresAt: now() + ttlMs };
            return data;
          })
          .catch(() => {
            const fallback = cached?.data ?? [];
            cached = { data: fallback, expiresAt: now() + errorTtlMs };
            return fallback;
          })
          .finally(() => {
            inFlight = null;
          });
      }
      return inFlight;
    },
  };
}
