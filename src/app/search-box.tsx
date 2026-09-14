"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type SearchResult = { type: "line" | "stop"; label: string; detail: string; href: string };

export function SearchBox() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const normalizedQuery = query.trim();
    if (normalizedQuery.length < 2) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setLoading(true); setFailed(false);
      try {
        const response = await fetch(`/api/zditm/search?q=${encodeURIComponent(normalizedQuery)}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Search request failed");
        setResults(((await response.json()) as { results: SearchResult[] }).results);
      } catch (error) {
        if ((error as Error).name !== "AbortError") { setFailed(true); setResults([]); }
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }, 220);
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [query]);

  return (
    <div className="relative">
      <label className="sr-only" htmlFor="journey-search">Wyszukaj linię lub przystanek</label>
      <div className="flex items-center rounded-2xl border border-[#cddbd3] bg-white p-1.5 shadow-sm transition focus-within:border-[#29725a] focus-within:ring-4 focus-within:ring-[#29725a]/10">
        <span className="px-3 text-lg text-[#29725a]" aria-hidden="true">⌕</span>
        <input id="journey-search" className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none placeholder:text-[#78847f]" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Linia 75, Brama Portowa, Plac Rodła…" autoComplete="off" />
        {loading && <span className="mr-3 text-xs font-medium text-[#65736c]">szukam…</span>}
      </div>
      {query.trim().length >= 2 && <div className="absolute z-20 mt-2 w-full overflow-hidden rounded-2xl border border-[#dce3de] bg-white p-2 shadow-[0_18px_45px_rgba(20,33,29,0.16)]">
        {failed && <p className="px-3 py-4 text-sm text-[#a34a31]">Nie udało się połączyć z danymi ZDiTM. Spróbuj ponownie za chwilę.</p>}
        {!failed && !loading && results.length === 0 && <p className="px-3 py-4 text-sm text-[#65736c]">Nie znaleźliśmy linii ani przystanku o tej nazwie.</p>}
        {results.map((result) => <Link key={`${result.type}-${result.href}`} href={result.href} className="flex items-center justify-between rounded-xl px-3 py-3 transition hover:bg-[#edf5f0] focus:bg-[#edf5f0] focus:outline-none">
          <span className="flex items-center gap-3"><span className={`flex h-9 w-9 items-center justify-center rounded-lg text-xs font-bold ${result.type === "line" ? "bg-[#dff0e8] text-[#205a47]" : "bg-[#eef1ef] text-[#52615b]"}`}>{result.type === "line" ? "LINIA" : "STOP"}</span><span className="font-semibold text-[#14211d]">{result.label}</span></span>
          <span className="text-sm text-[#65736c]">{result.detail} →</span>
        </Link>)}
      </div>}
      <p className="mt-3 text-xs leading-5 text-[#65736c]">Wpisz numer linii albo nazwę przystanku. Dostaniesz od razu aktualne odjazdy i trasę.</p>
    </div>
  );
}
