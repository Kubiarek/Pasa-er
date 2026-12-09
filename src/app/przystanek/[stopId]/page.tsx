import { SiteHeader } from "@/components/site-header";
import { DeparturesPanel } from "./departures-panel";

export default async function StopPage({ params }: { params: Promise<{ stopId: string }> }) {
  const { stopId } = await params;
  return (
    <div className="min-h-screen bg-[#f7f8f6] text-[#14211d]">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-4 pb-20 pt-8 sm:px-6 lg:px-8">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#29725a]">Szczecin · przystanek</p>
        <DeparturesPanel stopId={stopId} />
      </main>
    </div>
  );
}
