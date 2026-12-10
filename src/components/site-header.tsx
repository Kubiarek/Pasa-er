"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bell,
  Compass,
  ExternalLink,
  Info,
  Map as MapIcon,
  MapPin,
  Moon,
  Search,
  Star,
  Sun,
  TramFront,
  X,
} from "lucide-react";

type QuickResult = { type: "line" | "stop"; label: string; detail: string; href: string };

type AlertItem = {
  id: string;
  header: string;
  description: string;
  effectLabel: string;
  severity: "high" | "medium" | "info";
  url: string | null;
};

export function SiteHeader() {
  const pathname = usePathname();
  const router = useRouter();

  // Theme state (default Dark Mode)
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  // Search overlay state
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<QuickResult[]>([]);
  const [loadingSearch, setLoadingSearch] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Alerts bell drawer state
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      const isLight = document.documentElement.classList.contains("light");
      setTheme(isLight ? "light" : "dark");
    }, 0);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    let active = true;
    async function loadAlerts() {
      try {
        const res = await fetch("/api/zditm/alerts");
        if (!res.ok) return;
        const payload = (await res.json()) as { alerts: AlertItem[] };
        if (active) setAlerts(payload.alerts ?? []);
      } catch {
        // Nie blokuj nagłówka przy braku sieci
      }
    }
    void loadAlerts();
    const timer = window.setInterval(() => void loadAlerts(), 90_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  // Skrót klawiszowy Ctrl/Cmd+K otwiera szybkie wyszukiwanie linii i tablic
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setAlertsOpen(false);
        setSearchOpen(true);
      } else if (event.key === "Escape") {
        setSearchOpen(false);
        setAlertsOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (searchOpen) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [searchOpen]);

  const normalizedQuery = query.trim();

  useEffect(() => {
    if (!searchOpen || normalizedQuery.length < 1) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoadingSearch(true);
      try {
        const response = await fetch(`/api/zditm/search?q=${encodeURIComponent(normalizedQuery)}`, {
          signal: controller.signal,
        });
        if (response.ok) {
          const payload = (await response.json()) as { results: QuickResult[] };
          if (!controller.signal.aborted) {
            setResults(payload.results ?? []);
            setActiveIdx(0);
          }
        }
      } catch {
        // Ignoruj anulowane zapytania
      } finally {
        if (!controller.signal.aborted) setLoadingSearch(false);
      }
    }, 160);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [normalizedQuery, searchOpen]);

  const toggleTheme = () => {
    const next: "dark" | "light" = theme === "dark" ? "light" : "dark";
    setTheme(next);
    const root = document.documentElement;
    if (next === "light") {
      root.classList.remove("dark");
      root.classList.add("light");
    } else {
      root.classList.remove("light");
      root.classList.add("dark");
    }
    try {
      localStorage.setItem("pasazer-theme", next);
    } catch {
      // Ignoruj tryb prywatny
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute("content", next === "light" ? "#F4F5F7" : "#0B0D10");
  };

  const isPlanner = pathname === "/" || pathname === "/plan";
  const isLive = pathname.startsWith("/na-zywo") || pathname.startsWith("/pojazd");
  const isFavorites = pathname.startsWith("/ulubione");
  const hasHighAlert = alerts.some((a) => a.severity === "high");

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-[var(--border-subtle)] bg-[var(--bg-header)] pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex h-13 max-w-5xl items-center justify-between gap-3 px-4 sm:h-14 sm:px-6 lg:px-8">
          <div className="flex items-center gap-5">
            <Link
              className="flex items-center gap-2 text-lg font-bold tracking-tight text-[var(--text-primary)]"
              href="/"
            >
              <span>
                pasażer<span className="text-[var(--accent)]">.</span>
              </span>
              <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Szczecin
              </span>
            </Link>

            <nav
              className="hidden items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-0.5 text-xs font-semibold md:flex"
              aria-label="Nawigacja główna"
            >
              <Link
                href="/"
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  isPlanner
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Compass className="size-3.5" strokeWidth={1.9} />
                <span>Planer</span>
              </Link>
              <Link
                href="/na-zywo"
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  isLive
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <MapIcon className="size-3.5" strokeWidth={1.9} />
                <span>Na żywo</span>
              </Link>
              <Link
                href="/ulubione"
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  isFavorites
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Star className="size-3.5" strokeWidth={1.9} />
                <span>Ulubione</span>
              </Link>
            </nav>
          </div>

          {/* Kompaktowe narzędzia nagłówka: Lupa (linie/tablice), Dzwonek (alerty ZDiTM), Motyw */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setAlertsOpen(false);
                setSearchOpen(true);
              }}
              aria-label="Szukaj linii lub tablicy przystanku"
              title="Szukaj linii lub przystanku (Ctrl+K)"
              className="inline-flex h-9 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] sm:px-3"
            >
              <Search className="size-4" strokeWidth={1.9} />
              <span className="hidden sm:inline">Linia / przystanek</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSearchOpen(false);
                setAlertsOpen((prev) => !prev);
              }}
              aria-label={`Komunikaty ZDiTM (${alerts.length})`}
              title="Komunikaty o utrudnieniach ZDiTM"
              className={`relative inline-flex size-9 items-center justify-center rounded-xl border transition ${
                alertsOpen
                  ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Bell className="size-4" strokeWidth={1.9} />
              {alerts.length > 0 && (
                <span
                  className={`absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white tabular-nums ${
                    hasHighAlert ? "bg-[#DC2626]" : "bg-[#D97706]"
                  }`}
                >
                  {alerts.length > 9 ? "9+" : alerts.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? "Przełącz na jasny motyw" : "Przełącz na ciemny motyw"}
              title={theme === "dark" ? "Jasny motyw" : "Ciemny motyw"}
              className="inline-flex size-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              {theme === "dark" ? (
                <Sun className="size-4" strokeWidth={1.9} />
              ) : (
                <Moon className="size-4" strokeWidth={1.9} />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Modal szybkiego wyszukiwania linii i tablic przystankowych */}
      {searchOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Szukaj linii lub przystanku"
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 px-3 pt-16 backdrop-blur-xs sm:pt-24"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSearchOpen(false);
          }}
        >
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-2xl">
            <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-3.5 py-3">
              <Search className="size-4 shrink-0 text-[var(--accent)]" strokeWidth={2} />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(event) => {
                  const next = event.target.value;
                  setQuery(next);
                  if (!next.trim()) {
                    setResults([]);
                    setLoadingSearch(false);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown" && results.length > 0) {
                    event.preventDefault();
                    setActiveIdx((prev) => (prev + 1) % results.length);
                  } else if (event.key === "ArrowUp" && results.length > 0) {
                    event.preventDefault();
                    setActiveIdx((prev) => (prev - 1 + results.length) % results.length);
                  } else if (event.key === "Enter" && results.length > 0) {
                    event.preventDefault();
                    const chosen = results[activeIdx] ?? results[0];
                    if (chosen) {
                      setSearchOpen(false);
                      setQuery("");
                      router.push(chosen.href);
                    }
                  }
                }}
                placeholder="Numer linii (np. 8, B, 532) lub nazwa przystanku…"
                id="header-quick-search"
                name="header-quick-search"
                autoComplete="off"
                className="min-w-0 flex-1 bg-transparent text-base text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] sm:text-sm"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setResults([]);
                  }}
                  aria-label="Wyczyść"
                  className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <X className="size-4" strokeWidth={2} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Zamknij wyszukiwanie"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                ESC
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto p-1.5">
              {!normalizedQuery ? (
                <p className="px-3 py-5 text-center text-xs text-[var(--text-secondary)]">
                  Wpisz numer linii (np. <strong className="text-[var(--text-primary)]">B</strong>,{" "}
                  <strong className="text-[var(--text-primary)]">7</strong>) albo nazwę przystanku / kod słupka (np.{" "}
                  <strong className="text-[var(--text-primary)]">11532</strong>).
                </p>
              ) : loadingSearch && results.length === 0 ? (
                <p className="px-3 py-4 text-xs text-[var(--text-secondary)]">Szukam…</p>
              ) : results.length === 0 ? (
                <p className="px-3 py-4 text-xs text-[var(--text-secondary)]">
                  Brak wyników dla „{normalizedQuery}”.
                </p>
              ) : (
                results.map((result, idx) => (
                  <Link
                    key={`${result.type}-${result.href}`}
                    href={result.href}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => {
                      setSearchOpen(false);
                      setQuery("");
                    }}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2.5 transition ${
                      idx === activeIdx ? "bg-[var(--bg-elevated)]" : "hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <span
                      className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${
                        result.type === "line"
                          ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                          : "bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {result.type === "line" ? (
                        <TramFront className="size-4" strokeWidth={1.9} />
                      ) : (
                        <MapPin className="size-4" strokeWidth={1.9} />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-[var(--text-primary)]">
                        {result.label}
                      </span>
                      {result.detail && (
                        <span className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]">
                          {result.detail}
                        </span>
                      )}
                    </span>
                  </Link>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Drawer / modal komunikatów ZDiTM pod dzwonkiem w nagłówku */}
      {alertsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Komunikaty o utrudnieniach ZDiTM"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-xs sm:items-start sm:justify-end sm:p-4 sm:pt-16"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setAlertsOpen(false);
          }}
        >
          <div className="flex max-h-[82dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-2xl sm:rounded-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3">
              <div className="flex items-center gap-2">
                <Bell className="size-4 text-[var(--warn-text)]" strokeWidth={1.9} />
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  Komunikaty ZDiTM ({alerts.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAlertsOpen(false)}
                aria-label="Zamknij komunikaty"
                className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="size-4" strokeWidth={2} />
              </button>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {alerts.length === 0 ? (
                <p className="py-8 text-center text-xs text-[var(--text-secondary)]">
                  Brak aktywnych komunikatów o utrudnieniach w sieci ZDiTM Szczecin.
                </p>
              ) : (
                alerts.map((alert) => (
                  <article
                    key={alert.id}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3"
                  >
                    <div className="flex items-center gap-2">
                      {alert.severity === "high" ? (
                        <AlertTriangle className="size-3.5 shrink-0 text-[var(--danger-text)]" strokeWidth={2} />
                      ) : (
                        <Info className="size-3.5 shrink-0 text-[var(--warn-text)]" strokeWidth={2} />
                      )}
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                          alert.severity === "high"
                            ? "bg-[var(--danger-soft)] text-[var(--danger-text)]"
                            : "bg-[var(--warn-soft)] text-[var(--warn-text)]"
                        }`}
                      >
                        {alert.effectLabel}
                      </span>
                    </div>
                    <h3 className="mt-1.5 text-xs font-semibold leading-5 text-[var(--text-primary)]">
                      {alert.header}
                    </h3>
                    {alert.description && (
                      <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">{alert.description}</p>
                    )}
                    {alert.url && (
                      <a
                        href={alert.url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-text)] hover:underline"
                      >
                        <span>Czytaj na zditm.szczecin.pl</span>
                        <ExternalLink className="size-3" strokeWidth={2} />
                      </a>
                    )}
                  </article>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
