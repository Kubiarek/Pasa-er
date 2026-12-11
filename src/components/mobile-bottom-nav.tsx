"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bookmark, Compass, Map as MapIcon, TrainFront } from "lucide-react";

import { triggerHaptic } from "@/lib/native-bridge";

export function MobileBottomNav() {
  const pathname = usePathname();

  const isPlanner = pathname === "/" || pathname === "/plan";
  const isRail = pathname.startsWith("/pociagi");
  const isLive = pathname.startsWith("/na-zywo") || pathname.startsWith("/pojazd");
  const isFavorites = pathname.startsWith("/ulubione");

  return (
    <nav
      aria-label="Nawigacja mobilna"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-(--border-subtle) bg-(--bg-nav) px-2 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))] backdrop-blur-md md:hidden"
    >
      <div className="mx-auto grid max-w-md grid-cols-4 gap-1">
        <Link
          href="/"
          onClick={() => triggerHaptic("selection")}
          className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold transition active:scale-95 ${
            isPlanner
              ? "bg-(--accent-soft) text-(--accent-text)"
              : "text-(--text-secondary) hover:text-foreground"
          }`}
        >
          <Compass className="size-4.5" strokeWidth={1.85} />
          <span>Planer</span>
        </Link>

        <Link
          href="/pociagi"
          onClick={() => triggerHaptic("selection")}
          className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold transition active:scale-95 ${
            isRail
              ? "bg-[#EA580C]/16 text-[#FB923C] light:bg-[#FFEDD5] light:text-[#C2410C]"
              : "text-(--text-secondary) hover:text-foreground"
          }`}
        >
          <TrainFront className="size-4.5" strokeWidth={1.85} />
          <span>Pociągi</span>
        </Link>

        <Link
          href="/na-zywo"
          onClick={() => triggerHaptic("selection")}
          className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold transition active:scale-95 ${
            isLive
              ? "bg-(--accent-soft) text-(--accent-text)"
              : "text-(--text-secondary) hover:text-foreground"
          }`}
        >
          <MapIcon className="size-4.5" strokeWidth={1.85} />
          <span>Na żywo</span>
        </Link>

        <Link
          href="/ulubione"
          onClick={() => triggerHaptic("selection")}
          className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold transition active:scale-95 ${
            isFavorites
              ? "bg-(--accent-soft) text-(--accent-text)"
              : "text-(--text-secondary) hover:text-foreground"
          }`}
        >
          <Bookmark className="size-4.5" strokeWidth={1.85} />
          <span>Zapisane</span>
        </Link>
      </div>
    </nav>
  );
}
