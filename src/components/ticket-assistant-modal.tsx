"use client";

import { useEffect } from "react";
import { CreditCard, ExternalLink, Info, Smartphone, Ticket, X } from "lucide-react";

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
  legs: { line: string; departureSeconds: number; arrivalSeconds: number }[];
  onClose: () => void;
}) {
  const rec = recommendZditmTicket(legs);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const activeTable = rec.usesFastLine ? ZDITM_FAST_TICKETS : ZDITM_REGULAR_TICKETS;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Asystent biletu ZDiTM Szczecin"
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3.5">
          <div className="flex items-center gap-2">
            <Ticket className="size-4.5 text-[var(--accent)]" strokeWidth={1.9} />
            <h2 className="text-sm font-bold text-[var(--text-primary)]">Asystent biletu ZDiTM</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij asystenta biletu"
            className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="size-4" strokeWidth={2} />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {/* Rekomendowany bilet dla wybranej trasy */}
          <div className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent-text)]">
                Rekomendowany bilet
              </span>
              <span className="rounded-md bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-primary)] tabular-nums">
                Jazda: {rec.rideMinutes} min
              </span>
            </div>
            <p className="mt-1.5 text-sm font-bold text-[var(--text-primary)]">{rec.recommended.name}</p>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2">
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  Normalny
                </span>
                <span className="text-base font-bold text-[var(--text-primary)] tabular-nums">
                  {rec.recommended.normalPln}
                </span>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2">
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  Ulgowy
                </span>
                <span className="text-base font-bold text-[var(--text-primary)] tabular-nums">
                  {rec.recommended.reducedPln}
                </span>
              </div>
            </div>
            <p className="mt-2 text-xs leading-5 text-[var(--text-secondary)]">{rec.reason}</p>
            {rec.saferAlternative && (
              <p className="mt-1.5 rounded-lg border border-[var(--warn-border)] bg-[var(--warn-soft)] px-2.5 py-1.5 text-[11px] text-[var(--warn-text)]">
                Czas jazdy jest blisko progu {rec.recommended.maxMinutes} min — przy korkach bezpieczniejszy będzie{" "}
                <strong>{rec.saferAlternative.validityLabel}</strong> ({rec.saferAlternative.normalPln} /{" "}
                {rec.saferAlternative.reducedPln}).
              </p>
            )}
          </div>

          {/* Kompaktowa tabela taryfy */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
            <div className="mb-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-secondary)]">
              <span>Taryfa ZDiTM ({rec.usesFastLine ? "linie pospieszne A–G" : "linie zwykłe i nocne"})</span>
              <a
                href={ZDITM_TICKET_LINKS.tariffOfficial}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
              >
                <span>Cennik</span>
                <ExternalLink className="size-3" strokeWidth={2} />
              </a>
            </div>
            <div className="divide-y divide-[var(--border-subtle)] text-xs">
              {[...activeTable, ZDITM_DAY_TICKET].map((tier) => {
                const isSelected = tier.id === rec.recommended.id;
                return (
                  <div
                    key={tier.id}
                    className={`flex items-center justify-between py-1.5 tabular-nums ${
                      isSelected ? "font-bold text-[var(--accent-text)]" : "text-[var(--text-secondary)]"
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
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <Smartphone className="size-3.5 text-[var(--accent)]" strokeWidth={2} />
              <span>Kup bilet czasowy w aplikacji mobilnej</span>
            </div>
            <p className="text-[11px] leading-4 text-[var(--text-secondary)]">
              ZDiTM Szczecin sprzedaje bilety czasowe w biletomatach oraz oficjalnych aplikacjach mobilnych (bez sprzedaży
              jednorazowych przez WWW):
            </p>

            {/* Oficjalna Mobilna Karta Miejska Szczecin */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
              <p className="text-xs font-bold text-[var(--text-primary)]">Mobilna Karta Miejska Szczecin (MKM 2.0)</p>
              <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">Oficjalna aplikacja miejska Szczecina</p>
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                <a
                  href={ZDITM_TICKET_LINKS.mkmAppStore}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--accent-border)]"
                >
                  <span>App Store (iOS)</span>
                  <ExternalLink className="size-3" strokeWidth={2} />
                </a>
                <a
                  href={ZDITM_TICKET_LINKS.mkmGooglePlay}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--accent-border)]"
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
                  className="inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-2.5 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                >
                  <span>{app.name}</span>
                  <ExternalLink className="size-3 text-[var(--text-muted)]" strokeWidth={2} />
                </a>
              ))}
            </div>
          </div>

          {/* Dyskretny link dla biletów okresowych SKA */}
          <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-[11px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <CreditCard className="size-3.5 text-[var(--text-muted)]" strokeWidth={1.9} />
              <span>Bilety okresowe na kartę SKA:</span>
            </span>
            <a
              href={ZDITM_TICKET_LINKS.skaOnline}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-[var(--text-primary)] hover:text-[var(--accent-text)] hover:underline"
            >
              <span>SKA – bilet on-line</span>
              <ExternalLink className="size-3" strokeWidth={2} />
            </a>
          </div>

          <p className="flex items-start gap-1.5 text-[10px] leading-4 text-[var(--text-muted)]">
            <Info className="mt-0.5 size-3 shrink-0" strokeWidth={2} />
            <span>Stawki zweryfikowane wg cennika ZDiTM Szczecin (linie nocne 5xx objęte są taryfą zwykłą).</span>
          </p>
        </div>
      </div>
    </div>
  );
}
