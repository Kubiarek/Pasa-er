import { NextResponse } from "next/server";

import { getServiceAlerts } from "@/lib/zditm/alerts";
import { getActiveCancelledTripsOverview } from "@/lib/zditm/cancelled-overview";
import { zditm } from "@/lib/zditm/config";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [snapshot, cancelledTrips] = await Promise.all([
      getServiceAlerts(),
      getActiveCancelledTripsOverview().catch(() => []),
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
