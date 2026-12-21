import type { Metadata } from "next";

import { SiteHeader } from "@/components/site-header";
import { SmartBackButton } from "@/components/smart-back";
import { LiveDashboard } from "./live-dashboard";

export const metadata: Metadata = {
  title: "Pojazdy na żywo — Pasażer Szczecin",
  description: "Bieżące pozycje autobusów i tramwajów GPS ZDiTM Szczecin na mapie na żywo.",
};

export default function LivePage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <main id="main-content" className="mx-auto max-w-5xl px-3 pb-24 pt-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center gap-3">
          <SmartBackButton />
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-(--accent-text)">
            Szczecin · na żywo
          </p>
        </div>
        <h1 className="mt-2.5 text-2xl font-bold tracking-[-0.03em] text-foreground sm:text-3xl">
          Pojazdy na mapie
        </h1>
        <p className="mt-1 max-w-xl text-xs leading-5 text-(--text-secondary) sm:text-sm">
          Bieżące pozycje autobusów i tramwajów GPS ZDiTM. Odświeżanie co 10 sekund.
        </p>
        <LiveDashboard />
      </main>
    </div>
  );
}
