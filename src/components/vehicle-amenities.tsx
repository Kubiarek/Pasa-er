"use client";

import Link from "next/link";

import { formatOccupancy, formatTicketMachine } from "@/lib/format";

export type VehicleInfoBadgeData = {
  id?: number;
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

  if (!occupancy && !ticketMachine && !hasLowFloor && !info.stuck) return null;

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
      {occupancy && (
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${
            occupancy.tone === "low"
              ? "bg-[#e7f5ee] text-[#1c5c44]"
              : occupancy.tone === "medium"
                ? "bg-[#fef4dd] text-[#7a5410]"
                : "bg-[#fce6dc] text-[#9a3b1e]"
          }`}
        >
          <span
            className={`inline-block size-1.5 rounded-full ${
              occupancy.tone === "low"
                ? "bg-[#228b5d]"
                : occupancy.tone === "medium"
                  ? "bg-[#c98a18]"
                  : "bg-[#c84b28]"
            }`}
          />
          {compact ? occupancy.shortLabel : occupancy.label}
        </span>
      )}

      {ticketMachine && ticketMachine !== "Brak biletomatu" && (
        <span className="inline-flex items-center rounded-full bg-[#eef2f5] px-2 py-0.5 text-[#374a57]">
          💳 {compact ? (info.ticketMachine?.cards ? "Karta" : "Monety") : ticketMachine}
        </span>
      )}

      {hasLowFloor && (
        <span className="inline-flex items-center rounded-full bg-[#eef2ef] px-2 py-0.5 text-[#42544d]">
          ♿ {compact ? "Niskop." : "Niskopodłogowy"}
        </span>
      )}

      {info.stuck && (
        <span className="inline-flex items-center rounded-full bg-[#fce6dc] px-2 py-0.5 text-[#9a3b1e]">
          ⚠️ Stoi w korku
        </span>
      )}

      {typeof info.id === "number" && !compact && (
        <Link
          href={`/pojazd/${info.id}`}
          className="rounded-full bg-white px-2 py-0.5 text-[#29725a] ring-1 ring-[#d3e2da] transition hover:bg-[#edf6f1]"
        >
          Śledź na mapie →
        </Link>
      )}
    </div>
  );
}
