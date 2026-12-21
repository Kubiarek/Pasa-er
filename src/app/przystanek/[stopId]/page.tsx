import type { Metadata } from "next";

import { SiteHeader } from "@/components/site-header";
import { SmartBackButton } from "@/components/smart-back";
import { isRailStopId } from "@/lib/rail/config";
import { DeparturesPanel } from "./departures-panel";

export async function generateMetadata({ params }: { params: Promise<{ stopId: string }> }): Promise<Metadata> {
  const { stopId: raw } = await params;
  let stopId = raw;
  try {
    stopId = decodeURIComponent(raw);
  } catch {
    stopId = raw;
  }
  const isRail = isRailStopId(stopId);
  return {
    title: isRail ? "Tablica dworca kolejowego — Pasażer Szczecin" : `Przystanek ${stopId} — odjazdy na żywo | Pasażer Szczecin`,
    description: isRail
      ? "Aktualna tablica odjazdów pociągów Polregio, SKM i PKP Intercity z peronami i opóźnieniami PKP PLK."
      : `Najbliższe odjazdy na żywo z przystanku ${stopId} ZDiTM Szczecin oraz mapa stanowisk.`,
  };
}

export default async function StopPage({
  params,
  searchParams,
}: {
  params: Promise<{ stopId: string }>;
  searchParams: Promise<{ scope?: string }>;
}) {
  const [{ stopId: rawStopId }, sp] = await Promise.all([params, searchParams]);
  let stopId = rawStopId;
  try {
    stopId = decodeURIComponent(rawStopId);
  } catch {
    stopId = rawStopId;
  }
  const isRail = isRailStopId(stopId);
  const initialScope = sp?.scope === "all" || isRail ? "all" : "single";
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <main id="main-content" className="mx-auto max-w-6xl px-3 pb-24 pt-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center gap-3">
          <SmartBackButton />
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-(--accent-text)">
            {isRail ? "Zachodniopomorskie · stacja kolejowa" : "Szczecin · przystanek"}
          </p>
        </div>
        <DeparturesPanel stopId={stopId} initialScope={initialScope} />
      </main>
    </div>
  );
}
