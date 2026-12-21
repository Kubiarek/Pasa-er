import type { Metadata } from "next";

import { SiteHeader } from "@/components/site-header";
import { SmartBackButton } from "@/components/smart-back";
import { VehiclePanel } from "./vehicle-panel";

export async function generateMetadata({ params }: { params: Promise<{ vehicleId: string }> }): Promise<Metadata> {
  const { vehicleId } = await params;
  return {
    title: `Pojazd #${vehicleId} na żywo — Pasażer Szczecin`,
    description: `Aktualna pozycja GPS, opóźnienie i trasa pojazdu #${vehicleId} ZDiTM Szczecin.`,
  };
}

export default async function VehiclePage({ params }: { params: Promise<{ vehicleId: string }> }) {
  const { vehicleId } = await params;
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <main id="main-content" className="mx-auto max-w-6xl px-3 pb-24 pt-4 sm:px-6 lg:px-8">
        <SmartBackButton />
        <VehiclePanel key={vehicleId} vehicleId={vehicleId} />
      </main>
    </div>
  );
}
