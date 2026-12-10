"use client";

import { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";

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

    let alreadyDismissed = false;
    try {
      alreadyDismissed = localStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      alreadyDismissed = true;
    }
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
      try {
        setDismissed(localStorage.getItem(DISMISS_KEY) === "1");
      } catch {
        setDismissed(false);
      }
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
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Tryb prywatny / brak zapisu localStorage
    }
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
    <div className="fixed right-3 bottom-20 left-3 z-30 mx-auto max-w-md rounded-2xl border border-(--border-strong) bg-(--bg-card) px-4 py-3 text-foreground shadow-2xl md:bottom-5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-bold text-(--accent-text)">Dodaj Pasażera do ekranu</p>
          {deferredPrompt ? (
            <p className="mt-0.5 text-xs text-(--text-secondary)">
              Szybki start z ikony na ekranie głównym, jak natywna aplikacja.
            </p>
          ) : (
            <p className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-(--text-secondary)">
              <span>W Safari kliknij</span>
              <Share className="inline size-3.5 text-foreground" strokeWidth={2} />
              <strong className="text-foreground">Udostępnij</strong>
              <span>→</span>
              <strong className="text-foreground">Dodaj do ekranu początkowego</strong>.
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {deferredPrompt && (
            <button
              type="button"
              onClick={() => void installApp()}
              className="inline-flex items-center gap-1 rounded-xl bg-(--accent) px-3 py-1.5 text-xs font-bold text-white transition hover:bg-(--accent-hover)"
            >
              <Download className="size-3.5" strokeWidth={2} />
              <span>Instaluj</span>
            </button>
          )}
          <button
            type="button"
            aria-label="Zamknij podpowiedź instalacji"
            onClick={dismiss}
            className="rounded-lg p-1.5 text-(--text-secondary) hover:bg-(--bg-hover) hover:text-foreground"
          >
            <X className="size-4" strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  );
}
