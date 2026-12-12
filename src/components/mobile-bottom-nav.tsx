"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Bookmark, CalendarClock, Compass, Map as MapIcon, TrainFront } from "lucide-react";

import { triggerHaptic } from "@/lib/native-bridge";
import { readPlannedTrips, subscribePlannedTrips } from "@/lib/trip-tracker";

export function MobileBottomNav() {
  const pathname = usePathname();
  const [plannedCount, setPlannedCount] = useState(0);

  useEffect(() => {
    const sync = () => setPlannedCount(readPlannedTrips().length);
    const t = window.setTimeout(sync, 0);
    const unsub = subscribePlannedTrips(sync);
    return () => {
      window.clearTimeout(t);
      unsub();
    };
  }, []);

  const isPlanner = pathname === "/" || pathname === "/plan";
  const isRail = pathname.startsWith("/pociagi");
  const isPlanned = pathname.startsWith("/zaplanowane");
  const isLive = pathname.startsWith("/na-zywo") || pathname.startsWith("/pojazd");
  const isFavorites = pathname.startsWith("/ulubione");

  return (
    <nav
      aria-label="Nawigacja mobilna"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-(--border-subtle) bg-(--bg-nav) px-1.5 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))] backdrop-blur-md md:hidden"
    >
      <div className="mx-auto grid max-w-md grid-cols-5 gap-0.5">
        <Link
          href="/"
          onClick={() => triggerHaptic("selection")}
          className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold transition active:scale-95 ${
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
          className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold transition active:scale-95 ${
            isRail
              ? "bg-[#EA580C]/16 text-[#FB923C] light:bg-[#FFEDD5] light:text-[#C2410C]"
              : "text-(--text-secondary) hover:text-foreground"
          }`}
        >
          <TrainFront className="size-4.5" strokeWidth={1.85} />
          <span>Pociągi</span>
        </Link>

        <Link
          href="/zaplanowane"
          onClick={() => triggerHaptic("selection")}
          className={`relative flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold transition active:scale-95 ${
            isPlanned
              ? "bg-(--accent-soft) text-(--accent-text)"
              : "text-(--text-secondary) hover:text-foreground"
          }`}
        >
          <span className="relative">
            <CalendarClock className="size-4.5" strokeWidth={1.85} />
            {plannedCount > 0 && (
              <span className="absolute -top-1 -right-2 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-(--accent) px-1 text-[9px] font-bold text-white tabular-nums">
                {plannedCount > 9 ? "9+" : plannedCount}
              </span>
            )}
          </span>
          <span>Podróże</span>
        </Link>

        <Link
          href="/na-zywo"
          onClick={() => triggerHaptic("selection")}
          className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold transition active:scale-95 ${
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
          className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold transition active:scale-95 ${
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
