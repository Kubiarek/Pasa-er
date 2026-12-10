"use client";

import Link from "next/link";
import { Accessibility, AlertTriangle, ArrowUpRight, Coins, CreditCard, Hash } from "lucide-react";

import { formatOccupancy, formatTicketMachine } from "@/lib/format";

export type VehicleInfoBadgeData = {
  id?: number;
  fleetNumber?: string | null;
  model?: string | null;
  lowFloor?: boolean | null;
  occupancyStatus?: string | null;
  ticketMachine?: { cards: boolean; coins: boolean } | null;
  stuck?: boolean;
};

export function VehicleAmenities({
  info,
  compact = false,
}: {
  info: VehicleInfoBadgeData | null | undefined;
  compact?: boolean;
}) {
  if (!info) return null;

  const occupancy = formatOccupancy(info.occupancyStatus);
  const ticketMachine = formatTicketMachine(info.ticketMachine);
  const hasLowFloor = info.lowFloor === true;
  const hasFleet = Boolean(info.fleetNumber?.trim());

  if (!occupancy && !ticketMachine && !hasLowFloor && !hasFleet && !info.stuck) return null;

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
      {occupancy && (
        <span
          className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 ${
            occupancy.tone === "low"
              ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
              : occupancy.tone === "medium"
                ? "border-(--warn-border) bg-(--warn-soft) text-(--warn-text)"
                : "border-(--danger-border) bg-(--danger-soft) text-(--danger-text)"
          }`}
        >
          <span
            className={`inline-block size-1.5 rounded-full ${
              occupancy.tone === "low"
                ? "bg-[#10B981]"
                : occupancy.tone === "medium"
                  ? "bg-[#F59E0B]"
                  : "bg-[#EF4444]"
            }`}
          />
          {compact ? occupancy.shortLabel : occupancy.label}
        </span>
      )}

      {hasLowFloor && (
        <span className="inline-flex items-center gap-1 rounded-md border border-(--border-subtle) bg-(--bg-elevated) px-2 py-0.5 text-(--text-secondary)">
          <Accessibility className="size-3" strokeWidth={2} />
          <span>{compact ? "Niskop." : "Niskopodłogowy"}</span>
        </span>
      )}

      {ticketMachine && ticketMachine !== "Brak biletomatu" && (
        <span className="inline-flex items-center gap-1 rounded-md border border-(--border-subtle) bg-(--bg-elevated) px-2 py-0.5 text-(--text-secondary)">
          {info.ticketMachine?.cards ? (
            <CreditCard className="size-3" strokeWidth={2} />
          ) : (
            <Coins className="size-3" strokeWidth={2} />
          )}
          <span>{compact ? (info.ticketMachine?.cards ? "Karta" : "Monety") : ticketMachine}</span>
        </span>
      )}

      {hasFleet && !compact && (
        <span
          title={info.model ? `Tabor #${info.fleetNumber} · ${info.model}` : `Numer taborowy #${info.fleetNumber}`}
          className="inline-flex items-center gap-1 rounded-md border border-(--border-subtle) bg-(--bg-elevated) px-2 py-0.5 text-(--text-secondary) tabular-nums"
        >
          <Hash className="size-3" strokeWidth={2} />
          <span>{info.fleetNumber}</span>
        </span>
      )}

      {info.stuck && (
        <span className="inline-flex items-center gap-1 rounded-md border border-(--danger-border) bg-(--danger-soft) px-2 py-0.5 text-(--danger-text)">
          <AlertTriangle className="size-3" strokeWidth={2} />
          <span>Stoi w korku</span>
        </span>
      )}

      {typeof info.id === "number" && !compact && (
        <Link
          href={`/pojazd/${info.id}`}
          className="inline-flex items-center gap-1 rounded-md border border-(--border-subtle) bg-(--bg-card) px-2 py-0.5 font-semibold text-(--accent-text) transition hover:border-(--accent-border) hover:bg-(--accent-soft)"
        >
          <span>Śledź GPS</span>
          <ArrowUpRight className="size-3" strokeWidth={2} />
        </Link>
      )}
    </div>
  );
}
