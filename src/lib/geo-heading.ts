/**
 * Czyste helpery do wyznaczania, wygładzania i renderowania kierunku patrzenia (kompas / GPS heading)
 * na mapie trasy (iOS webkitCompassHeading, Android deviceorientationabsolute, fallback GPS).
 */

export type OrientationLikeEvent = {
  webkitCompassHeading?: number | null;
  webkitCompassAccuracy?: number | null;
  alpha?: number | null;
  absolute?: boolean;
};

export type GpsHeadingLike = {
  heading?: number | null;
  speed?: number | null;
};

/** Normalizuje dowolny kąt w stopniach do przedziału [0, 360). */
export function normalizeHeading(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  return ((deg % 360) + 360) % 360;
}

/** Najkrótsza różnica kątowa (z kierunkiem) z fromDeg do toDeg w przedziale [-180, 180). */
export function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  return ((((toDeg - fromDeg) % 360) + 540) % 360) - 180;
}

/**
 * Wygładzanie wykładnicze na okręgu — poprawnie obsługuje przejście 359° ↔ 0°
 * bez gwałtownego obrotu strzałki w przeciwną stronę.
 */
export function smoothHeading(prevDeg: number | null, nextDeg: number, alpha = 0.28): number {
  const target = normalizeHeading(nextDeg);
  if (prevDeg === null || !Number.isFinite(prevDeg)) return target;
  const delta = shortestAngleDelta(prevDeg, target);
  return normalizeHeading(prevDeg + delta * alpha);
}

/**
 * Rozwija kąt w ciągłą wartość dla CSS `transform: rotate(...)`,
 * dzięki czemu animacja CSS przy przejściu przez północ (359° → 1°) obraca się o +2°, a nie -358°.
 */
export function unwrapAngle(prevContinuousDeg: number | null, nextHeadingDeg: number): number {
  const target = normalizeHeading(nextHeadingDeg);
  if (prevContinuousDeg === null || !Number.isFinite(prevContinuousDeg)) return target;
  const prevNorm = normalizeHeading(prevContinuousDeg);
  const delta = shortestAngleDelta(prevNorm, target);
  return prevContinuousDeg + delta;
}

/**
 * Wyciąga kierunek względem północy geograficznej/magnetycznej (0° = N, 90° = E, 180° = S, 270° = W)
 * z eventu DeviceOrientationEvent. Zwraca `null`, gdy odczyt nie jest wiarygodny (np. brak północy absolutnej).
 */
export function extractCompassHeading(
  event: OrientationLikeEvent,
  screenAngle = 0,
): number | null {
  const screenOffset = Number.isFinite(screenAngle) ? screenAngle : 0;

  // 1. iOS Safari / PWA — webkitCompassHeading jest już podany zgodnie ze wskazówkami zegara od północy
  if (
    typeof event.webkitCompassHeading === "number" &&
    Number.isFinite(event.webkitCompassHeading) &&
    event.webkitCompassHeading >= 0
  ) {
    // iOS zwraca webkitCompassAccuracy < 0, gdy kompas nie jest skalibrowany / nieprawidłowy
    if (
      typeof event.webkitCompassAccuracy === "number" &&
      Number.isFinite(event.webkitCompassAccuracy) &&
      event.webkitCompassAccuracy < 0
    ) {
      return null;
    }
    return normalizeHeading(event.webkitCompassHeading + screenOffset);
  }

  // 2. Android / W3C deviceorientationabsolute (albo deviceorientation z absolute === true)
  if (event.absolute === true && typeof event.alpha === "number" && Number.isFinite(event.alpha)) {
    return normalizeHeading(360 - event.alpha + screenOffset);
  }

  return null;
}

/**
 * Fallback kierunku z ruchu GPS (coords.heading), gdy telefon nie udostępnia kompasu,
 * ale użytkownik idzie lub jedzie (prędkość >= 0.7 m/s ≈ 2.5 km/h).
 */
export function extractGpsMovementHeading(coords: GpsHeadingLike): number | null {
  if (
    typeof coords.heading !== "number" ||
    !Number.isFinite(coords.heading) ||
    coords.heading < 0 ||
    coords.heading > 360
  ) {
    return null;
  }
  if (typeof coords.speed !== "number" || !Number.isFinite(coords.speed) || coords.speed < 0.7) {
    return null;
  }
  return normalizeHeading(coords.heading);
}

let coneGradientCounter = 0;

/**
 * HTML/SVG markera lokalizacji użytkownika ze stożkiem widzenia i wyraźną strzałką kierunku.
 * Stożek posiada atrybut `data-user-heading-cone`, co pozwala płynnie obracać go w DOM bez przebudowy markera.
 */
export function buildUserLocationMarkerHtml(headingDeg: number | null, gradientId?: string): string {
  const hasHeading = headingDeg !== null && Number.isFinite(headingDeg);
  const rotation = hasHeading ? normalizeHeading(headingDeg).toFixed(1) : "0";
  const coneOpacity = hasHeading ? "1" : "0";
  const gradId = gradientId ?? `pasazerUserConeGrad-${++coneGradientCounter}`;

  return `<div class="user-loc-marker">
    <div
      data-user-heading-cone="1"
      class="user-loc-cone"
      style="opacity:${coneOpacity};transform:rotate(${rotation}deg);"
    >
      <svg width="72" height="72" viewBox="0 0 72 72" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <radialGradient id="${gradId}" cx="50%" cy="50%" r="50%">
            <stop offset="18%" stop-color="#2563EB" stop-opacity="0.52" />
            <stop offset="68%" stop-color="#3B82F6" stop-opacity="0.22" />
            <stop offset="100%" stop-color="#3B82F6" stop-opacity="0" />
          </radialGradient>
        </defs>
        <path d="M36 36 L17 7 A34 34 0 0 1 55 7 Z" fill="url(#${gradId})" />
        <path d="M36 10 L42.5 22.5 L36 19.5 L29.5 22.5 Z" fill="#2563EB" stroke="#FFFFFF" stroke-width="1.8" stroke-linejoin="round" />
      </svg>
    </div>
    <span class="user-loc-pulse"></span>
    <span class="user-loc-dot"></span>
  </div>`;
}
