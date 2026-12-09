"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type QuickResult = { type: "line" | "stop"; label: string; detail: string; href: string };

export function SiteHeader() {
  const pathname = usePathname();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<QuickResult[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const normalizedQuery = query.trim();

  useEffect(() => {
    if (normalizedQuery.length < 1) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/zditm/search?q=${encodeURIComponent(normalizedQuery)}`, {
          signal: controller.signal,
        });
        if (response.ok) {
          setResults(((await response.json()) as { results: QuickResult[] }).results);
        }
      } catch {
        // Ignoruj przerwane żądania
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 180);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [normalizedQuery]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  const isPlanner = pathname === "/" || pathname === "/plan";
  const isLive = pathname.startsWith("/na-zywo");

  return (
    <header className="sticky top-0 z-40 border-b border-[#e2e8e4] bg-[#f7f8f6]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:px-8">
        <div className="flex items-center gap-4 sm:gap-6">
          <Link className="flex items-center gap-2 text-xl font-bold tracking-tight text-[#14211d]" href="/">
            <span>
              pasażer<span className="text-[#29725a]">.</span>
            </span>
            <span className="rounded-full bg-[#e6f2ec] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[#205a47]">
              Szczecin
            </span>
          </Link>

          <nav
            className="hidden items-center gap-1 rounded-full bg-[#eaefec] p-1 text-sm font-semibold md:flex"
            aria-label="Nawigacja główna"
          >
            <Link
              href="/"
              className={`rounded-full px-3.5 py-1.5 transition ${
                isPlanner ? "bg-white text-[#14211d] shadow-xs" : "text-[#52615b] hover:text-[#14211d]"
              }`}
            >
              Planer
            </Link>
            <Link
              href="/na-zywo"
              className={`rounded-full px-3.5 py-1.5 transition ${
                isLive ? "bg-white text-[#14211d] shadow-xs" : "text-[#52615b] hover:text-[#14211d]"
              }`}
            >
              Mapa na żywo
            </Link>
          </nav>
        </div>

        <div className="relative w-full sm:w-64 md:w-72" ref={containerRef}>
          <label className="sr-only" htmlFor="header-quick-search">
            Szybkie wyszukiwanie linii lub przystanku
          </label>
          <div className="flex items-center rounded-xl border border-[#d4ddd8] bg-white px-3 py-2 text-sm shadow-2xs transition focus-within:border-[#29725a] focus-within:ring-2 focus-within:ring-[#29725a]/15">
            <span className="mr-2 text-[#29725a]" aria-hidden="true">
              ⌕
            </span>
            <input
              id="header-quick-search"
              className="min-w-0 flex-1 bg-transparent text-sm text-[#14211d] outline-none placeholder:text-[#78847f]"
              value={query}
              onFocus={() => setOpen(true)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setOpen(false);
              }}
              onChange={(event) => {
                setQuery(event.target.value);
                setOpen(true);
                if (!event.target.value.trim()) {
                  setResults([]);
                  setLoading(false);
                }
              }}
              placeholder="Szukaj linii (np. 8, 75) lub słupka…"
              autoComplete="off"
            />
            {query && (
              <button
                type="button"
                aria-label="Wyczyść"
                onClick={() => {
                  setQuery("");
                  setResults([]);
                  setOpen(false);
                }}
                className="ml-1 text-xs text-[#78847f] hover:text-[#14211d]"
              >
                ✕
              </button>
            )}
          </div>

          {open && normalizedQuery.length >= 1 && (
            <div className="absolute right-0 left-0 z-50 mt-1.5 max-h-80 overflow-y-auto rounded-2xl border border-[#dce3de] bg-white p-1.5 shadow-[0_18px_45px_rgba(20,33,29,0.16)]">
              {loading && results.length === 0 && (
                <p className="px-3 py-3 text-xs text-[#65736c]">Szukam…</p>
              )}
              {!loading && results.length === 0 && (
                <p className="px-3 py-3 text-xs text-[#65736c]">Brak wyników dla „{normalizedQuery}”.</p>
              )}
              {results.map((result) => (
                <Link
                  key={`${result.type}-${result.href}`}
                  href={result.href}
                  onClick={() => {
                    setOpen(false);
                    setQuery("");
                  }}
                  className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-sm transition hover:bg-[#edf5f0]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                        result.type === "line" ? "bg-[#dff0e8] text-[#205a47]" : "bg-[#eef1ef] text-[#52615b]"
                      }`}
                    >
                      {result.type === "line" ? "LINIA" : "STOP"}
                    </span>
                    <span className="truncate font-semibold text-[#14211d]">{result.label}</span>
                  </span>
                  <span className="shrink-0 text-xs text-[#65736c]">{result.detail}</span>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
