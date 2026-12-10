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
    <div className="min-h-screen bg-[var(--bg-app)] text-[var(--text-primary)]">
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-3 pb-24 pt-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center gap-3">
          <SmartBackButton />
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--accent-text)]">
            Szczecin · przystanek
          </p>
        </div>
        <DeparturesPanel stopId={stopId} initialScope={initialScope} />
      </main>
    </div>
  );
}
