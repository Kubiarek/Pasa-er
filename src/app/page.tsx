import Link from "next/link";

import { FavoriteStopsBoard } from "@/components/favorite-stops-board";
import { SiteHeader } from "@/components/site-header";
import { JourneyPlanner } from "./plan/journey-planner";

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <SiteHeader />

      <main id="main-content" className="mx-auto w-full max-w-7xl flex-1 px-3.5 pb-10 pt-3 sm:px-6 sm:pt-4 lg:px-8">
        <JourneyPlanner />
        <FavoriteStopsBoard />
      </main>

      <footer className="border-t border-(--border-subtle) px-4 py-5 text-[11px] text-(--text-muted) sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-1.5 sm:flex-row sm:items-center">
          <p>Pasażer · Szczecin (nieoficjalna aplikacja · dane otwarte ZDiTM CC0 &amp; PKP PLK)</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>© OpenStreetMap · Photon</span>
            <a
              href="https://github.com/Kubiarek/Pasa-er/issues"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-(--text-secondary) hover:text-foreground hover:underline"
            >
              Zgłoś błąd
            </a>
            <Link href="/polityka-prywatnosci" className="font-semibold text-(--text-secondary) hover:text-foreground hover:underline">
              Polityka prywatności
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
