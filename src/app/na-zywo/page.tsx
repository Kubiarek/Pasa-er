import Link from "next/link";

import { LiveVehicles } from "./live-vehicles";
import { LiveMap } from "./live-map";

export default function LivePage() {
  return (
    <main className="min-h-screen bg-[#f7f8f6] text-[#14211d]">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6 lg:px-8">
        <Link className="text-xl font-semibold tracking-tight" href="/">pasażer<span className="text-[#29725a]">.</span></Link>
        <Link className="text-sm font-semibold text-[#29725a]" href="/">← Wróć na stronę główną</Link>
      </header>
      <main className="mx-auto max-w-4xl px-6 pb-20 pt-10 lg:px-8">
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-[#29725a]">Szczecin · na żywo</p>
        <h1 className="mt-4 text-5xl font-semibold tracking-[-0.05em]">Sprawdź, co jedzie.</h1>
        <p className="mt-4 max-w-xl text-lg leading-8 text-[#52615b]">To jest widok bieżących autobusów i tramwajów. Informacje odświeżają się automatycznie co 10 sekund.</p>
        <LiveMap />
        <LiveVehicles />
      </main>
    </main>
  );
}
