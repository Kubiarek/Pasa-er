import type { Metadata } from "next";

import { SiteHeader } from "@/components/site-header";
import { FavoritesManager } from "./favorites-manager";

export const metadata: Metadata = {
  title: "Zapisane trasy i alarmy — Pasażer Szczecin",
  description: "Twoje szybkie trasy z własną nazwą, ikoną i kolorem, alarmy przejazdów oraz przypięte miejsca.",
};

export default function FavoritesPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-3.5 pb-12 pt-4 sm:px-6 lg:px-8">
        <FavoritesManager />
      </main>
    </div>
  );
}
