import Link from "next/link";

import { AlertsBanner } from "@/components/alerts-banner";
import { FavoriteStopsBoard } from "@/components/favorite-stops-board";
import { SiteHeader } from "@/components/site-header";
import { JourneyPlanner } from "./plan/journey-planner";

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col bg-[#f7f8f6] text-[#14211d]">
      <SiteHeader />

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-12 pt-3 sm:px-6 sm:pt-8 lg:px-8">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3 sm:mb-5">
          <div>
            <h1 className="text-xl font-bold tracking-[-0.035em] text-[#14211d] sm:text-4xl">
              Dokąd jedziesz?
            </h1>
            <p className="mt-1 hidden text-xs text-[#56665f] sm:block sm:text-sm">
              Przystanek, adres lub GPS — dobieramy stanowiska, przesiadki, zatłoczenie i czasy na żywo.
            </p>
          </div>
          <Link
            href="/na-zywo"
            className="hidden items-center gap-1.5 rounded-full border border-[#d4e2da] bg-white px-3.5 py-2 text-xs font-semibold text-[#205a47] transition hover:border-[#29725a] hover:bg-[#edf6f1] md:inline-flex"
          >
            <span className="inline-block size-2 rounded-full bg-[#29725a]" />
            Podgląd pojazdów na żywo →
          </Link>
        </div>

        <AlertsBanner />
        <JourneyPlanner />
        <FavoriteStopsBoard />
      </main>

      <footer className="border-t border-[#e2e8e4] px-4 py-6 text-xs text-[#65736c] sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-5xl flex-col justify-between gap-2 sm:flex-row">
          <p>Pasażer · Szczecin (ZDiTM API v2: GPS, zatłoczenie, biletomaty, opóźnienia i utrudnienia)</p>
          <p>Dane: Zarząd Dróg i Transportu Miejskiego w Szczecinie (CC0) · OpenStreetMap</p>
        </div>
      </footer>
    </div>
  );
}
