/**
 * Rejestr źródeł danych i przewoźników w Pasażer Szczecin.
 *
 * Architektura wielo-operatorowa pozwala niezależnie włączać kolejne feedy GTFS / GTFS-RT
 * (komunikacja miejska ZDiTM + kolej Polregio/SKM/PKP Intercity + linie gminne/PKS)
 * w jednym spójnym interfejsie bez zaśmiecania ekranu startowego.
 */

export type TransitProviderId = "zditm" | "rail-pl" | "regional-bus";

export type TransportSourceSelection = {
  zditm: boolean;
  rail: boolean;
  regionalBus: boolean;
};

export const DEFAULT_TRANSPORT_SOURCES: TransportSourceSelection = {
  zditm: true,
  rail: false,
  regionalBus: false,
};

export type TransitProviderMeta = {
  id: TransitProviderId;
  name: string;
  shortLabel: string;
  description: string;
  enabled: boolean;
  wip: boolean;
  attribution: string;
  supportsLiveRealtime: boolean;
  supportsShapes: boolean;
};

export const TRANSIT_PROVIDERS: Record<TransitProviderId, TransitProviderMeta> = {
  zditm: {
    id: "zditm",
    name: "ZDiTM Szczecin",
    shortLabel: "ZDiTM",
    description: "Tramwaje i autobusy miejskie w aglomeracji szczecińskiej",
    enabled: true,
    wip: false,
    attribution: "ZDiTM Szczecin (CC0)",
    supportsLiveRealtime: true,
    supportsShapes: true,
  },
  "rail-pl": {
    id: "rail-pl",
    name: "Pociągi (Polregio · SKM · PKP IC / TLK)",
    shortLabel: "Pociągi",
    description: "Połączenia kolejowe w Szczecinie, Stargardzie, Goleniowie, Nowogardzie i Gryfinie",
    enabled: true,
    wip: false,
    attribution: "PKP PLK / Polish Trains GTFS (mkuran.pl)",
    supportsLiveRealtime: true,
    supportsShapes: true,
  },
  "regional-bus": {
    id: "regional-bus",
    name: "Autobusy podmiejskie (Gryfino / PKS)",
    shortLabel: "PKS / Gminne",
    description: "Linie podmiejskie (m.in. Radziszewo, Gryfino) — oczekiwanie na otwarte dane",
    enabled: false,
    wip: true,
    attribution: "Gmina Gryfino / przewoźnicy regionalni",
    supportsLiveRealtime: false,
    supportsShapes: false,
  },
};

/**
 * Flaga funkcyjna sterująca aktywnością routingu kolejowego w UI.
 * Dopóki false, przełącznik pociągów jest widoczny wyłącznie jako zablokowane „Work in progress” w Filtrach.
 */
export const ENABLE_RAIL_ROUTING = true;
