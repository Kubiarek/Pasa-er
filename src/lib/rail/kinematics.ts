import type { RailCategory } from "./config";

export type TrainMotionPhase = "boarding" | "accelerating" | "cruising" | "braking";

export type TrainKinematicsProfile = {
  id:
    | "skm_emu"
    | "regio_emu_short"
    | "regio_emu_long"
    | "ic_emu"
    | "ic_loco_light"
    | "ic_loco_heavy"
    | "crossborder_dmu"
    | "zka_bus";
  label: string;
  /** Przyspieszenie rozruchowe przy ruszaniu z peronu [m/s²] */
  accelMps2: number;
  /** Opóźnienie hamowania służbowego przed stacją [m/s²] */
  decelMps2: number;
  /** Maksymalna realistyczna prędkość handlowa dla danego taboru [km/h] */
  maxSpeedKmh: number;
};

const PROFILES: Record<TrainKinematicsProfile["id"], TrainKinematicsProfile> = {
  // SKM Szczecin (S1–S3): lekkie/zrywne EZT Impuls 31WE/36WEa/37WEa — dynamiczny rozruch spod peronu
  skm_emu: {
    id: "skm_emu",
    label: "EZT SKM (Impuls)",
    accelMps2: 0.92,
    decelMps2: 0.9,
    maxSpeedKmh: 130,
  },
  // Polregio lokalne (3-członowy Impuls 36WEa / EN63A / zmodernizowany EN57AL)
  regio_emu_short: {
    id: "regio_emu_short",
    label: "EZT Polregio (Impuls / EN63A)",
    accelMps2: 0.76,
    decelMps2: 0.8,
    maxSpeedKmh: 140,
  },
  // Polregio przyspieszone / dłuższe składy 4-5 członowe lub podwójne (REG P, dłuższe relacje regionalne)
  regio_emu_long: {
    id: "regio_emu_long",
    label: "EZT Polregio (dłuższy / przyspieszony)",
    accelMps2: 0.62,
    decelMps2: 0.72,
    maxSpeedKmh: 160,
  },
  // PKP Intercity EZT (EIP Pendolino, ED160 Flirt, ED161 Dart — szybszy rozruch niż skład wagonowy)
  ic_emu: {
    id: "ic_emu",
    label: "EZT PKP Intercity (Flirt / Dart / EIP)",
    accelMps2: 0.68,
    decelMps2: 0.82,
    maxSpeedKmh: 160,
  },
  // PKP Intercity skład wagonowy (EU160/EP07 + 4–7 wagonów: typowe IC / EIC / EC)
  ic_loco_light: {
    id: "ic_loco_light",
    label: "Skład wagonowy PKP IC / EIC",
    accelMps2: 0.46,
    decelMps2: 0.66,
    maxSpeedKmh: 160,
  },
  // Ciężkie składy dalekobieżne / nocne (TLK / EN / długie wakacyjne 8–11 wagonów: powolny rozruch, długie hamowanie)
  ic_loco_heavy: {
    id: "ic_loco_heavy",
    label: "Ciężki skład wagonowy (TLK / EN)",
    accelMps2: 0.35,
    decelMps2: 0.56,
    maxSpeedKmh: 140,
  },
  // Kolej przygraniczna PL ↔ DE (spalinowe szynobusy DB VT646 / SA139 Link — wolniejszy rozruch spalinowy)
  crossborder_dmu: {
    id: "crossborder_dmu",
    label: "Szynobus spalinowy (PL ↔ DE)",
    accelMps2: 0.6,
    decelMps2: 0.78,
    maxSpeedKmh: 120,
  },
  // Autobus zastępczy ZKA (drogi krajowe / ekspresowe)
  zka_bus: {
    id: "zka_bus",
    label: "Autobus zastępczy ZKA",
    accelMps2: 0.88,
    decelMps2: 1.15,
    maxSpeedKmh: 95,
  },
};

// Wybrane nazwy pociągów PKP IC obsługiwanych w korytarzu zachodniopomorskim przez EZT (Flirt/Dart) vs ciężkie nocne składy
const IC_EMU_NAMES = /\b(mieszko|ga[łl]czy[ńn]ski|s[łl]owacki|podlasiak|barbakan|sukiennice|staszic|zielonog[oó]rzanin|warta)\b/i;
const IC_HEAVY_NAMES = /\b(uznam|przemy[śs]lanin|wolin|osta[łl]ek|swaro[żz]yc|gwarek|korsarz|bosman|pirat|nightjet)\b/i;

/**
 * Dobiera realistyczny profil kinematyczny (przyspieszenie przy ruszaniu z peronu i hamowanie przed stacją)
 * na podstawie przewoźnika, kategorii pociągu, kodu PKP PLK i długości relacji.
 */
export function resolveTrainKinematicsProfile(input: {
  line: string;
  category: RailCategory;
  headsign?: string | null;
  trainCode?: string | null;
  trainName?: string | null;
  isReplacementBus?: boolean;
  isCrossBorderDe?: boolean;
  stopsTotal?: number;
}): TrainKinematicsProfile {
  const upperLine = input.line.trim().toUpperCase();
  const upperCode = (input.trainCode ?? "").trim().toUpperCase();
  const combinedText = `${input.trainName ?? ""} ${input.headsign ?? ""}`;

  if (input.isReplacementBus || input.category === "zka" || upperLine.startsWith("ZKA") || upperCode.startsWith("BUS")) {
    return PROFILES.zka_bus;
  }

  if (input.category === "skm" || upperLine.startsWith("SKM") || /^S[1-9]$/.test(upperLine)) {
    return PROFILES.skm_emu;
  }

  const isIcLike =
    input.category === "ic" ||
    /^(IC|TLK|EIC|EIP|EC|EN)\b/.test(upperLine) ||
    /^(IC|TLK|EIC|EIP|EC|EN)\b/.test(upperCode);

  if (isIcLike) {
    if (/^EIP\b/.test(upperLine) || /^EIP\b/.test(upperCode)) {
      return { ...PROFILES.ic_emu, maxSpeedKmh: 200 };
    }
    if (
      /^(TLK|EN)\b/.test(upperLine) ||
      /^(TLK|EN)\b/.test(upperCode) ||
      IC_HEAVY_NAMES.test(combinedText)
    ) {
      return PROFILES.ic_loco_heavy;
    }
    if (
      !/^(EIC|EC)\b/.test(upperLine) &&
      !/^(EIC|EC)\b/.test(upperCode) &&
      IC_EMU_NAMES.test(combinedText)
    ) {
      return PROFILES.ic_emu;
    }
    return PROFILES.ic_loco_light;
  }

  if (input.isCrossBorderDe || input.category === "crossborder-de") {
    return PROFILES.crossborder_dmu;
  }

  // Polregio: pociągi przyspieszone (REG P / R przyspieszony) lub z małą liczbą postojów na długim odcinku
  // to często dłuższe składy 4–5 członowe lub podwójne Impulsy
  const isAcceleratedReg =
    /\bREG\s*P\b/i.test(upperLine) ||
    /\bRP\b/.test(upperCode) ||
    (typeof input.stopsTotal === "number" && input.stopsTotal >= 14);
  if (isAcceleratedReg) {
    return PROFILES.regio_emu_long;
  }

  return PROFILES.regio_emu_short;
}

export type KinematicSegmentResult = {
  /** Znormalizowany postęp dystansu wzdłuż toru [0..1] */
  progress: number;
  /** Estymowana prędkość chwilowa [km/h] */
  speedKmh: number;
  /** Aktualna faza ruchu na odcinku między stacjami */
  motionPhase: Exclude<TrainMotionPhase, "boarding">;
};

/**
 * Oblicza realistyczny postęp dystansu [0..1] i chwilową prędkość [km/h] na odcinku między stacjami
 * przy użyciu asymetrycznego trapezowego profilu prędkości:
 *   rozruch (a = accelMps2) → jazda ustalona (v = v_cruise) → hamowanie służbowe (a = decelMps2).
 *
 * Właściwości matematyczne:
 * - Gwarantuje dokładne granice: progress(0) = 0, progress(T) = 1.
 * - Ściśle monotoniczny (pociąg nigdy nie cofa się ani nie zatrzymuje w polu).
 * - Ciężki skład wagonowy (TLK / EIC) wyraźnie dłużej rozpędza się spod peronu i wcześniej
 *   zaczyna hamować niż lekki Impuls SKM na tym samym odcinku!
 */
export function computeKinematicSegmentState(params: {
  elapsedSec: number;
  durationSec: number;
  distanceMeters: number;
  profile: TrainKinematicsProfile;
}): KinematicSegmentResult {
  const { durationSec, distanceMeters, profile } = params;
  const T = Math.max(1, durationSec);
  const t = Math.max(0, Math.min(T, params.elapsedSec));
  const u = t / T;

  if (!Number.isFinite(distanceMeters) || distanceMeters < 80 || T < 12) {
    const avgKmh = Number.isFinite(distanceMeters) && distanceMeters > 0
      ? Math.min(profile.maxSpeedKmh, Math.round((distanceMeters / T) * 3.6))
      : 0;
    return { progress: u, speedKmh: avgKmh, motionPhase: "cruising" };
  }

  const a1 = Math.max(0.15, profile.accelMps2);
  const a2 = Math.max(0.2, profile.decelMps2);
  const D = distanceMeters;

  // Równanie trapezu prędkości: D = v_c * T - K * v_c^2, gdzie K = 0.5 * (1/a1 + 1/a2)
  const K = 0.5 * (1 / a1 + 1 / a2);
  const disc = T * T - 4 * K * D;

  if (disc >= 0) {
    const vc = (T - Math.sqrt(disc)) / (2 * K);
    const t1 = vc / a1;
    const t2 = vc / a2;
    const tBrakeStart = Math.max(t1, T - t2);

    let distNow: number;
    let speedMps: number;
    let motionPhase: Exclude<TrainMotionPhase, "boarding">;

    if (t < t1 && t1 > 0.5) {
      distNow = 0.5 * a1 * t * t;
      speedMps = a1 * t;
      motionPhase = "accelerating";
    } else if (t <= tBrakeStart) {
      const d1 = 0.5 * a1 * t1 * t1;
      distNow = d1 + vc * (t - t1);
      speedMps = vc;
      motionPhase = "cruising";
    } else {
      const rem = T - t;
      distNow = D - 0.5 * a2 * rem * rem;
      speedMps = a2 * rem;
      motionPhase = "braking";
    }

    return {
      progress: Math.max(0, Math.min(1, distNow / D)),
      speedKmh: Math.max(0, Math.min(profile.maxSpeedKmh, Math.round(speedMps * 3.6))),
      motionPhase,
    };
  }

  // Fallback trójkątny (bardzo krótki odcinek lub bardzo ciasny czas przejazdu — płynny rozruch do szczytu i od razu hamowanie)
  const tPeak = T * (a2 / (a1 + a2));
  const tDec = Math.max(1e-6, T - tPeak);
  const vPeak = (2 * D) / T;

  if (t <= tPeak) {
    const progress = (t * t) / (T * Math.max(1e-6, tPeak));
    const speedMps = vPeak * (t / Math.max(1e-6, tPeak));
    return {
      progress: Math.max(0, Math.min(1, progress)),
      speedKmh: Math.max(0, Math.min(profile.maxSpeedKmh, Math.round(speedMps * 3.6))),
      motionPhase: "accelerating",
    };
  }

  const rem = T - t;
  const progress = 1 - (rem * rem) / (T * tDec);
  const speedMps = vPeak * (rem / tDec);
  return {
    progress: Math.max(0, Math.min(1, progress)),
    speedKmh: Math.max(0, Math.min(profile.maxSpeedKmh, Math.round(speedMps * 3.6))),
    motionPhase: "braking",
  };
}
