import type { Metadata } from "next";

import { SiteHeader } from "@/components/site-header";
import { PlannedTripsHub } from "./planned-trips-hub";

export const metadata: Metadata = {
  title: "Zaplanowane podróże — Pasażer Szczecin",
  description:
    "Twoje zaplanowane przejazdy komunikacją miejską i koleją w Szczecinie z przypomnieniami oraz ustawieniami alertów.",
};

export default function PlannedTripsPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-3.5 pb-24 pt-4 sm:px-6 md:pb-12 lg:px-8">
        <PlannedTripsHub />
      </main>
    </div>
  );
}
