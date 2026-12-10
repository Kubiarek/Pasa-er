import { NextResponse } from "next/server";

import { getServiceAlerts } from "@/lib/zditm/alerts";
import { zditm } from "@/lib/zditm/config";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snapshot = await getServiceAlerts();
    return NextResponse.json(snapshot, {
      headers: {
        "Cache-Control": "public, s-maxage=45, stale-while-revalidate=120",
      },
    });
  } catch {
    return NextResponse.json(
      {
        source: zditm.agency,
        fetchedAt: new Date().toISOString(),
        alerts: [],
        error: "Nie udało się pobrać bieżących komunikatów ZDiTM.",
      },
      { status: 502 },
    );
  }
}
