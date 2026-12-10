"use client";

import { useEffect, useState } from "react";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const DISMISS_KEY = "pasazer-pwa-prompt-dismissed";

export function PwaRuntime() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(false);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    // Rejestracja Service Workera WYŁĄCZNIE w produkcji; w trybie dev aktywnie go wyrejestrowujemy
    // i czyścimy stary cache, żeby Turbopack nigdy nie ładował nieaktualnych chunków `(stale)`!
    if ("serviceWorker" in navigator) {
      if (process.env.NODE_ENV === "production") {
        navigator.serviceWorker.register("/sw.js").catch(() => undefined);
      } else {
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister())))
          .catch(() => undefined);
        if ("caches" in window) {
          caches
            .keys()
            .then((keys) => Promise.all(keys.filter((k) => k.startsWith("pasazer-")).map((k) => caches.delete(k))))
            .catch(() => undefined);
        }
      }
    }

    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (isStandalone) return;

    const alreadyDismissed = localStorage.getItem(DISMISS_KEY) === "1";
    const timer = window.setTimeout(() => {
      setDismissed(alreadyDismissed);
      const ua = window.navigator.userAgent;
      const isIos = /iPad|iPhone|iPod/.test(ua) && !("MSStream" in window);
      if (isIos && !alreadyDismissed) {
        setShowIosHint(true);
      }
    }, 0);

    const handleBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
      setDismissed(localStorage.getItem(DISMISS_KEY) === "1");
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
    };
  }, []);

  const dismiss = () => {
    setDismissed(true);
    setShowIosHint(false);
    setDeferredPrompt(null);
    localStorage.setItem(DISMISS_KEY, "1");
  };

  const installApp = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === "accepted") {
      dismiss();
    } else {
      setDeferredPrompt(null);
    }
  };

  if (dismissed || (!deferredPrompt && !showIosHint)) return null;

  return (
    <div className="fixed right-4 bottom-20 left-4 z-50 mx-auto max-w-md rounded-2xl border border-[#c8ddd2] bg-[#14211d] px-4 py-3 text-white shadow-[0_18px_45px_rgba(20,33,29,0.28)] md:bottom-5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-bold text-[#9de3c3]">Zainstaluj aplikację Pasażer</p>
          {deferredPrompt ? (
            <p className="mt-0.5 text-xs text-[#d2e0d9]">
              Szybki start z ikony na ekranie — działa jak natywna aplikacja na telefonie, tablecie i komputerze.
            </p>
          ) : (
            <p className="mt-0.5 text-xs text-[#d2e0d9]">
              Na iPhonie/iPadzie kliknij <strong>Udostępnij ↑</strong> → <strong>Dodaj do ekranu początkowego</strong>.
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {deferredPrompt && (
            <button
              type="button"
              onClick={() => void installApp()}
              className="rounded-xl bg-[#79c5a6] px-3 py-1.5 text-xs font-bold text-[#14211d] transition hover:bg-[#9bd6be]"
            >
              Zainstaluj
            </button>
          )}
          <button
            type="button"
            aria-label="Zamknij podpowiedź instalacji"
            onClick={dismiss}
            className="rounded-lg px-2 py-1 text-xs text-[#a9bdb4] hover:bg-white/10 hover:text-white"
          >
            ✕
          </button>
        </div>
      </div>
    </div>
  );
}
