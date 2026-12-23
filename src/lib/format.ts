const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => (Object.hasOwn(HTML_ESCAPE_MAP, char) ? HTML_ESCAPE_MAP[char] : char));
}

/**
 * Normalizuje tekst do wyszukiwania bez polskich i niemieckich znaków diakrytycznych
 * (np. "Świnoujście" -> "swinoujscie", "Löcknitz" -> "locknitz", "Groß" -> "gross").
 */
export function normalizeSearchText(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase("pl-PL")
    .replace(/ł/g, "l")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function formatTransitMode(mode: string | null | undefined, capitalize = true): string {
  const normalized = mode?.toUpperCase();
  let label: string;
  switch (normalized) {
    case "TRAM":
      label = "tramwaj";
      break;
    case "TRAIN":
      label = "pociąg";
      break;
    case "COACH":
      label = "autokar";
      break;
    case "FERRY":
      label = "prom";
      break;
    case "BUS":
      label = "autobus";
      break;
    default:
      label = "pojazd";
      break;
  }
  return capitalize ? label.charAt(0).toUpperCase() + label.slice(1) : label;
}

export type OccupancyBadge = {
  label: string;
  shortLabel: string;
  tone: "low" | "medium" | "high";
};

export function formatOccupancy(status: string | null | undefined): OccupancyBadge | null {
  switch (status?.toUpperCase()) {
    case "EMPTY":
      return { label: "Prawie pusty", shortLabel: "Pusty", tone: "low" };
    case "MANY_SEATS_AVAILABLE":
      return { label: "Dużo wolnych miejsc", shortLabel: "Luźno", tone: "low" };
    case "FEW_SEATS_AVAILABLE":
      return { label: "Mało miejsc siedzących", shortLabel: "Średnio", tone: "medium" };
    case "STANDING_ROOM_ONLY":
      return { label: "Tylko miejsca stojące", shortLabel: "Tłoczno", tone: "high" };
    case "CRUSHED_STANDING_ROOM_ONLY":
    case "FULL":
      return { label: "Bardzo tłoczno", shortLabel: "Pełny", tone: "high" };
    default:
      return null;
  }
}

export function formatTicketMachine(
  machine: { cards: boolean; coins: boolean } | null | undefined,
): string | null {
  if (!machine) return null;
  if (machine.cards && machine.coins) return "Biletomat (karta i monety)";
  if (machine.cards) return "Biletomat (karta)";
  if (machine.coins) return "Biletomat (monety)";
  return "Brak biletomatu";
}

export function currentWarsawSeconds(date: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Warsaw",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  const hour = pick("hour") % 24;
  return hour * 3600 + pick("minute") * 60 + pick("second");
}

export function parseClockToSeconds(clock: string | null | undefined): number | null {
  if (!clock) return null;
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(clock.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  const s = match[3] ? Number(match[3]) : 0;
  if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(s)) return null;
  return h * 3600 + m * 60 + s;
}

export function formatCountdownDiff(diffSeconds: number): string | null {
  if (diffSeconds >= -45 && diffSeconds <= 45) return "teraz";
  if (diffSeconds > 45 && diffSeconds <= 3600) {
    return `za ${Math.max(1, Math.round(diffSeconds / 60))} min`;
  }
  return null;
}

export type RelativeDepartureBadge = {
  label: string;
  state: "past" | "now" | "soon";
};

export function formatDepartureRelative(diffSeconds: number): RelativeDepartureBadge | null {
  if (diffSeconds >= -45 && diffSeconds <= 45) {
    return { label: "teraz", state: "now" };
  }
  if (diffSeconds > 45 && diffSeconds <= 3600) {
    return { label: `za ${Math.max(1, Math.round(diffSeconds / 60))} min`, state: "soon" };
  }
  if (diffSeconds < -45 && diffSeconds >= -7200) {
    const minsAgo = Math.max(1, Math.round(-diffSeconds / 60));
    if (minsAgo < 60) {
      return { label: `odjechał ${minsAgo} min temu`, state: "past" };
    }
    const h = Math.floor(minsAgo / 60);
    const m = minsAgo % 60;
    return {
      label: m > 0 ? `odjechał ${h} godz. ${m} min temu` : `odjechał ${h} godz. temu`,
      state: "past",
    };
  }
  return null;
}

export function formatCountdownSeconds(
  targetSeconds: number,
  nowSeconds: number | null,
  isToday: boolean,
): string | null {
  if (!isToday || nowSeconds === null) return null;
  return formatCountdownDiff(targetSeconds - nowSeconds);
}

export function formatCountdownFromClock(
  clock: string | null | undefined,
  nowSeconds: number | null,
  isToday: boolean,
): string | null {
  if (!isToday || nowSeconds === null) return null;
  const target = parseClockToSeconds(clock);
  if (target === null) return null;
  let diff = target - nowSeconds;
  if (diff < -12 * 3600) diff += 86400;
  if (diff > 12 * 3600) diff -= 86400;
  return formatCountdownDiff(diff);
}
