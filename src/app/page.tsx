import { FavoriteStopsBoard } from "@/components/favorite-stops-board";
import { SiteHeader } from "@/components/site-header";
import { JourneyPlanner } from "./plan/journey-planner";

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-app)] text-[var(--text-primary)]">
      <SiteHeader />

      <main className="mx-auto w-full max-w-5xl flex-1 px-3.5 pb-10 pt-3 sm:px-6 sm:pt-5 lg:px-8">
        <JourneyPlanner />
        <FavoriteStopsBoard />
      </main>

      <footer className="border-t border-[var(--border-subtle)] px-4 py-5 text-[11px] text-[var(--text-muted)] sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-5xl flex-col justify-between gap-1.5 sm:flex-row">
          <p>Pasażer · Szczecin (ZDiTM API v2 &amp; GTFS-Realtime)</p>
          <p>Dane: ZDiTM Szczecin (CC0) · OpenStreetMap / Photon</p>
        </div>
      </footer>
    </div>
  );
}
