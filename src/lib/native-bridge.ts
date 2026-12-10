/**
 * Warstwa natywna Pasażer (0 zł w trybie PWA + automatyczna aktywacja w Capacitor iOS / Android).
 *
 * Zapewnia:
 * 1. Haptykę (`triggerHaptic`) — Capacitor Haptics na iOS/Android, fallback `navigator.vibrate` na Android Chrome.
 * 2. Lokalne powiadomienia odjazdowe (`scheduleDepartureReminder`) — Capacitor LocalNotifications lub Web Notifications.
 * 3. Most pod iOS Live Activities / Dynamic Island (`liveActivityBridge`) — gotowe kontrakty dla wtyczki ActivityKit/WidgetKit
 *    oraz Android Ongoing Notification po opakowaniu aplikacji w Capacitor + Xcode.
 */

export type HapticStyle = "light" | "medium" | "heavy" | "selection" | "success" | "warning" | "error";

export type LiveActivityTransitPayload = {
  journeyKey: string;
  line: string;
  mode: string;
  direction: string;
  boardStopName: string;
  boardPlatformId?: string;
  alightStopName: string;
  departureTimestampMs: number;
  arrivalTimestampMs: number;
  delayMinutes: number | null;
  transfersRemaining: number;
};

type CapacitorHapticsPlugin = {
  impact?: (options: { style: "LIGHT" | "MEDIUM" | "HEAVY" }) => Promise<void>;
  notification?: (options: { type: "SUCCESS" | "WARNING" | "ERROR" }) => Promise<void>;
  selectionChanged?: () => Promise<void>;
};

type CapacitorLocalNotificationsPlugin = {
  requestPermissions?: () => Promise<{ display: string }>;
  schedule?: (options: {
    notifications: {
      id: number;
      title: string;
      body: string;
      schedule: { at: Date };
    }[];
  }) => Promise<void>;
  cancel?: (options: { notifications: { id: number }[] }) => Promise<void>;
};

type CapacitorLiveActivityPlugin = {
  isSupported?: () => Promise<{ supported: boolean }>;
  start?: (payload: LiveActivityTransitPayload) => Promise<{ activityId: string }>;
  update?: (payload: LiveActivityTransitPayload & { activityId: string }) => Promise<void>;
  end?: (options: { activityId: string }) => Promise<void>;
};

type CapacitorGlobal = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => "ios" | "android" | "web";
  Plugins?: {
    Haptics?: CapacitorHapticsPlugin;
    LocalNotifications?: CapacitorLocalNotificationsPlugin;
    PasazerLiveActivity?: CapacitorLiveActivityPlugin;
  };
};

function getCapacitor(): CapacitorGlobal | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return cap ?? null;
}

export function isNativeApp(): boolean {
  try {
    return Boolean(getCapacitor()?.isNativePlatform?.());
  } catch {
    return false;
  }
}

export function getNativePlatform(): "ios" | "android" | "web" {
  try {
    const p = getCapacitor()?.getPlatform?.();
    if (p === "ios" || p === "android") return p;
    return "web";
  } catch {
    return "web";
  }
}

const WEB_VIBRATE_PATTERNS: Record<HapticStyle, number | number[]> = {
  selection: 8,
  light: 10,
  medium: 18,
  heavy: 28,
  success: [12, 35, 18],
  warning: [20, 40, 20],
  error: [30, 35, 30, 35, 30],
};

/**
 * Lekka, natychmiastowa haptyka dla kluczowych akcji (zamiana kierunków, wyszukiwanie, zapis, filtry).
 * Nigdy nie rzuca błędów — działa na Capacitor (iOS/Android) oraz przez Vibration API na Androidzie.
 */
export function triggerHaptic(style: HapticStyle = "light"): void {
  if (typeof window === "undefined") return;
  try {
    const haptics = getCapacitor()?.Plugins?.Haptics;
    if (haptics) {
      if (style === "selection" && haptics.selectionChanged) {
        void haptics.selectionChanged().catch(() => undefined);
        return;
      }
      if ((style === "success" || style === "warning" || style === "error") && haptics.notification) {
        void haptics
          .notification({ type: style.toUpperCase() as "SUCCESS" | "WARNING" | "ERROR" })
          .catch(() => undefined);
        return;
      }
      if (haptics.impact) {
        const impactStyle =
          style === "heavy" ? "HEAVY" : style === "medium" ? "MEDIUM" : "LIGHT";
        void haptics.impact({ style: impactStyle }).catch(() => undefined);
        return;
      }
    }

    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(WEB_VIBRATE_PATTERNS[style]);
    }
  } catch {
    // Bezpieczny no-op w przeglądarkach blokujących wibracje
  }
}

const webReminderTimers = new Map<number, number>();

/**
 * Planuje lokalne przypomnienie przed wyjściem / odjazdem (Capacitor LocalNotifications lub Web Notification API).
 */
export async function scheduleDepartureReminder(options: {
  id: number;
  title: string;
  body: string;
  fireAtMs: number;
}): Promise<{ scheduled: boolean; channel: "native" | "web" | "unsupported" }> {
  if (typeof window === "undefined") return { scheduled: false, channel: "unsupported" };
  const delayMs = options.fireAtMs - Date.now();
  if (delayMs <= 0) return { scheduled: false, channel: "unsupported" };

  const nativeNotifs = getCapacitor()?.Plugins?.LocalNotifications;
  if (nativeNotifs?.schedule) {
    try {
      const perm = await nativeNotifs.requestPermissions?.();
      if (perm && perm.display !== "granted") return { scheduled: false, channel: "native" };
      await nativeNotifs.schedule({
        notifications: [
          {
            id: options.id,
            title: options.title,
            body: options.body,
            schedule: { at: new Date(options.fireAtMs) },
          },
        ],
      });
      triggerHaptic("success");
      return { scheduled: true, channel: "native" };
    } catch {
      return { scheduled: false, channel: "native" };
    }
  }

  if ("Notification" in window) {
    try {
      const permission =
        Notification.permission === "granted"
          ? "granted"
          : await Notification.requestPermission();
      if (permission !== "granted") return { scheduled: false, channel: "web" };
      const existing = webReminderTimers.get(options.id);
      if (existing) window.clearTimeout(existing);
      const timerId = window.setTimeout(() => {
        webReminderTimers.delete(options.id);
        try {
          new Notification(options.title, {
            body: options.body,
            icon: "/icons/icon-192.png",
          });
        } catch {
          // Ignoruj ograniczenia przeglądarki
        }
      }, delayMs);
      webReminderTimers.set(options.id, timerId);
      triggerHaptic("success");
      return { scheduled: true, channel: "web" };
    } catch {
      return { scheduled: false, channel: "web" };
    }
  }

  return { scheduled: false, channel: "unsupported" };
}

export async function cancelDepartureReminder(id: number): Promise<void> {
  const existing = webReminderTimers.get(id);
  if (existing) {
    window.clearTimeout(existing);
    webReminderTimers.delete(id);
  }
  const nativeNotifs = getCapacitor()?.Plugins?.LocalNotifications;
  if (nativeNotifs?.cancel) {
    await nativeNotifs.cancel({ notifications: [{ id }] }).catch(() => undefined);
  }
}

/**
 * Most dla iOS Live Activities (Dynamic Island / ekran blokady — ActivityKit)
 * oraz Android Ongoing Transit Notification. Gotowy do podpięcia w projekcie Capacitor.
 */
export const liveActivityBridge = {
  async isSupported(): Promise<boolean> {
    try {
      const plugin = getCapacitor()?.Plugins?.PasazerLiveActivity;
      if (!plugin?.isSupported) return false;
      const res = await plugin.isSupported();
      return Boolean(res?.supported);
    } catch {
      return false;
    }
  },
  async start(payload: LiveActivityTransitPayload): Promise<string | null> {
    try {
      const plugin = getCapacitor()?.Plugins?.PasazerLiveActivity;
      if (!plugin?.start) return null;
      const res = await plugin.start(payload);
      return res?.activityId ?? null;
    } catch {
      return null;
    }
  },
  async update(activityId: string, payload: LiveActivityTransitPayload): Promise<void> {
    try {
      await getCapacitor()?.Plugins?.PasazerLiveActivity?.update?.({ ...payload, activityId });
    } catch {
      // Ignoruj, gdy brak wtyczki natywnej
    }
  },
  async end(activityId: string): Promise<void> {
    try {
      await getCapacitor()?.Plugins?.PasazerLiveActivity?.end?.({ activityId });
    } catch {
      // Ignoruj, gdy brak wtyczki natywnej
    }
  },
};
