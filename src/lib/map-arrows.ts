import type { LayerGroup } from "leaflet";
import { sanitizeCssHexColor } from "./security";

export type LatLngTuple = [number, number];

export function routeColorForMode(mode: string | null | undefined, onDemand = false): string {
  if (onDemand) return "#5b3ca8";
  const normalized = mode?.toUpperCase();
  if (normalized === "TRAM") return "#2563eb";
  if (normalized === "TRAIN") return "#b45309";
  return "#1f7a5a";
}

function approxMeters(a: LatLngTuple, b: LatLngTuple): number {
  const rad = Math.PI / 180;
  const x = (b[1] - a[1]) * rad * Math.cos(((a[0] + b[0]) / 2) * rad);
  const y = (b[0] - a[0]) * rad;
  return Math.sqrt(x * x + y * y) * 6_371_000;
}

/**
 * Kąt kierunku jazdy w stopniach (0° = północ, 90° = wschód, 180° = południe).
 */
function bearingDegrees(a: LatLngTuple, b: LatLngTuple): number {
  const rad = Math.PI / 180;
  const dLon = (b[1] - a[1]) * Math.cos(((a[0] + b[0]) / 2) * rad);
  const dLat = b[0] - a[0];
  return (Math.atan2(dLon, dLat) * 180) / Math.PI;
}

/**
 * Dodaje wzdłuż polilinii lekkie, wyraźne mini-strzałki kierunku jazdy (SVG),
 * żeby od razu było widać, w którą stronę jedzie pojazd, bez czekania na ruch GPS.
 */
export function addDirectionArrows(
  L: typeof import("leaflet"),
  layer: LayerGroup,
  points: LatLngTuple[],
  color: string,
  options?: { stepMeters?: number; maxArrows?: number },
): void {
  if (points.length < 2) return;

  // Wyznacz długość całej trasy
  const segLengths: number[] = [];
  let totalMeters = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const d = approxMeters(points[i], points[i + 1]);
    segLengths.push(d);
    totalMeters += d;
  }
  if (totalMeters < 180) return;

  const maxArrows = options?.maxArrows ?? 14;
  const baseStep = options?.stepMeters ?? 550;
  const stepMeters = Math.max(baseStep, totalMeters / (maxArrows + 1));
  const edgeMargin = Math.min(140, totalMeters * 0.14);

  let nextTarget = Math.max(edgeMargin, stepMeters * 0.65);
  let walked = 0;
  let placed = 0;

  for (let i = 0; i < points.length - 1 && placed < maxArrows; i += 1) {
    const segLen = segLengths[i];
    if (segLen < 1) continue;
    const p1 = points[i];
    const p2 = points[i + 1];

    while (walked + segLen >= nextTarget && nextTarget <= totalMeters - edgeMargin && placed < maxArrows) {
      const ratio = (nextTarget - walked) / segLen;
      const lat = p1[0] + (p2[0] - p1[0]) * ratio;
      const lon = p1[1] + (p2[1] - p1[1]) * ratio;
      const angle = Math.round(bearingDegrees(p1, p2));

      const safeColor = sanitizeCssHexColor(color, "#10B981");
      L.marker([lat, lon], {
        interactive: false,
        keyboard: false,
        zIndexOffset: 200,
        icon: L.divIcon({
          className: "",
          html: `<div style="width:18px;height:18px;display:flex;align-items:center;justify-content:center;pointer-events:none;transform:rotate(${angle}deg);">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 1px 2px rgba(20,33,29,0.45));">
              <path d="M8 2.2L13.2 12.6L8 10.1L2.8 12.6L8 2.2Z" fill="${safeColor}" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/>
            </svg>
          </div>`,
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        }),
      }).addTo(layer);

      placed += 1;
      nextTarget += stepMeters;
    }

    walked += segLen;
  }
}
