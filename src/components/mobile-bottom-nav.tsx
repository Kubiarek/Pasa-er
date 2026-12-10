"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Compass, Map as MapIcon, Star } from "lucide-react";

export function MobileBottomNav() {
  const pathname = usePathname();

  const isPlanner = pathname === "/" || pathname === "/plan";
  const isLive = pathname.startsWith("/na-zywo") || pathname.startsWith("/pojazd");
  const isFavorites = pathname.startsWith("/ulubione");

  return (
    <nav
      aria-label="Nawigacja mobilna"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border-subtle)] bg-[var(--bg-nav)] px-2 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))] backdrop-blur-md md:hidden"
    >
      <div className="mx-auto grid max-w-md grid-cols-3 gap-1">
        <Link
          href="/"
          className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold transition ${
            isPlanner
              ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Compass className="size-4.5" strokeWidth={1.85} />
          <span>Planer</span>
        </Link>

        <Link
          href="/na-zywo"
          className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold transition ${
            isLive
              ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          <MapIcon className="size-4.5" strokeWidth={1.85} />
          <span>Na żywo</span>
        </Link>

        <Link
          href="/ulubione"
          className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold transition ${
            isFavorites
              ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Star className="size-4.5" strokeWidth={1.85} />
          <span>Ulubione</span>
        </Link>
      </div>
    </nav>
  );
}
