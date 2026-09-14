import Link from "next/link";

import { DeparturesPanel } from "./departures-panel";

export default async function StopPage({ params }: { params: Promise<{ stopId: string }> }) {
  const { stopId } = await params;
  return (
    <main className="min-h-screen bg-[#f7f8f6] text-[#14211d]">
      <header className="mx-auto flex max-w-4xl items-center justify-between px-6 py-6 lg:px-8">
        <Link className="text-xl font-semibold tracking-tight" href="/">pasażer<span className="text-[#29725a]">.</span></Link>
        <Link className="text-sm font-semibold text-[#29725a]" href="/na-zywo">← Mapa na żywo</Link>
      </header>
      <main className="mx-auto max-w-3xl px-6 pb-20 pt-8 lg:px-8">
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-[#29725a]">Szczecin · przystanek</p>
        <DeparturesPanel stopId={stopId} />
      </main>
    </main>
  );
}
