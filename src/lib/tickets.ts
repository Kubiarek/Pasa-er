import { isFastLine } from "./line-style";

/**
 * Zweryfikowana taryfa biletowa ZDiTM Szczecin (obowiązująca od 1 maja 2025 r., 2025/2026).
 * Źródło: https://www.zditm.szczecin.pl/pl/pasazer/bilety-i-oplaty/bilety-jednorazowe
 */

export type ZditmTicketTier = {
  id: string;
  name: string;
  validityLabel: string;
  maxMinutes: number;
  tariffKind: "regular" | "fast" | "all";
  normalPln: string;
  reducedPln: string;
  note: string;
};

export const ZDITM_REGULAR_TICKETS: ZditmTicketTier[] = [
  {
    id: "regular-15",
    name: "Bilet 15-minutowy (linie zwykłe i nocne)",
    validityLabel: "do 15 min",
    maxMinutes: 15,
    tariffKind: "regular",
    normalPln: "3,00 zł",
    reducedPln: "1,50 zł",
    note: "Ważny na tramwajach, autobusach dziennych i liniach nocnych z możliwością przesiadek.",
  },
  {
    id: "regular-30",
    name: "Bilet 30-minutowy (linie zwykłe i nocne)",
    validityLabel: "do 30 min",
    maxMinutes: 30,
    tariffKind: "regular",
    normalPln: "4,00 zł",
    reducedPln: "2,00 zł",
    note: "Ważny na tramwajach, autobusach dziennych i liniach nocnych z możliwością przesiadek.",
  },
  {
    id: "regular-60",
    name: "Bilet 60-minutowy (linie zwykłe i nocne)",
    validityLabel: "do 60 min",
    maxMinutes: 60,
    tariffKind: "regular",
    normalPln: "6,00 zł",
    reducedPln: "3,00 zł",
    note: "Ważny na tramwajach, autobusach dziennych i liniach nocnych z możliwością przesiadek.",
  },
  {
    id: "regular-120",
    name: "Bilet 120-minutowy (linie zwykłe i nocne)",
    validityLabel: "do 120 min",
    maxMinutes: 120,
    tariffKind: "regular",
    normalPln: "7,00 zł",
    reducedPln: "3,50 zł",
    note: "Ważny na tramwajach, autobusach dziennych i liniach nocnych z możliwością przesiadek.",
  },
];

export const ZDITM_FAST_TICKETS: ZditmTicketTier[] = [
  {
    id: "fast-15",
    name: "Bilet 15-minutowy (linie pospieszne)",
    validityLabel: "do 15 min",
    maxMinutes: 15,
    tariffKind: "fast",
    normalPln: "6,00 zł",
    reducedPln: "3,00 zł",
    note: "Wymagany przy przejeździe linią pospieszną (A–G). Ważny również na zwykłych podczas przesiadki.",
  },
  {
    id: "fast-30",
    name: "Bilet 30-minutowy (linie pospieszne)",
    validityLabel: "do 30 min",
    maxMinutes: 30,
    tariffKind: "fast",
    normalPln: "8,00 zł",
    reducedPln: "4,00 zł",
    note: "Wymagany przy przejeździe linią pospieszną (A–G). Ważny również na zwykłych podczas przesiadki.",
  },
  {
    id: "fast-60",
    name: "Bilet 60-minutowy (linie pospieszne)",
    validityLabel: "do 60 min",
    maxMinutes: 60,
    tariffKind: "fast",
    normalPln: "12,00 zł",
    reducedPln: "6,00 zł",
    note: "Wymagany przy przejeździe linią pospieszną (A–G). Ważny również na zwykłych podczas przesiadki.",
  },
];

export const ZDITM_DAY_TICKET: ZditmTicketTier = {
  id: "day-24h",
  name: "Bilet dobowy (24 godziny — wszystkie linie)",
  validityLabel: "24 godziny",
  maxMinutes: 24 * 60,
  tariffKind: "all",
  normalPln: "15,00 zł",
  reducedPln: "7,50 zł",
  note: "Ważny przez 24 h od skasowania na wszystkich liniach ZDiTM (zwykłych, nocnych i pospiesznych A–G).",
};

export type TicketRecommendation = {
  recommended: ZditmTicketTier;
  saferAlternative: ZditmTicketTier | null;
  rideMinutes: number;
  usesFastLine: boolean;
  fastLines: string[];
  reason: string;
};

/**
 * Wyznacza rekomendowany bilet czasowy ZDiTM na podstawie czasu przejazdu
 * środkami komunikacji (od pierwszego wsiadania do ostatniego wysiadania) oraz typów linii.
 * Uwaga: linie nocne 5xx w Szczecinie należą do taryfy zwykłej (nie pospiesznej).
 */
export function recommendZditmTicket(legs: { line: string; departureSeconds: number; arrivalSeconds: number }[]): TicketRecommendation {
  const firstDep = legs[0]?.departureSeconds ?? 0;
  const lastArr = legs[legs.length - 1]?.arrivalSeconds ?? firstDep;
  const rideMinutes = Math.max(1, Math.ceil((lastArr - firstDep) / 60));
  const fastLines = [...new Set(legs.map((l) => l.line).filter(isFastLine))];
  const usesFastLine = fastLines.length > 0;

  if (usesFastLine) {
    const tierIdx = ZDITM_FAST_TICKETS.findIndex((t) => rideMinutes <= t.maxMinutes);
    if (tierIdx === -1) {
      return {
        recommended: ZDITM_DAY_TICKET,
        saferAlternative: null,
        rideMinutes,
        usesFastLine: true,
        fastLines,
        reason: `Przejazd z linią pospieszną (${fastLines.join(", ")}) trwa ${rideMinutes} min (> 60 min) — najkorzystniejszy jest bilet dobowy 24 h.`,
      };
    }
    const recommended = ZDITM_FAST_TICKETS[tierIdx];
    const nextTier = ZDITM_FAST_TICKETS[tierIdx + 1] ?? ZDITM_DAY_TICKET;
    const tightOnTime = recommended.maxMinutes - rideMinutes <= 3;
    return {
      recommended,
      saferAlternative: tightOnTime ? nextTier : null,
      rideMinutes,
      usesFastLine: true,
      fastLines,
      reason: `Trasa obejmuje linię pospieszną (${fastLines.join(", ")}) i trwa ${rideMinutes} min w pojeździe.`,
    };
  }

  const tierIdx = ZDITM_REGULAR_TICKETS.findIndex((t) => rideMinutes <= t.maxMinutes);
  if (tierIdx === -1) {
    return {
      recommended: ZDITM_DAY_TICKET,
      saferAlternative: null,
      rideMinutes,
      usesFastLine: false,
      fastLines: [],
      reason: `Przejazd trwa ${rideMinutes} min (> 120 min) — rekomendowany bilet dobowy 24 h.`,
    };
  }
  const recommended = ZDITM_REGULAR_TICKETS[tierIdx];
  const nextTier = ZDITM_REGULAR_TICKETS[tierIdx + 1] ?? ZDITM_DAY_TICKET;
  const tightOnTime = recommended.maxMinutes - rideMinutes <= 3;
  return {
    recommended,
    saferAlternative: tightOnTime ? nextTier : null,
    rideMinutes,
    usesFastLine: false,
    fastLines: [],
    reason: `Czas jazdy komunikacją wynosi ${rideMinutes} min (linie zwykłe / nocne objęte są taryfą zwykłą).`,
  };
}

/**
 * Zweryfikowane oficjalne linki biletowe ZDiTM Szczecin (każdy zweryfikowany HTTP 200, brak linków do Jakdojade).
 */
export const ZDITM_TICKET_LINKS = {
  mkmAppStore: "https://apps.apple.com/pl/app/mkm-szczecin-2-0/id6483807151",
  mkmGooglePlay: "https://play.google.com/store/apps/details?id=pl.gopay24.mkm.szczecin",
  mkmInfo: "https://www.zditm.szczecin.pl/pl/pasazer/mobilna-karta-miejska",
  zbiletem: "https://zbiletem.pl/",
  mobilet: "https://www.mobilet.pl/",
  skycash: "https://www.skycash.com/",
  skaOnline: "https://ska.zditm.szczecin.pl/eltic/Account/Login.aspx",
  tariffOfficial: "https://www.zditm.szczecin.pl/pl/pasazer/bilety-i-oplaty/bilety-jednorazowe",
  // Oficjalne serwisy sprzedaży biletów kolejowych w Polsce (Polregio / PKP Intercity / KOLEO / BILKOM)
  polregio: "https://bilety.polregio.pl/",
  intercity: "https://ebilet.intercity.pl/",
  koleo: "https://koleo.pl/",
  bilkom: "https://bilkom.pl/",
} as const;
