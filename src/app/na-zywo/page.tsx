import { SiteHeader } from "@/components/site-header";
import { SmartBackButton } from "@/components/smart-back";
import { LiveDashboard } from "./live-dashboard";

export default function LivePage() {
  return (
    <div className="min-h-screen bg-[#f7f8f6] text-[#14211d]">
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-4 pb-20 pt-5 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center gap-3">
          <SmartBackButton />
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#29725a]">Szczecin · na żywo</p>
        </div>
        <h1 className="mt-3 text-3xl font-bold tracking-[-0.04em] sm:text-4xl">Sprawdź, co jedzie.</h1>
        <p className="mt-2 max-w-xl text-sm leading-6 text-[#52615b]">
          Bieżące pozycje autobusów i tramwajów GPS ZDiTM. Odświeżanie automatyczne co 10 sekund.
        </p>
        <LiveDashboard />
      </main>
    </div>
  );
}
