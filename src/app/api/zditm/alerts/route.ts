import { NextRequest, NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/rate-limit";
import { getServiceAlerts } from "@/lib/zditm/alerts";
import { getActiveCancelledTripsOverview, peekCancelledTripsOverviewCache } from "@/lib/zditm/cancelled-overview";
import { zditm } from "@/lib/zditm/config";

export const dynamic = "force-dynamic";

const CANCELLED_OVERVIEW_TIMEOUT_MS = 2500;

/** Nie blokuje odpowiedzi alertów: po timeoucie zwraca ostatni cache albo pustą listę. */
async function getCancelledWithTimeout() {
  const timeout = new Promise<null>((resolve) => {
    setTimeout(() => resolve(null), CANCELLED_OVERVIEW_TIMEOUT_MS);
  });
  const result = await Promise.race([getActiveCancelledTripsOverview().catch(() => []), timeout]);
  return result ?? peekCancelledTripsOverviewCache() ?? [];
}

export async function GET(request: NextRequest) {
  const rl = checkRateLimit(request, "zditm-alerts", 120, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { alerts: [], cancelledTrips: [], error: "Zbyt wiele zapytań. Spróbuj ponownie za chwilę." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  const includeCancelled = request.nextUrl.searchParams.get("includeCancelled") !== "0";
  try {
    const [snapshot, cancelledTrips] = await Promise.all([
      getServiceAlerts(),
      includeCancelled ? getCancelledWithTimeout() : Promise.resolve([]),
    ]);
    return NextResponse.json(
      {
        ...snapshot,
        cancelledTrips,
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=30, stale-while-revalidate=90",
        },
      },
    );
  } catch {
    return NextResponse.json(
      {
        source: zditm.agency,
        fetchedAt: new Date().toISOString(),
        alerts: [],
        cancelledTrips: [],
        error: "Nie udało się pobrać bieżących komunikatów ZDiTM.",
      },
      { status: 502 },
    );
  }
}
