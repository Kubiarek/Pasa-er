"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";

type NavEntry = {
  group: string;
  url: string;
  label: string;
};

const STORAGE_KEY = "pasazer-nav-stack-v1";
const MAX_STACK = 12;

function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function classifyPath(pathname: string): { group: string; label: string } {
  if (pathname === "/" || pathname === "/plan") {
    return { group: "planner", label: "planera" };
  }
  if (pathname.startsWith("/pociagi")) {
    return { group: "rail", label: "pociągów" };
  }
  if (pathname.startsWith("/zaplanowane")) {
    return { group: "planned", label: "podróży" };
  }
  if (pathname.startsWith("/na-zywo")) {
    return { group: "live", label: "mapy na żywo" };
  }
  if (pathname.startsWith("/ulubione")) {
    return { group: "favorites", label: "zapisanych" };
  }
  if (pathname.startsWith("/linia/")) {
    const line = safeDecodeSegment(pathname.slice("/linia/".length).split("/")[0] ?? "");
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

export function updatePlannerTrail(nextUrl: string) {
  const stack = readStack();
  if (stack.length > 0 && stack[stack.length - 1].group === "planner") {
    stack[stack.length - 1] = { group: "planner", url: nextUrl, label: "planera" };
  } else {
    stack.push({ group: "planner", url: nextUrl, label: "planera" });
  }
  writeStack(stack);
}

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
      className={`inline-flex items-center gap-1.5 rounded-xl border border-(--border-subtle) bg-(--bg-card) px-3 py-1.5 text-xs font-semibold text-(--text-secondary) transition hover:border-(--border-strong) hover:text-foreground ${className}`}
    >
      <ArrowLeft className="size-3.5" strokeWidth={2} />
      <span>Wróć do {target.label}</span>
    </button>
  );
}
