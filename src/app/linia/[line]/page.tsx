import type { Metadata } from "next";

import { SiteHeader } from "@/components/site-header";
import { SmartBackButton } from "@/components/smart-back";
import { LinePanel } from "./line-panel";

export async function generateMetadata({ params }: { params: Promise<{ line: string }> }): Promise<Metadata> {
  const { line } = await params;
  const decoded = decodeURIComponent(line);
  return {
    title: `Linia ${decoded} — rozkład i mapa | Pasażer Szczecin`,
    description: `Aktualny rozkład jazdy, trasa na mapie i pojazdy GPS na żywo linii ${decoded} ZDiTM Szczecin.`,
  };
}

export default async function LinePage({ params }: { params: Promise<{ line: string }> }) {
  const { line } = await params;
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <main id="main-content" className="mx-auto max-w-6xl px-3 pb-24 pt-4 sm:px-6 lg:px-8">
        <SmartBackButton />
        <LinePanel key={line} line={decodeURIComponent(line)} />
      </main>
    </div>
  );
}
