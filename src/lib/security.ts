const DANGEROUS_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "tostring",
  "valueof",
  "hasownproperty",
  "isprototypeof",
  "propertyisenumerable",
  "tolocalestring",
]);

// Usuwa znaki sterujące ASCII/C1 oraz znaki spoofujące kierunek tekstu (BiDi override / BOM).
const UNSAFE_CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

const CSS_HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/**
 * Normalizuje tekst wejściowy do postaci NFC, usuwa znaki sterujące i BiDi override,
 * przycina białe znaki oraz twardo ogranicza długość.
 */
export function sanitizeTextInput(raw: unknown, maxLength: number): string {
  if (typeof raw !== "string") return "";
  const normalized = raw.normalize("NFC").replace(UNSAFE_CONTROL_AND_BIDI_RE, "").trim();
  if (normalized.length <= maxLength) return normalized;
  return normalized.slice(0, maxLength).trim();
}

/**
 * Chroni obiekty i słowniki przed atakami Prototype Pollution oraz odczytem właściwości z `Object.prototype`.
 */
export function isDangerousObjectKey(key: string): boolean {
  return DANGEROUS_KEYS.has(key.trim().toLowerCase());
}

/**
 * Gwarantuje bezpieczny kolor szesnastkowy CSS przed wstawieniem w atrybut `style="..."` lub SVG `fill="..."`.
 */
export function sanitizeCssHexColor(raw: unknown, fallback = "#10B981"): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  return CSS_HEX_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

/**
 * Generuje bezpieczny, kryptograficznie losowy identyfikator lokalny (zamiast przewidywalnego `Math.random()`).
 */
export function generateSafeId(prefix: string): string {
  const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return `${prefix}-${cryptoObj.randomUUID().slice(0, 12)}`;
  }
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const bytes = new Uint8Array(6);
    cryptoObj.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${prefix}-${Date.now()}-${hex}`;
  }
  return `${prefix}-${Date.now()}`;
}
