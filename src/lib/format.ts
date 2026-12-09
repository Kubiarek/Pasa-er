const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPE_MAP[char] ?? char);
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
