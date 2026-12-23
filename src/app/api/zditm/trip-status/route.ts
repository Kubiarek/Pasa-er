import { NextRequest, NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/rate-limit";
import { getRailRealtimeTripUpdates, getRailTripRealtimeUpdate } from "@/lib/rail/realtime";
import { isDangerousObjectKey, sanitizeTextInput } from "@/lib/security";
import { getRealtimeTripUpdates } from "@/lib/zditm/realtime";
import { warsawClock } from "@/lib/zditm/service-date";
import { getLiveVehicles, indexVehiclesByTripId } from "@/lib/zditm/vehicles";

export const dynamic = "force-dynamic";

type TripStatusQuery = {
  tripId: string;
  mode?: string;
  serviceDate?: string;
};

export type TripLiveStatus = {
  cancelled: boolean;
  delaySeconds: number | null;
  hasLiveRadar: boolean;
};

/**
 * Lekki, bezbazodanowy endpoint sprawdzający na żywo status konkretnych kursów (`tripExternalId`)
 * w GTFS-RT (ZDiTM + kolej PKP PLK) oraz na radarze GPS ZDiTM.
 * Eliminuje fałszywe alarmy „odwołany kurs” z innych niezwiązanych linii w oknie wyszukiwania.
 */
export async function POST(request: NextRequest) {
  const rl = checkRateLimit(request, "zditm-trip-status", 120, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Zbyt wiele zapytań. Spróbuj ponownie za chwilę." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  let body: { trips?: unknown };
  try {
    body = (await request.json()) as { trips?: unknown };
  } catch {
    return NextResponse.json({ error: "Nieprawidłowy JSON." }, { status: 400 });
  }

  const rawTrips = Array.isArray(body.trips) ? body.trips : [];
  const trips: TripStatusQuery[] = [];
  const seen = new Set<string>();

  for (const item of rawTrips) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const tripId = sanitizeTextInput(rec.tripId, 128);
    if (!tripId || isDangerousObjectKey(tripId) || seen.has(tripId)) continue;
    seen.add(tripId);
    trips.push({
      tripId,
      mode: typeof rec.mode === "string" ? rec.mode.toUpperCase() : "BUS",
      serviceDate: typeof rec.serviceDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rec.serviceDate) ? rec.serviceDate : undefined,
    });
    if (trips.length >= 30) break;
  }

  if (trips.length === 0) {
    return NextResponse.json(
      { statuses: {}, fetchedAt: new Date().toISOString() },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }

  const needsZditm = trips.some((t) => t.mode !== "TRAIN");
  const needsRail = trips.some((t) => t.mode === "TRAIN");
  const todayCompact = warsawClock().dateKey.replace(/-/g, "");

  try {
    const [zditmRt, vehiclesSnap, railRt] = await Promise.all([
      needsZditm ? getRealtimeTripUpdates().catch(() => null) : Promise.resolve(null),
      needsZditm ? getLiveVehicles().catch(() => null) : Promise.resolve(null),
      needsRail ? getRailRealtimeTripUpdates().catch(() => null) : Promise.resolve(null),
    ]);

    const vehiclesByTrip = vehiclesSnap ? indexVehiclesByTripId(vehiclesSnap) : null;
    const statuses = Object.create(null) as Record<string, TripLiveStatus>;

    for (const q of trips) {
      if (q.mode === "TRAIN") {
        const dateCompact = q.serviceDate ? q.serviceDate.replace(/-/g, "") : todayCompact;
        const update = getRailTripRealtimeUpdate(railRt?.updates, q.tripId, dateCompact);
        const firstStopDelay = update?.sortedStops.find((s) => s.delaySeconds !== null)?.delaySeconds ?? null;
        const allStopsSkipped = Boolean(
          update && update.sortedStops.length > 0 && update.sortedStops.every((s) => s.cancelled),
        );
        statuses[q.tripId] = {
          cancelled: Boolean(update?.cancelled || allStopsSkipped),
          delaySeconds: update ? (update.tripDelaySeconds ?? firstStopDelay) : null,
          hasLiveRadar: Boolean(update),
        };
      } else {
        const update = zditmRt?.updates.get(q.tripId);
        const vehicle = vehiclesByTrip?.get(q.tripId);
        const firstStopDelay = update?.sortedStops.find((s) => s.delaySeconds !== null)?.delaySeconds ?? null;
        const allStopsSkipped = Boolean(
          update && update.sortedStops.length > 0 && update.sortedStops.every((s) => s.cancelled),
        );
        const hasLiveRadar = Boolean(vehicle);
        statuses[q.tripId] = {
          cancelled: Boolean(update?.cancelled || allStopsSkipped),
          delaySeconds: hasLiveRadar ? (vehicle?.delaySeconds ?? update?.tripDelaySeconds ?? firstStopDelay ?? null) : null,
          hasLiveRadar,
        };
      }
    }

    return NextResponse.json(
      {
        statuses,
        fetchedAt: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch {
    return NextResponse.json(
      { statuses: {}, error: "Nie udało się sprawdzić statusu kursów." },
      { status: 502 },
    );
  }
}
