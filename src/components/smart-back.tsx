"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

type NavEntry = {
  group: string;
  url: string;
  label: string;
};

const STORAGE_KEY = "pasazer-nav-stack-v1";
const MAX_STACK = 12;

function classifyPath(pathname: string): { group: string; label: string } {
  if (pathname === "/" || pathname === "/plan") {
    return { group: "planner", label: "planera" };
  }
  if (pathname.startsWith("/na-zywo")) {
    return { group: "live", label: "mapy na żywo" };
  }
  if (pathname.startsWith("/ulubione")) {
    return { group: "favorites", label: "ulubionych" };
  }
  if (pathname.startsWith("/linia/")) {
    const line = decodeURIComponent(pathname.slice("/linia/".length).split("/")[0] ?? "");
    return { group: `line:${line.toUpperCase()}`, label: line ? `linii ${line}` : "linii" };
  }
  if (pathname.startsWith("/przystanek/")) {
    return { group: "stop", label: "przystanku" };
  }
  if (pathname.startsWith("/pojazd/")) {
    return { group: "vehicle", label: "pojazdu" };
  }
  return { group: pathname, label: "poprzedniej strony" };
}

function readStack(): NavEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (item): item is NavEntry =>
        Boolean(item) && typeof item.group === "string" && typeof item.url === "string" && typeof item.label === "string",
    );
  } catch {
    return [];
  }
}

function writeStack(stack: NavEntry[]) {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(stack.slice(-MAX_STACK)));
  } catch {
    // Ignoruj prywatny tryb bez sessionStorage
  }
}

/**
 * Aktualizuje URL aktywnego wpisu planera (gdy `JourneyPlanner` robi `history.replaceState` z `?from=...&to=...`),
 * dzięki czemu przycisk „← Wróć do planera” zawsze wraca dokładnie do ostatnio wyszukanej trasy!
 */
export function updatePlannerTrail(nextUrl: string) {
  const stack = readStack();
  if (stack.length > 0 && stack[stack.length - 1].group === "planner") {
    stack[stack.length - 1] = { group: "planner", url: nextUrl, label: "planera" };
  } else {
    stack.push({ group: "planner", url: nextUrl, label: "planera" });
  }
  writeStack(stack);
}

/**
 * Lekki tracker montowany raz w `layout.tsx`.
 * Kolejne kliknięcia w ramach tej samej grupy (np. 5 stanowisk Placu Rodła pod rząd)
 * nadpisują tylko wierzchołek stosu zamiast zaśmiecać historię cofania!
 */
export function NavigationTracker() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname) return;
    const fullUrl = `${pathname}${window.location.search || ""}`;
    const { group, label } = classifyPath(pathname);
    const stack = readStack();
    const top = stack[stack.length - 1];

    if (top && top.group === group) {
      stack[stack.length - 1] = { group, url: fullUrl, label };
    } else {
      // Jeśli cofamy się dokładnie do poprzedniego wpisu (np. kliknięto wstecz w przeglądarce), skróć stos zamiast duplikować
      const prev = stack[stack.length - 2];
      if (prev && prev.group === group) {
        stack.pop();
        stack[stack.length - 1] = { group, url: fullUrl, label };
      } else {
        stack.push({ group, url: fullUrl, label });
      }
    }
    writeStack(stack);
  }, [pathname]);

  return null;
}

/**
 * Inteligentny przycisk „← Wróć” działający spójnie na komputerze i w aplikacji mobilnej/PWA:
 * - Zawsze pokazuje dokąd wrócisz (np. „← Wróć do planera”, „← Wróć do linii 5”).
 * - Pomija wielokrotne przełączanie stanowisk tego samego przystanku.
 * - Gdy strona została otwarta bezpośrednio z linku, bezpiecznie wraca do Planera (`/`).
 */
export function SmartBackButton({
  fallbackHref = "/",
  fallbackLabel = "planera",
  className = "",
}: {
  fallbackHref?: string;
  fallbackLabel?: string;
  className?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [target, setTarget] = useState<{ url: string; label: string }>({
    url: fallbackHref,
    label: fallbackLabel,
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const stack = readStack();
      const currentGroup = classifyPath(pathname ?? "").group;
      // Szukaj ostatniego wpisu należącego do INNEJ sekcji niż bieżąca
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i].group !== currentGroup) {
          setTarget({ url: stack[i].url, label: stack[i].label });
          return;
        }
      }
      setTarget({ url: fallbackHref, label: fallbackLabel });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fallbackHref, fallbackLabel, pathname]);

  const handleBack = () => {
    const stack = readStack();
    const currentGroup = classifyPath(pathname ?? "").group;
    while (stack.length > 0 && stack[stack.length - 1].group === currentGroup) {
      stack.pop();
    }
    writeStack(stack);
    const dest = stack[stack.length - 1]?.url ?? target.url;
    router.push(dest);
  };

  return (
    <button
      type="button"
      onClick={handleBack}
      className={`inline-flex items-center gap-1.5 rounded-full border border-[#d6e0da] bg-white px-3.5 py-1.5 text-xs font-bold text-[#253a32] shadow-2xs transition hover:border-[#29725a] hover:bg-[#edf6f1] hover:text-[#14211d] ${className}`}
    >
      <span aria-hidden="true" className="text-sm leading-none">
        ←
      </span>
      <span>Wróć do {target.label}</span>
    </button>
  );
}
