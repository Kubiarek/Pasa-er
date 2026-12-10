"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function MobileBottomNav() {
  const pathname = usePathname();

  const isPlanner = pathname === "/" || pathname === "/plan";
  const isLive = pathname.startsWith("/na-zywo") || pathname.startsWith("/pojazd");
  const isFavorites = pathname.startsWith("/ulubione");

  return (
    <nav
      aria-label="Nawigacja mobilna"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[#dde5e0] bg-white/95 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-md md:hidden"
    >
      <div className="mx-auto grid max-w-md grid-cols-3 gap-1">
        <Link
          href="/"
          className={`flex min-h-[48px] flex-col items-center justify-center rounded-xl text-[11px] font-bold transition ${
            isPlanner ? "bg-[#ebf5f0] text-[#1f5c48]" : "text-[#5b6b64]"
          }`}
        >
          <span className="text-base leading-none" aria-hidden="true">
            🧭
          </span>
          <span className="mt-1">Planer</span>
        </Link>

        <Link
          href="/na-zywo"
          className={`flex min-h-[48px] flex-col items-center justify-center rounded-xl text-[11px] font-bold transition ${
            isLive ? "bg-[#ebf5f0] text-[#1f5c48]" : "text-[#5b6b64]"
          }`}
        >
          <span className="text-base leading-none" aria-hidden="true">
            🗺️
          </span>
          <span className="mt-1">Na żywo</span>
        </Link>

        <Link
          href="/ulubione"
          className={`flex min-h-[48px] flex-col items-center justify-center rounded-xl text-[11px] font-bold transition ${
            isFavorites ? "bg-[#ebf5f0] text-[#1f5c48]" : "text-[#5b6b64]"
          }`}
        >
          <span className="text-base leading-none" aria-hidden="true">
            ★
          </span>
          <span className="mt-1">Ulubione</span>
        </Link>
      </div>
    </nav>
  );
}
