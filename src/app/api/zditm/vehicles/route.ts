import { NextResponse } from "next/server";

import { zditm } from "@/lib/zditm/config";

const FETCH_TIMEOUT_MS = 10_000;

type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Publiczny, znormalizowany widok bieżących pojazdów ZDiTM.
 * Przeglądarka rozmawia wyłącznie z naszym API, więc później możemy dodać
 * cache oraz monitoring bez zmieniania aplikacji po stronie użytkownika.
 */
export async function GET() {
  try {
    const response = await fetch(zditm.feeds.vehiclesJson, {
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "User-Agent": "Pasazer/0.1 (development)",
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error("ZDiTM returned an unsuccessful response");
    }

    const payload: unknown = await response.json();
    const rawVehicles = isRecord(payload) && Array.isArray(payload.data) ? payload.data : [];

    const vehicles = rawVehicles.flatMap((item) => {
      if (!isRecord(item)) return [];

      const line = isRecord(item.line) ? item.line : {};
      const vehicle = isRecord(item.vehicle) ? item.vehicle : {};
      const trip = isRecord(item.trip) ? item.trip : {};
      const nextStop = isRecord(item.next_stop) ? item.next_stop : {};
      const position = isRecord(item.position) ? item.position : {};
      const delay = isRecord(item.delay) ? item.delay : {};

      const id = asNumber(vehicle.id);
      const lineNumber = asString(line.number);
      const latitude = asNumber(position.latitude);
      const longitude = asNumber(position.longitude);

      if (id === null || lineNumber === null || latitude === null || longitude === null) {
        return [];
      }

      return [{
        id,
        fleetNumber: asString(vehicle.number),
        line: lineNumber,
        mode: asString(vehicle.type),
        headsign: asString(trip.headsign),
        nextStop: asString(nextStop.name),
        position: { latitude, longitude },
        delayMinutes: asNumber(delay.minutes),
        updatedAt: asString(item.updated_at),
      }];
    });

    return NextResponse.json(
      {
        source: zditm.agency,
        fetchedAt: new Date().toISOString(),
        vehicles,
      },
      {
        headers: {
          // ZDiTM odświeża pozycje mniej więcej co 10 sekund.
          "Cache-Control": "public, s-maxage=8, stale-while-revalidate=20",
        },
      },
    );
  } catch {
    return NextResponse.json(
      {
        error: "Nie udało się pobrać bieżących danych pojazdów.",
        source: zditm.agency,
      },
      { status: 502 },
    );
  }
}
