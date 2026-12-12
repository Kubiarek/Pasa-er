/**
 * Mostek dla aktywnego powiadomienia przejazdu (Live Activity / Android ongoing notification):
 * - iOS (Capacitor + ActivityKit w przyszłej wersji App Store): prawdziwa Dynamic Island i Live Activity.
 * - iOS PWA (Safari/WebKit): Apple NIE wspiera cichej podmiany powiadomienia w miejscu przez `tag` ani `actions`,
 *   dlatego na iOS wysyłamy WYŁĄCZNIE 1 powiadomienie startowe (nigdy co 15 s!) + ewentualne alerty awaryjne/przesiadki.
 * - Android / Desktop Chrome: 1 przypięte, ciche powiadomienie z akcjami („Nie zdążyłem”, „Zakończ”),
 *   aktualizowane wyłącznie przy realnej zmianie treści i nie częściej niż co 60 s (zero spamu przy przełączaniu zakładek).
 */

export type LiveActivityPayload = {
  tripId: string;
  line: string;
  destination: string;
  nextStop: string;
  phaseText: string;
  etaClock: string;
  minsLeft: number;
  progressPct: number;
  delayMinutes: number | null;
  transferLine?: string | null;
  transferStop?: string | null;
  transferClock?: string | null;
  status: "boarding" | "riding" | "transfer" | "arrived";
};

type NativeLiveActivityPlugin = {
  startActivity?: (payload: LiveActivityPayload) => Promise<{ activityId?: string }>;
  updateActivity?: (payload: LiveActivityPayload) => Promise<void>;
  endActivity?: (opts: { tripId: string }) => Promise<void>;
};

const ONGOING_TAG = "pasazer-active-trip";
const STARTED_STORAGE_KEY = "pasazer-live-notif-started-id";

// Stan na poziomie modułu (przetrwa przełączanie zakładek i remount komponentu!)
let lastPublishedTripId: string | null = null;
let lastPublishedSignature = "";
let lastPublishedAtMs = 0;

function isAppleMobile(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const isIosUa = /iPad|iPhone|iPod/i.test(ua);
  const isIpadOs = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  return isIosUa || isIpadOs;
}

function getNativePlugin(): NativeLiveActivityPlugin | null {
  if (typeof window === "undefined") return null;
  const cap = (
    window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { PasazerLiveActivity?: NativeLiveActivityPlugin } };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  return cap.Plugins?.PasazerLiveActivity ?? null;
}

function hasAlreadyStartedNotif(tripId: string): boolean {
  if (lastPublishedTripId === tripId) return true;
  if (typeof window === "undefined") return false;
  try {
    return sessionStorage.getItem(STARTED_STORAGE_KEY) === tripId;
  } catch {
    return false;
  }
}

function markStartedNotif(tripId: string) {
  lastPublishedTripId = tripId;
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(STARTED_STORAGE_KEY, tripId);
  } catch {
    // Ignoruj tryb prywatny
  }
}

export async function syncLiveTripNotification(
  payload: LiveActivityPayload,
  options: { allowWebNotification: boolean },
): Promise<void> {
  const alreadyStarted = hasAlreadyStartedNotif(payload.tripId);

  // 1. Natywna Dynamic Island / Live Activity (iOS App Store / Capacitor)
  const native = getNativePlugin();
  if (native) {
    try {
      if (!alreadyStarted && native.startActivity) {
        markStartedNotif(payload.tripId);
        await native.startActivity(payload);
      } else if (native.updateActivity) {
        await native.updateActivity(payload);
      }
      return;
    } catch {
      // Fallback poniżej
    }
  }

  // 2. Przeglądarka / PWA
  if (!options.allowWebNotification || typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;

  // KRYTYCZNE DLA iPHONE / iPAD (WebKit PWA):
  // iOS NIE podmienia cicho powiadomień po `tag` — każde wywołanie `showNotification` wysyła nowy banner z dźwiękiem!
  // Dlatego na iOS wysyłamy WYŁĄCZNIE 1 powiadomienie przy starcie jazdy (zero spamu co 15 s!).
  if (isAppleMobile()) {
    if (alreadyStarted) return;
    markStartedNotif(payload.tripId);
    const title = `Jedziesz: ${payload.line} → ${payload.destination}`;
    const body = `${payload.phaseText} · planowany przyjazd ${payload.etaClock}`;
    try {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg?.showNotification) {
          await reg.showNotification(title, {
            body,
            tag: ONGOING_TAG,
            icon: "/icons/icon-192.png",
            data: { url: "/zaplanowane", tripId: payload.tripId },
          });
          return;
        }
      }
      new Notification(title, { body, tag: ONGOING_TAG, icon: "/icons/icon-192.png" });
    } catch {
      // Ignoruj
    }
    return;
  }

  // Android / Desktop Chrome — prawdziwe ciche podmienianie w miejscu (styl Bolt),
  // ale TYLKO przy realnej zmianie treści i max raz na 60 s!
  const title =
    payload.status === "arrived"
      ? `U celu: ${payload.destination}`
      : `${payload.line} → ${payload.destination} · ${payload.minsLeft} min (${payload.etaClock})`;

  const body = payload.transferLine
    ? `${payload.phaseText} · Przesiadka: ${payload.transferLine} o ${payload.transferClock ?? ""}`
    : payload.phaseText;

  const signature = `${payload.tripId}|${title}|${body}`;
  const now = Date.now();
  if (alreadyStarted) {
    if (signature === lastPublishedSignature) return;
    if (now - lastPublishedAtMs < 60_000 && payload.status !== "arrived") return;
  }

  markStartedNotif(payload.tripId);
  lastPublishedSignature = signature;
  lastPublishedAtMs = now;

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.showNotification) {
        await reg.showNotification(title, {
          body,
          tag: ONGOING_TAG,
          renotify: false,
          icon: "/icons/icon-192.png",
          badge: "/icons/icon-192.png",
          silent: alreadyStarted,
          requireInteraction: payload.status !== "arrived",
          data: { url: "/zaplanowane", tripId: payload.tripId },
          actions: [
            { action: "missed", title: "Nie zdążyłem" },
            { action: "stop", title: "Zakończ" },
          ],
        } as NotificationOptions);
        return;
      }
    }
    if (!alreadyStarted) {
      new Notification(title, { body, tag: ONGOING_TAG, icon: "/icons/icon-192.png" });
    }
  } catch {
    // Ignoruj ograniczenia przeglądarki
  }
}

export async function closeLiveTripNotification(tripId?: string): Promise<void> {
  lastPublishedTripId = null;
  lastPublishedSignature = "";
  lastPublishedAtMs = 0;
  if (typeof window !== "undefined") {
    try {
      sessionStorage.removeItem(STARTED_STORAGE_KEY);
    } catch {
      // Ignoruj
    }
  }

  const native = getNativePlugin();
  if (native?.endActivity && tripId) {
    try {
      await native.endActivity({ tripId });
    } catch {
      // Ignoruj
    }
  }

  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg?.getNotifications) return;
    const active = await reg.getNotifications({ tag: ONGOING_TAG });
    for (const n of active) n.close();
  } catch {
    // Ignoruj
  }
}
