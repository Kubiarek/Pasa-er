import type { Metadata } from "next";

import { SiteHeader } from "@/components/site-header";
import { RailHub } from "./rail-hub";

export const metadata: Metadata = {
  title: "Pociągi (Polregio · SKM · PKP IC) — Pasażer Szczecin",
  description:
    "Wyszukiwarka pociągów, tablice dworców z peronami i torami oraz mapa sieci kolejowej woj. zachodniopomorskiego.",
};

export default function TrainsPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <main id="main-content" className="mx-auto max-w-7xl px-3.5 pb-12 pt-4 sm:px-6 lg:px-8">
        <RailHub />
      </main>
    </div>
  );
}
