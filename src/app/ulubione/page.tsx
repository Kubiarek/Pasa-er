import { Star } from "lucide-react";

import { SiteHeader } from "@/components/site-header";
import { FavoritesManager } from "./favorites-manager";

export default function FavoritesPage() {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-app)] text-[var(--text-primary)]">
      <SiteHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 px-3 pb-24 pt-4 sm:px-6 sm:pt-6 lg:px-8">
        <div className="mb-4 flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)]">
            <Star className="size-4" strokeWidth={2} />
          </span>
          <div>
            <h1 className="text-xl font-bold tracking-[-0.03em] text-[var(--text-primary)] sm:text-2xl">
              Ulubione miejsca i przystanki
            </h1>
            <p className="text-xs text-[var(--text-secondary)]">
              Skróty 1-klik z GPS na ekranie głównym oraz tablica odjazdów na żywo.
            </p>
          </div>
        </div>
        <FavoritesManager />
      </main>
    </div>
  );
}
