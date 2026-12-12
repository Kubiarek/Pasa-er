/**
 * Mostek dla aktywnego powiadomienia przejazdu (styl Bolt / Live Activity):
 * 1. W przyszłej natywnej aplikacji iOS (Capacitor + ActivityKit Swift): uruchamia i aktualizuje
 *    prawdziwą kartę na Dynamic Island oraz ekranie blokady (`PasazerLiveActivity`).
 * 2. W przeglądarce i PWA (Android Chrome / Desktop / iOS PWA): utrzymuje JEDNO ciche,
 *    przypięte powiadomienie Service Workera z jednym tagiem (`pasazer-active-trip`),
 *    z przyciskami akcji „Nie zdążyłem” i „Zakończ”, automatycznie zamykane po zakończeniu jazdy.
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

export async function syncLiveTripNotification(
  payload: LiveActivityPayload,
  options: { allowWebNotification: boolean; isInitial?: boolean },
): Promise<void> {
  // 1. Natywna Dynamic Island / Live Activity (iOS Capacitor, gdy aplikacja będzie w App Store)
  const native = getNativePlugin();
  if (native) {
    try {
      if (options.isInitial && native.startActivity) {
        await native.startActivity(payload);
      } else if (native.updateActivity) {
        await native.updateActivity(payload);
      }
      return;
    } catch {
      // Fallback poniżej
    }
  }

  // 2. PWA / Android / Desktop — przypięte aktywne powiadomienie (styl Bolt, zero spamu dzięki `tag` + `silent: true`)
  if (!options.allowWebNotification || typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;

  const title =
    payload.status === "arrived"
      ? `U celu: ${payload.destination}`
      : `${payload.line} → ${payload.destination} · jeszcze ${payload.minsLeft} min (${payload.etaClock})`;

  const body = payload.transferLine
    ? `${payload.phaseText} · Przesiadka: ${payload.transferLine} o ${payload.transferClock ?? ""}`
    : payload.phaseText;

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.showNotification) {
        await reg.showNotification(title, {
          body,
          tag: ONGOING_TAG,
          icon: "/icons/icon-192.png",
          badge: "/icons/icon-192.png",
          silent: !options.isInitial,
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
    // Fallback bez aktywnego SW
    if (options.isInitial) {
      new Notification(title, { body, tag: ONGOING_TAG, icon: "/icons/icon-192.png", silent: false });
    }
  } catch {
    // Przeglądarka może ograniczać akcje w powiadomieniach — ignoruj bezpiecznie
  }
}

export async function closeLiveTripNotification(tripId?: string): Promise<void> {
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
