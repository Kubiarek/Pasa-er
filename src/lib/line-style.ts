/**
 * Semantyczna klasyfikacja i kolory linii ZDiTM Szczecin:
 * - Tramwaje: niebieski (#2563EB)
 * - Linie pospieszne (A–G): czerwony (#DC2626)
 * - Linie nocne (5xx): indygo (#4F46E5)
 * - Linie na żądanie (9xx / onDemand): fioletowy (#7C3AED)
 * - Linie zastępcze (8xx): bursztynowy (#D97706)
 * - Autobusy dzienne / regionalne: szmaragdowy (#059669)
 */

export type ZditmLineCategory =
  | "tram"
  | "fast"
  | "night"
  | "ondemand"
  | "replacement"
  | "bus"
  | "rail-skm"
  | "rail-regio"
  | "rail-ic"
  | "rail-zka"
  | "regional-bus";

export function isFastLine(line: string): boolean {
  return /^[A-G]$/i.test(line.trim());
}

export function isNightLine(line: string): boolean {
  return /^5\d{2}$/.test(line.trim());
}

export function isReplacementLine(line: string): boolean {
  return /^8\d{2}$/.test(line.trim());
}

export function isOnDemandNumber(line: string): boolean {
  return /^9\d{2}$/.test(line.trim());
}

export function classifyZditmLine(
  line: string,
  mode?: string | null,
  onDemand?: boolean,
): ZditmLineCategory {
  const upperMode = mode?.toUpperCase();
  const upperLine = line.trim().toUpperCase();
  if (upperMode === "RAIL" || upperMode === "TRAIN") {
    if (upperLine.startsWith("ZKA")) return "rail-zka";
    if (upperLine.startsWith("SKM") || /^S[1-9]$/.test(upperLine)) return "rail-skm";
    if (/^(IC|TLK|EIC|EIP|EC|EN)\b/.test(upperLine)) return "rail-ic";
    return "rail-regio";
  }
  if (upperMode === "REGIONAL_BUS") return "regional-bus";
  if (onDemand || isOnDemandNumber(line)) return "ondemand";
  if (upperMode === "TRAM") return "tram";
  if (isFastLine(line)) return "fast";
  if (isNightLine(line)) return "night";
  if (isReplacementLine(line)) return "replacement";
  return "bus";
}

/**
 * Pełny (solid) badge numeru linii — idealny na karcie odcinka i w modalach.
 */
export function lineSolidBadgeClass(line: string, mode?: string | null, onDemand?: boolean): string {
  switch (classifyZditmLine(line, mode, onDemand)) {
    case "tram":
      return "bg-[#2563EB] text-white hover:bg-[#1D4ED8]";
    case "fast":
      return "bg-[#DC2626] text-white hover:bg-[#B91C1C]";
    case "night":
      return "bg-[#4F46E5] text-white hover:bg-[#4338CA]";
    case "ondemand":
      return "bg-[#7C3AED] text-white hover:bg-[#6D28D9]";
    case "replacement":
      return "bg-[#D97706] text-white hover:bg-[#B45309]";
    case "rail-skm":
      return "bg-[#059669] text-white hover:bg-[#047857]";
    case "rail-regio":
      return "bg-[#EA580C] text-white hover:bg-[#C2410C]";
    case "rail-ic":
      return "bg-[#2563EB] text-white hover:bg-[#1D4ED8]";
    case "rail-zka":
      return "bg-[#6366F1] text-white hover:bg-[#4F46E5]";
    case "regional-bus":
      return "bg-[#0D9488] text-white hover:bg-[#0F766E]";
    default:
      return "bg-[#059669] text-white hover:bg-[#047857]";
  }
}

/**
 * Subtelny (soft) badge numeru linii — czytelny w Dark i Light Mode (łańcuch linii, filtry, tabele).
 */
export function lineSoftBadgeClass(line: string, mode?: string | null, onDemand?: boolean): string {
  switch (classifyZditmLine(line, mode, onDemand)) {
    case "tram":
      return "bg-[#2563EB]/15 text-[#60A5FA] light:bg-[#DBEAFE] light:text-[#1D4ED8]";
    case "fast":
      return "bg-[#DC2626]/16 text-[#F87171] light:bg-[#FEE2E2] light:text-[#B91C1C]";
    case "night":
      return "bg-[#6366F1]/18 text-[#A5B4FC] light:bg-[#E0E7FF] light:text-[#3730A3]";
    case "ondemand":
      return "bg-[#7C3AED]/18 text-[#C4B5FD] light:bg-[#EDE9FE] light:text-[#5B21B6]";
    case "replacement":
      return "bg-[#D97706]/18 text-[#FBBF24] light:bg-[#FEF3C7] light:text-[#B45309]";
    case "rail-skm":
      return "bg-[#059669]/18 text-[#34D399] light:bg-[#D1FAE5] light:text-[#047857]";
    case "rail-regio":
      return "bg-[#EA580C]/18 text-[#FB923C] light:bg-[#FFEDD5] light:text-[#C2410C]";
    case "rail-ic":
      return "bg-[#2563EB]/18 text-[#60A5FA] light:bg-[#DBEAFE] light:text-[#1D4ED8]";
    case "rail-zka":
      return "bg-[#6366F1]/18 text-[#A5B4FC] light:bg-[#E0E7FF] light:text-[#4338CA]";
    case "regional-bus":
      return "bg-[#0D9488]/18 text-[#2DD4BF] light:bg-[#CCFBF1] light:text-[#0F766E]";
    default:
      return "bg-[#10B981]/15 text-[#34D399] light:bg-[#D1FAE5] light:text-[#047857]";
  }
}

export function lineColorHex(line: string, mode?: string | null, onDemand?: boolean): string {
  switch (classifyZditmLine(line, mode, onDemand)) {
    case "tram":
      return "#2563EB";
    case "fast":
      return "#DC2626";
    case "night":
      return "#6366F1";
    case "ondemand":
      return "#7C3AED";
    case "replacement":
      return "#D97706";
    case "rail-skm":
      return "#059669";
    case "rail-regio":
      return "#EA580C";
    case "rail-ic":
      return "#2563EB";
    case "rail-zka":
      return "#6366F1";
    case "regional-bus":
      return "#0D9488";
    default:
      return "#059669";
  }
}

export function lineCategoryLabel(line: string, mode?: string | null, onDemand?: boolean): string {
  switch (classifyZditmLine(line, mode, onDemand)) {
    case "tram":
      return "Tramwaj";
    case "fast":
      return "Linia pospieszna";
    case "night":
      return "Linia nocna";
    case "ondemand":
      return "Na żądanie";
    case "replacement":
      return "Linia zastępcza";
    case "rail-skm":
      return "SKM Szczecin";
    case "rail-regio":
      return "Polregio";
    case "rail-ic":
      return "PKP Intercity";
    case "rail-zka":
      return "ZKA (autobus zastępczy)";
    case "regional-bus":
      return "Autobus podmiejski";
    default:
      return "Autobus";
  }
}
