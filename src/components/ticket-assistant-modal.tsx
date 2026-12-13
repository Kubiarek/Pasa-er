"use client";

import { useEffect } from "react";
import { CreditCard, ExternalLink, Info, Smartphone, Ticket, TrainFront, X } from "lucide-react";

import { classifyRailTrain } from "@/lib/rail/config";
import {
  recommendZditmTicket,
  ZDITM_DAY_TICKET,
  ZDITM_FAST_TICKETS,
  ZDITM_REGULAR_TICKETS,
  ZDITM_TICKET_LINKS,
} from "@/lib/tickets";

export function TicketAssistantModal({
  legs,
  onClose,
}: {
  legs: { line: string; mode?: string; direction?: string | null; departureSeconds: number; arrivalSeconds: number }[];
  onClose: () => void;
}) {
  const railLegs = legs.filter((l) => l.mode?.toUpperCase() === "TRAIN");
  const zditmLegs = legs.filter((l) => l.mode?.toUpperCase() !== "TRAIN");
  const hasRail = railLegs.length > 0;
  const hasZditm = zditmLegs.length > 0;
  const hasIc = railLegs.some((l) => {
    const cls = classifyRailTrain(l.line, l.direction);
    return cls.category === "ic" || cls.carrier.includes("PKP Intercity");
  });
  const hasPr = railLegs.some((l) => {
    const cls = classifyRailTrain(l.line, l.direction);
    return cls.category !== "ic" && !cls.carrier.startsWith("PKP Intercity");
  });

  const rec = hasZditm ? recommendZditmTicket(zditmLegs) : null;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const activeTable = rec?.usesFastLine ? ZDITM_FAST_TICKETS : ZDITM_REGULAR_TICKETS;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={hasRail && !hasZditm ? "Asystent biletu kolejowego" : "Asystent biletu ZDiTM Szczecin"}
      className="fixed inset-0 z-60 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-(--border-strong) bg-(--bg-card) shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-(--border-subtle) px-4 py-3.5">
          <div className="flex items-center gap-2">
            {hasRail && !hasZditm ? (
              <TrainFront className="size-4.5 text-[#EA580C]" strokeWidth={1.9} />
            ) : (
              <Ticket className="size-4.5 text-(--accent)" strokeWidth={1.9} />
            )}
            <h2 className="text-sm font-bold text-foreground">
              {hasRail && hasZditm
                ? "Asystent biletu (ZDiTM + Kolej)"
                : hasRail
                  ? "Asystent biletu kolejowego"
                  : "Asystent biletu ZDiTM"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij asystenta biletu"
            className="rounded-lg p-1 text-(--text-secondary) hover:bg-(--bg-hover) hover:text-foreground"
          >
            <X className="size-4" strokeWidth={2} />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {/* Sekcja kolejowa (Polregio / SKM / PKP Intercity) */}
          {hasRail && (
            <div className="rounded-xl border border-[#EA580C]/35 bg-[#EA580C]/10 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#FB923C] light:text-[#C2410C]">
                  <TrainFront className="size-3.5" strokeWidth={2} />
                  <span>Odcinek kolejowy</span>
                </span>
                <span className="rounded-md bg-(--bg-card) px-2 py-0.5 text-[11px] font-semibold text-foreground">
                  {[hasPr ? "Polregio / SKM" : null, hasIc ? "PKP Intercity" : null].filter(Boolean).join(" + ")}
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-5 text-(--text-secondary)">
                Ceny biletów kolejowych zależą od dokładnej odległości i klasy pociągu (taryfa{" "}
                {hasIc && hasPr ? "PKP Intercity oraz Polregio" : hasIc ? "PKP Intercity" : "Polregio / SKM"}).
                {hasZditm && hasPr
                  ? " W granicach Szczecina na ZDiTM i pociągi Polregio/SKM honorowane są także wybrane bilety okresowe SKA (Bilet Metropolitalny)."
                  : ""}
              </p>

              <div className="mt-3 grid grid-cols-2 gap-2">
                {hasPr && (
                  <a
                    href={ZDITM_TICKET_LINKS.polregio}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-(--border-strong) bg-(--bg-card) px-2.5 py-2 text-xs font-semibold text-foreground transition hover:border-(--accent-border)"
                  >
                    <span>Polregio (WWW)</span>
                    <ExternalLink className="size-3" strokeWidth={2} />
                  </a>
                )}
                {hasIc && (
                  <a
                    href={ZDITM_TICKET_LINKS.intercity}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-(--border-strong) bg-(--bg-card) px-2.5 py-2 text-xs font-semibold text-foreground transition hover:border-(--accent-border)"
                  >
                    <span>PKP Intercity</span>
                    <ExternalLink className="size-3" strokeWidth={2} />
                  </a>
                )}
                <a
                  href={ZDITM_TICKET_LINKS.koleo}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-(--border-strong) bg-(--bg-card) px-2.5 py-2 text-xs font-semibold text-foreground transition hover:border-(--accent-border)"
                >
                  <span>KOLEO</span>
                  <ExternalLink className="size-3" strokeWidth={2} />
                </a>
                <a
                  href={ZDITM_TICKET_LINKS.bilkom}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-(--border-strong) bg-(--bg-card) px-2.5 py-2 text-xs font-semibold text-foreground transition hover:border-(--accent-border)"
                >
                  <span>BILKOM (PKP)</span>
                  <ExternalLink className="size-3" strokeWidth={2} />
                </a>
              </div>
            </div>
          )}

          {/* Rekomendowany bilet ZDiTM (gdy trasa zawiera odcinki komunikacji miejskiej) */}
          {rec && (
            <>
              <div className="rounded-xl border border-(--accent-border) bg-(--accent-soft) p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-(--accent-text)">
                    {hasRail ? "Bilet ZDiTM (odcinek miejski)" : "Rekomendowany bilet"}
                  </span>
                  <span className="rounded-md bg-(--bg-card) px-2 py-0.5 text-[11px] font-semibold text-foreground tabular-nums">
                    Jazda ZDiTM: {rec.rideMinutes} min
                  </span>
                </div>
                <p className="mt-1.5 text-sm font-bold text-foreground">{rec.recommended.name}</p>
                <div className="mt-2.5 grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-(--border-subtle) bg-(--bg-card) px-3 py-2">
                    <span className="block text-[10px] font-semibold uppercase tracking-wide text-(--text-secondary)">
                      Normalny
                    </span>
                    <span className="text-base font-bold text-foreground tabular-nums">
                      {rec.recommended.normalPln}
                    </span>
                  </div>
                  <div className="rounded-lg border border-(--border-subtle) bg-(--bg-card) px-3 py-2">
                    <span className="block text-[10px] font-semibold uppercase tracking-wide text-(--text-secondary)">
                      Ulgowy
                    </span>
                    <span className="text-base font-bold text-foreground tabular-nums">
                      {rec.recommended.reducedPln}
                    </span>
                  </div>
                </div>
                <p className="mt-2 text-xs leading-5 text-(--text-secondary)">{rec.reason}</p>
                {rec.saferAlternative && (
                  <p className="mt-1.5 rounded-lg border border-(--warn-border) bg-(--warn-soft) px-2.5 py-1.5 text-[11px] text-(--warn-text)">
                    Czas jazdy jest blisko progu {rec.recommended.maxMinutes} min — przy korkach bezpieczniejszy będzie{" "}
                    <strong>{rec.saferAlternative.validityLabel}</strong> ({rec.saferAlternative.normalPln} /{" "}
                    {rec.saferAlternative.reducedPln}).
                  </p>
                )}
              </div>

              {/* Kompaktowa tabela taryfy */}
              <div className="rounded-xl border border-(--border-subtle) bg-(--bg-elevated) p-3">
                <div className="mb-2 flex items-center justify-between text-[11px] font-semibold text-(--text-secondary)">
                  <span>Taryfa ZDiTM ({rec.usesFastLine ? "linie pospieszne A–G" : "linie zwykłe i nocne"})</span>
                  <a
                    href={ZDITM_TICKET_LINKS.tariffOfficial}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-(--accent-text) hover:underline"
                  >
                    <span>Cennik</span>
                    <ExternalLink className="size-3" strokeWidth={2} />
                  </a>
                </div>
                <div className="divide-y divide-(--border-subtle) text-xs">
                  {[...activeTable, ZDITM_DAY_TICKET].map((tier) => {
                    const isSelected = tier.id === rec.recommended.id;
                    return (
                      <div
                        key={tier.id}
                        className={`flex items-center justify-between py-1.5 tabular-nums ${
                          isSelected ? "font-bold text-(--accent-text)" : "text-(--text-secondary)"
                        }`}
                      >
                        <span>{tier.validityLabel}</span>
                        <span>
                          {tier.normalPln} <span className="opacity-60">/</span> {tier.reducedPln} ulg.
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Gdzie kupić bilet jednorazowy/czasowy w Szczecinie */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Smartphone className="size-3.5 text-(--accent)" strokeWidth={2} />
                  <span>Kup bilet czasowy ZDiTM w aplikacji mobilnej</span>
                </div>
                <p className="text-[11px] leading-4 text-(--text-secondary)">
                  ZDiTM Szczecin sprzedaje bilety czasowe w biletomatach oraz oficjalnych aplikacjach mobilnych (bez
                  sprzedaży jednorazowych przez WWW):
                </p>

                {/* Oficjalna Mobilna Karta Miejska Szczecin */}
                <div className="rounded-xl border border-(--border-subtle) bg-(--bg-elevated) p-3">
                  <p className="text-xs font-bold text-foreground">Mobilna Karta Miejska Szczecin (MKM 2.0)</p>
                  <p className="mt-0.5 text-[11px] text-(--text-secondary)">Oficjalna aplikacja miejska Szczecina</p>
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <a
                      href={ZDITM_TICKET_LINKS.mkmAppStore}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-(--border-strong) bg-(--bg-card) px-2.5 py-2 text-xs font-semibold text-foreground transition hover:border-(--accent-border)"
                    >
                      <span>App Store (iOS)</span>
                      <ExternalLink className="size-3" strokeWidth={2} />
                    </a>
                    <a
                      href={ZDITM_TICKET_LINKS.mkmGooglePlay}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-(--border-strong) bg-(--bg-card) px-2.5 py-2 text-xs font-semibold text-foreground transition hover:border-(--accent-border)"
                    >
                      <span>Google Play</span>
                      <ExternalLink className="size-3" strokeWidth={2} />
                    </a>
                  </div>
                </div>

                {/* Pozostałe oficjalne aplikacje obsługujące ZDiTM */}
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { name: "zbiletem", href: ZDITM_TICKET_LINKS.zbiletem },
                    { name: "moBILET", href: ZDITM_TICKET_LINKS.mobilet },
                    { name: "SkyCash", href: ZDITM_TICKET_LINKS.skycash },
                  ].map((app) => (
                    <a
                      key={app.name}
                      href={app.href}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center justify-center gap-1 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-2 py-2.5 text-xs font-semibold text-foreground transition hover:border-(--border-strong) hover:bg-(--bg-hover)"
                    >
                      <span>{app.name}</span>
                      <ExternalLink className="size-3 text-(--text-muted)" strokeWidth={2} />
                    </a>
                  ))}
                </div>
              </div>

              {/* Dyskretny link dla biletów okresowych SKA */}
              <div className="flex items-center justify-between gap-2 border-t border-(--border-subtle) pt-3 text-[11px] text-(--text-secondary)">
                <span className="inline-flex items-center gap-1.5">
                  <CreditCard className="size-3.5 text-(--text-muted)" strokeWidth={1.9} />
                  <span>Bilety okresowe na kartę SKA:</span>
                </span>
                <a
                  href={ZDITM_TICKET_LINKS.skaOnline}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-foreground hover:text-(--accent-text) hover:underline"
                >
                  <span>SKA – bilet on-line</span>
                  <ExternalLink className="size-3" strokeWidth={2} />
                </a>
              </div>
            </>
          )}

          <p className="flex items-start gap-1.5 text-[10px] leading-4 text-(--text-muted)">
            <Info className="mt-0.5 size-3 shrink-0" strokeWidth={2} />
            <span>
              {hasRail && !hasZditm
                ? "Bilety na pociągi kupisz bez prowizji u przewoźników (Polregio, PKP Intercity) lub w serwisach KOLEO / BILKOM."
                : "Stawki ZDiTM zweryfikowane wg oficjalnego cennika Szczecina (linie nocne 5xx objęte są taryfą zwykłą)."}
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}
