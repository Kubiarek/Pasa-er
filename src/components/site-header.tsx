"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bell,
  Bookmark,
  CalendarClock,
  ChevronDown,
  Compass,
  ExternalLink,
  Info,
  Map as MapIcon,
  MapPin,
  Moon,
  Search,
  Sun,
  TrainFront,
  TramFront,
  X,
} from "lucide-react";

import { ActiveTripBanner } from "@/components/active-trip-banner";
import { CrossfadeIcon } from "@/components/ui-craft";
import { normalizeSearchText } from "@/lib/format";
import { triggerHaptic } from "@/lib/native-bridge";
import { parseRailHeadsign } from "@/lib/rail/config";
import { readPlannedTrips, subscribePlannedTrips } from "@/lib/trip-tracker";

type QuickResult = { type: "line" | "stop"; label: string; detail: string; href: string };

type AlertItem = {
  id: string;
  header: string;
  description: string;
  effectLabel: string;
  severity: "high" | "medium" | "info";
  url: string | null;
};

type CancelledOverviewItem = {
  tripExternalId: string;
  source: "zditm" | "rail";
  line: string;
  mode: string;
  direction: string | null;
  originStop: string;
  destinationStop: string | null;
  departureTime: string;
  departureSeconds: number;
  partial: boolean;
  skippedStopsCount?: number;
  totalStopsCount?: number;
};

export function SiteHeader() {
  const pathname = usePathname();
  const router = useRouter();

  // Theme state (default Dark Mode)
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  // Search overlay state
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [searchedQuery, setSearchedQuery] = useState("");
  const [results, setResults] = useState<QuickResult[]>([]);
  const [searchError, setSearchError] = useState("");
  const [loadingSearch, setLoadingSearch] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Alerts bell drawer state
  const [alertsOpen, setAlertsOpenRaw] = useState(false);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [cancelledTrips, setCancelledTrips] = useState<CancelledOverviewItem[]>([]);
  const [cancelledExpanded, setCancelledExpanded] = useState(false);
  const [cancelledSourceFilter, setCancelledSourceFilter] = useState<"all" | "zditm" | "rail">("all");
  const [cancelledQuery, setCancelledQuery] = useState("");
  // Zamknięcie panelu czyści wyszukiwarkę i filtry odwołanych kursów
  const setAlertsOpen = useCallback((next: boolean) => {
    setAlertsOpenRaw(next);
    if (!next) {
      setCancelledQuery("");
      setCancelledSourceFilter("all");
      setCancelledExpanded(false);
    }
  }, []);
  const [plannedCount, setPlannedCount] = useState(0);

  useEffect(() => {
    const sync = () => {
      const isLight = document.documentElement.classList.contains("light");
      setTheme(isLight ? "light" : "dark");
      setPlannedCount(readPlannedTrips().length);
    };
    const t = window.setTimeout(sync, 0);
    const unsubPlanned = subscribePlannedTrips(() => setPlannedCount(readPlannedTrips().length));
    return () => {
      window.clearTimeout(t);
      unsubPlanned();
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function loadAlerts() {
      try {
        const res = await fetch("/api/zditm/alerts");
        if (!res.ok) return;
        const payload = (await res.json()) as {
          alerts?: AlertItem[];
          cancelledTrips?: CancelledOverviewItem[];
        };
        if (active) {
          setAlerts(payload.alerts ?? []);
          setCancelledTrips(payload.cancelledTrips ?? []);
        }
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
  }, [setAlertsOpen]);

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
      setSearchError("");
      try {
        const response = await fetch(`/api/zditm/search?q=${encodeURIComponent(normalizedQuery)}`, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.ok) {
          const payload = (await response.json()) as { results: QuickResult[] };
          if (!controller.signal.aborted) {
            setResults(payload.results ?? []);
            setSearchedQuery(normalizedQuery);
            setSearchError("");
            setActiveIdx(0);
          }
        } else {
          setResults([]);
          setSearchedQuery(normalizedQuery);
          setSearchError(
            response.status === 429
              ? "Zbyt wiele zapytań — odczekaj chwilę i spróbuj ponownie."
              : "Nie udało się przeszukać bazy linii i przystanków.",
          );
        }
      } catch (err) {
        if (!controller.signal.aborted && (err as Error).name !== "AbortError") {
          setResults([]);
          setSearchedQuery(normalizedQuery);
          setSearchError("Brak połączenia z serwerem wyszukiwania.");
        }
      } finally {
        if (!controller.signal.aborted) setLoadingSearch(false);
      }
    }, 160);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [normalizedQuery, searchOpen]);

  const toggleTheme = (event: React.MouseEvent<HTMLButtonElement>) => {
    const next: "dark" | "light" = theme === "dark" ? "light" : "dark";
    triggerHaptic("selection");

    const applyDomTheme = () => {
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

    const prefersReduced =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const docWithVt = document as Document & {
      startViewTransition?: (cb: () => void) => { ready: Promise<void> };
    };

    if (!prefersReduced && typeof docWithVt.startViewTransition === "function") {
      const rect = event.currentTarget.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const endRadius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y),
      );
      const transition = docWithVt.startViewTransition(applyDomTheme);
      void transition.ready.then(() => {
        document.documentElement.animate(
          {
            clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endRadius}px at ${x}px ${y}px)`],
          },
          {
            duration: 420,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      });
    } else {
      applyDomTheme();
    }
  };

  const isPlanner = pathname === "/" || pathname === "/plan";
  const isRail = pathname.startsWith("/pociagi");
  const isPlanned = pathname.startsWith("/zaplanowane");
  const isLive = pathname.startsWith("/na-zywo") || pathname.startsWith("/pojazd");
  const isFavorites = pathname.startsWith("/ulubione");
  const hasHighAlert = alerts.some((a) => a.severity === "high");

  const handleResetHome = (event: React.MouseEvent<HTMLAnchorElement>) => {
    triggerHaptic("light");
    if (pathname === "/") {
      event.preventDefault();
      window.history.replaceState(null, "", "/");
      window.dispatchEvent(new Event("pasazer:reset-planner"));
    }
  };

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-(--border-subtle) bg-(--bg-header) pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex h-13 max-w-7xl items-center justify-between gap-3 px-4 sm:h-14 sm:px-6 lg:px-8">
          <div className="flex items-center gap-5">
            <Link
              className="flex items-center gap-2 text-lg font-bold tracking-tight text-foreground transition active:opacity-80"
              href="/"
              onClick={handleResetHome}
              title="Wróć do pustego planera"
            >
              <span>
                pasażer<span className="text-(--accent)">.</span>
              </span>
              <span className="rounded-md border border-(--border-subtle) bg-(--bg-elevated) px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-(--text-secondary)">
                Szczecin
              </span>
            </Link>

            <nav
              className="hidden items-center gap-1 rounded-xl border border-(--border-subtle) bg-(--bg-card) p-1 text-xs font-semibold md:flex"
              aria-label="Nawigacja główna"
            >
              <Link
                href="/"
                onClick={handleResetHome}
                className={`inline-flex items-center gap-1.5 rounded-[7px] px-3 py-1.5 transition ${
                  isPlanner
                    ? "bg-(--bg-elevated) text-foreground"
                    : "text-(--text-secondary) hover:text-foreground"
                }`}
              >
                <Compass className="size-3.5" strokeWidth={1.9} />
                <span>Planer</span>
              </Link>
              <Link
                href="/pociagi"
                className={`inline-flex items-center gap-1.5 rounded-[7px] px-3 py-1.5 transition ${
                  isRail
                    ? "bg-[#EA580C]/16 text-[#FB923C] light:bg-[#FFEDD5] light:text-[#C2410C]"
                    : "text-(--text-secondary) hover:text-foreground"
                }`}
              >
                <TrainFront className="size-3.5" strokeWidth={1.9} />
                <span>Pociągi</span>
              </Link>
              <Link
                href="/zaplanowane"
                className={`inline-flex items-center gap-1.5 rounded-[7px] px-3 py-1.5 transition ${
                  isPlanned
                    ? "bg-(--bg-elevated) text-foreground"
                    : "text-(--text-secondary) hover:text-foreground"
                }`}
              >
                <CalendarClock className="size-3.5" strokeWidth={1.9} />
                <span>Podróże</span>
                {plannedCount > 0 && (
                  <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-(--accent) px-1 text-[10px] font-bold text-white tabular-nums">
                    {plannedCount}
                  </span>
                )}
              </Link>
              <Link
                href="/na-zywo"
                className={`inline-flex items-center gap-1.5 rounded-[7px] px-3 py-1.5 transition ${
                  isLive
                    ? "bg-(--bg-elevated) text-foreground"
                    : "text-(--text-secondary) hover:text-foreground"
                }`}
              >
                <MapIcon className="size-3.5" strokeWidth={1.9} />
                <span>Na żywo</span>
              </Link>
              <Link
                href="/ulubione"
                className={`inline-flex items-center gap-1.5 rounded-[7px] px-3 py-1.5 transition ${
                  isFavorites
                    ? "bg-(--bg-elevated) text-foreground"
                    : "text-(--text-secondary) hover:text-foreground"
                }`}
              >
                <Bookmark className="size-3.5" strokeWidth={1.9} />
                <span>Zapisane</span>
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
              className="inline-flex h-10 min-w-10 items-center justify-center gap-2 rounded-xl border border-(--border-subtle) bg-(--bg-card) px-2.5 text-xs font-medium text-(--text-secondary) transition hover:border-(--border-strong) hover:text-foreground sm:h-9 sm:px-3"
            >
              <Search className="size-4" strokeWidth={1.9} />
              <span className="hidden sm:inline">Linia / przystanek</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSearchOpen(false);
                setAlertsOpen(!alertsOpen);
              }}
              aria-label={`Powiadomienia (${alerts.length} komunikatów, ${cancelledTrips.length} odwołanych)`}
              title="Komunikaty i odwołane kursy (ZDiTM i kolej)"
              className={`relative inline-flex size-10 items-center justify-center rounded-xl border transition sm:size-9 ${
                alertsOpen
                  ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                  : "border-(--border-subtle) bg-(--bg-card) text-(--text-secondary) hover:border-(--border-strong) hover:text-foreground"
              }`}
            >
              <Bell className="size-4" strokeWidth={1.9} />
              {alerts.length > 0 ? (
                <span
                  className={`absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white tabular-nums ${
                    hasHighAlert ? "bg-[#DC2626]" : "bg-[#D97706]"
                  }`}
                >
                  {alerts.length > 9 ? "9+" : alerts.length}
                </span>
              ) : cancelledTrips.length > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 right-1.5 size-2 rounded-full bg-[#DC2626] ring-2 ring-(--bg-card)"
                />
              ) : null}
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? "Przełącz na jasny motyw" : "Przełącz na ciemny motyw"}
              title={theme === "dark" ? "Jasny motyw" : "Ciemny motyw"}
              className="inline-flex size-10 items-center justify-center rounded-xl border border-(--border-subtle) bg-(--bg-card) text-(--text-secondary) transition hover:border-(--border-strong) hover:text-foreground sm:size-9"
            >
              <CrossfadeIcon
                swapped={theme === "light"}
                idle={<Sun className="size-4" strokeWidth={1.9} />}
                active={<Moon className="size-4" strokeWidth={1.9} />}
              />
            </button>
          </div>
        </div>
      </header>

      {/* Pasek aktywnego przejazdu ZAWSZE czysto POD nagłówkiem (i ukryty w /zaplanowane, gdzie pokazujemy go w miejscu na liście!) */}
      <ActiveTripBanner variant="banner" />

      {/* Modal szybkiego wyszukiwania linii i tablic przystankowych */}
      {searchOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Szukaj linii lub przystanku"
          className="pasazer-backdrop-in fixed inset-0 z-50 flex items-start justify-center bg-black/65 px-3 pt-16 backdrop-blur-xs sm:pt-24"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSearchOpen(false);
          }}
        >
          <div className="pasazer-popover-in w-full max-w-lg origin-top overflow-hidden rounded-2xl border border-(--border-strong) bg-(--bg-card) shadow-2xl">
            <div className="flex items-center gap-2.5 border-b border-(--border-subtle) px-3.5 py-3">
              <Search className="size-4 shrink-0 text-(--accent)" strokeWidth={2} />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(event) => {
                  const next = event.target.value;
                  setQuery(next);
                  setSearchError("");
                  if (!next.trim()) {
                    setResults([]);
                    setSearchedQuery("");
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
                  } else if (event.key === "Enter" && results.length > 0 && searchedQuery === normalizedQuery) {
                    event.preventDefault();
                    const chosen = results[activeIdx] ?? results[0];
                    if (chosen) {
                      setSearchOpen(false);
                      setQuery("");
                      setSearchedQuery("");
                      router.push(chosen.href);
                    }
                  }
                }}
                placeholder="Numer linii (np. 8, B, 532) lub nazwa przystanku…"
                id="header-quick-search"
                name="header-quick-search"
                autoComplete="off"
                className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-(--text-muted) sm:text-sm"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setResults([]);
                  }}
                  aria-label="Wyczyść"
                  className="rounded-lg p-1 text-(--text-secondary) hover:bg-(--bg-hover) hover:text-foreground"
                >
                  <X className="size-4" strokeWidth={2} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Zamknij wyszukiwanie"
                className="rounded-lg border border-(--border-subtle) bg-(--bg-elevated) px-2 py-1 text-[11px] font-semibold text-(--text-secondary) hover:text-foreground"
              >
                ESC
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto p-1.5">
              {!normalizedQuery ? (
                <p className="px-3 py-5 text-center text-xs text-(--text-secondary)">
                  Wpisz numer linii (np. <strong className="text-foreground">B</strong>,{" "}
                  <strong className="text-foreground">7</strong>, <strong className="text-foreground">66</strong>) albo
                  nazwę przystanku / kod słupka (np. <strong className="text-foreground">11532</strong>).
                </p>
              ) : searchError ? (
                <p className="px-3 py-4 text-xs text-(--danger-text)">{searchError}</p>
              ) : (loadingSearch || searchedQuery !== normalizedQuery) && results.length === 0 ? (
                <p className="px-3 py-4 text-xs text-(--text-secondary)">Szukam…</p>
              ) : results.length === 0 ? (
                <p className="px-3 py-4 text-xs text-(--text-secondary)">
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
                      idx === activeIdx ? "bg-(--bg-elevated)" : "hover:bg-(--bg-hover)"
                    }`}
                  >
                    <span
                      className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${
                        result.type === "line"
                          ? "bg-(--accent-soft) text-(--accent-text)"
                          : "bg-(--bg-elevated) text-(--text-secondary)"
                      }`}
                    >
                      {result.type === "line" ? (
                        <TramFront className="size-4" strokeWidth={1.9} />
                      ) : (
                        <MapPin className="size-4" strokeWidth={1.9} />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-foreground">
                        {result.label}
                      </span>
                      {result.detail && (
                        <span className="mt-0.5 block truncate text-xs text-(--text-secondary)">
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

      {/* Drawer / modal komunikatów i odwołanych kursów pod dzwonkiem w nagłówku */}
      {alertsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Powiadomienia — komunikaty i odwołane kursy"
          className="pasazer-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-xs sm:items-start sm:justify-end sm:p-4 sm:pt-16"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setAlertsOpen(false);
          }}
        >
          <div className="pasazer-sheet-in sm:pasazer-popover-in flex max-h-[82dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-(--border-strong) bg-(--bg-card) shadow-2xl sm:origin-top-right sm:rounded-2xl">
            <div className="flex justify-center pt-2 pb-0.5 sm:hidden" aria-hidden="true">
              <span className="h-1 w-10 rounded-full bg-(--border-strong)" />
            </div>
            <div className="flex items-center justify-between gap-3 border-b border-(--border-subtle) px-4 py-3">
              <div className="flex items-center gap-2">
                <Bell className="size-4 text-(--warn-text)" strokeWidth={1.9} />
                <h2 className="text-sm font-bold text-foreground">
                  Powiadomienia ({alerts.length + cancelledTrips.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAlertsOpen(false)}
                aria-label="Zamknij powiadomienia"
                className="inline-flex size-9 items-center justify-center rounded-lg text-(--text-secondary) hover:bg-(--bg-hover) hover:text-foreground"
              >
                <X className="size-4" strokeWidth={2} />
              </button>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {/* Rozwijana sekcja: aktualnie odwołane kursy (ZDiTM + Kolej PKP PLK) */}
              {(() => {
                const zditmCount = cancelledTrips.filter((c) => c.source === "zditm").length;
                const railCount = cancelledTrips.filter((c) => c.source === "rail").length;
                const qNorm = normalizeSearchText(cancelledQuery);
                const visibleCancelled = cancelledTrips.filter((c) => {
                  if (cancelledSourceFilter !== "all" && c.source !== cancelledSourceFilter) return false;
                  if (qNorm) {
                    const hay = normalizeSearchText(
                      `${c.line} ${c.originStop} ${c.direction ?? ""} ${c.destinationStop ?? ""}`,
                    );
                    if (!hay.includes(qNorm)) return false;
                  }
                  return true;
                });

                return (
                  <section className="overflow-hidden rounded-xl border border-(--danger-border)/70 bg-(--danger-soft)/60">
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic("selection");
                        setCancelledExpanded((prev) => !prev);
                      }}
                      aria-expanded={cancelledExpanded}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition hover:bg-black/5"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <AlertTriangle className="size-4 shrink-0 text-(--danger-text)" strokeWidth={2.1} />
                        <span className="truncate text-xs font-bold text-foreground">
                          Odwołane kursy
                        </span>
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums ${
                            cancelledTrips.length > 0
                              ? "bg-[#DC2626] text-white"
                              : "bg-(--bg-elevated) text-(--text-secondary)"
                          }`}
                        >
                          {cancelledTrips.length}
                        </span>
                        {railCount > 0 && zditmCount > 0 && (
                          <span className="hidden text-[10px] font-medium text-(--text-secondary) sm:inline">
                            ZDiTM {zditmCount} · Kolej {railCount}
                          </span>
                        )}
                      </span>
                      <ChevronDown
                        className={`size-4 shrink-0 text-(--text-secondary) transition-transform ${
                          cancelledExpanded ? "rotate-180" : ""
                        }`}
                        strokeWidth={2}
                      />
                    </button>

                    {cancelledExpanded && (
                      <div className="space-y-2 border-t border-(--danger-border)/50 bg-(--bg-card)/85 px-3 py-2.5">
                        {cancelledTrips.length === 0 ? (
                          <p className="py-2 text-center text-[11px] text-(--text-secondary)">
                            Brak aktualnie odwołanych kursów w ZDiTM ani w kolei.
                          </p>
                        ) : (
                          <>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {(
                                [
                                  { id: "all", label: `Wszystkie (${cancelledTrips.length})` },
                                  { id: "zditm", label: `ZDiTM (${zditmCount})` },
                                  { id: "rail", label: `Pociągi (${railCount})` },
                                ] as const
                              ).map((opt) => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => setCancelledSourceFilter(opt.id)}
                                  className={`rounded-lg border px-2 py-1 text-[10px] font-bold transition ${
                                    cancelledSourceFilter === opt.id
                                      ? opt.id === "rail"
                                        ? "border-[#EA580C] bg-[#EA580C] text-white"
                                        : "border-[#DC2626] bg-[#DC2626] text-white"
                                      : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground"
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>

                            {(cancelledTrips.length > 5 || cancelledQuery.length > 0) && (
                              <input
                                type="text"
                                value={cancelledQuery}
                                onChange={(e) => setCancelledQuery(e.target.value)}
                                placeholder="Filtruj linię, pociąg lub przystanek…"
                                className="h-8 w-full rounded-lg border border-(--border-subtle) bg-(--bg-elevated) px-2.5 text-xs text-foreground outline-none placeholder:text-(--text-muted) focus:border-(--danger-border)"
                              />
                            )}

                            {visibleCancelled.length === 0 ? (
                              <p className="py-2 text-center text-[11px] text-(--text-secondary)">
                                Brak odwołanych kursów dla wybranego filtra.
                              </p>
                            ) : (
                              <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-0.5">
                                {visibleCancelled.map((ct) => {
                                  const isRailTrip = ct.source === "rail";
                                  const parsedRail = isRailTrip ? parseRailHeadsign(ct.direction) : null;
                                  const destLabel = parsedRail?.destination || ct.direction || ct.destinationStop;
                                  return (
                                    <li
                                      key={`${ct.source}-${ct.tripExternalId}`}
                                      className="rounded-lg border border-(--border-subtle) bg-(--bg-elevated) px-2.5 py-2 text-[11px]"
                                    >
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span
                                          className={`inline-flex items-center gap-1 rounded px-1.5 py-px font-bold text-white line-through ${
                                            isRailTrip ? "bg-[#EA580C]/80" : "bg-zinc-500/85"
                                          }`}
                                        >
                                          {isRailTrip && <TrainFront className="size-2.5" strokeWidth={2.2} />}
                                          {ct.line}
                                        </span>
                                        {parsedRail?.trainCode && (
                                          <span className="rounded border border-(--border-strong) bg-(--bg-card) px-1 py-px font-mono text-[10px] font-bold text-(--text-secondary) line-through tabular-nums">
                                            {parsedRail.trainCode}
                                          </span>
                                        )}
                                        <span className="font-bold text-foreground tabular-nums line-through opacity-75">
                                          {ct.departureTime}
                                        </span>
                                        <span
                                          className={`ml-auto rounded px-1.5 py-px text-[9px] font-extrabold uppercase text-white ${
                                            ct.partial ? "bg-[#D97706]" : "bg-[#DC2626]"
                                          }`}
                                        >
                                          {ct.partial ? "CZĘŚCIOWO" : "ODWOŁANY"}
                                        </span>
                                      </div>
                                      <p className="mt-1 truncate text-[11px] text-(--text-secondary)">
                                        {ct.originStop ? `z ${ct.originStop}` : ""}
                                        {destLabel ? ` → ${destLabel}` : ""}
                                      </p>
                                      {ct.partial && (ct.skippedStopsCount ?? 0) > 0 && (ct.totalStopsCount ?? 0) > 0 && (
                                        <p className="mt-0.5 text-[10px] text-(--warn-text)">
                                          Odwołany na odcinku ({ct.skippedStopsCount}/{ct.totalStopsCount} przystanków)
                                        </p>
                                      )}
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </section>
                );
              })()}

              {/* Komunikaty tekstowe ZDiTM */}
              {alerts.length === 0 ? (
                <p className="py-6 text-center text-xs text-(--text-secondary)">
                  Brak aktywnych komunikatów o utrudnieniach w sieci ZDiTM Szczecin.
                </p>
              ) : (
                alerts.map((alert) => (
                  <article
                    key={alert.id}
                    className="rounded-xl border border-(--border-subtle) bg-(--bg-elevated) p-3"
                  >
                    <div className="flex items-center gap-2">
                      {alert.severity === "high" ? (
                        <AlertTriangle className="size-3.5 shrink-0 text-(--danger-text)" strokeWidth={2} />
                      ) : (
                        <Info className="size-3.5 shrink-0 text-(--warn-text)" strokeWidth={2} />
                      )}
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                          alert.severity === "high"
                            ? "bg-(--danger-soft) text-(--danger-text)"
                            : "bg-(--warn-soft) text-(--warn-text)"
                        }`}
                      >
                        {alert.effectLabel}
                      </span>
                    </div>
                    <h3 className="mt-1.5 text-xs font-semibold leading-5 text-foreground">
                      {alert.header}
                    </h3>
                    {alert.description && (
                      <p className="mt-1 text-xs leading-5 text-(--text-secondary)">{alert.description}</p>
                    )}
                    {alert.url && (
                      <a
                        href={alert.url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-(--accent-text) hover:underline"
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
