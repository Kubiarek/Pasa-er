import { SiteHeader } from "@/components/site-header";
import { SmartBackButton } from "@/components/smart-back";
import { DeparturesPanel } from "./departures-panel";

export default async function StopPage({
  params,
  searchParams,
}: {
  params: Promise<{ stopId: string }>;
  searchParams: Promise<{ scope?: string }>;
}) {
  const [{ stopId }, sp] = await Promise.all([params, searchParams]);
  const initialScope = sp?.scope === "all" ? "all" : "single";
  return (
    <div className="min-h-screen bg-[#f7f8f6] text-[#14211d]">
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 pb-20 pt-5 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center gap-3">
          <SmartBackButton />
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#29725a]">Szczecin · przystanek</p>
        </div>
        <DeparturesPanel stopId={stopId} initialScope={initialScope} />
      </main>
    </div>
  );
}
