import { NextRequest, NextResponse } from "next/server";

import { getTransitNetwork } from "@/lib/zditm/gtfs";
import { zditm } from "@/lib/zditm/config";

export async function GET(request: NextRequest) {
  try {
    const network = await getTransitNetwork();
    const line = request.nextUrl.searchParams.get("line");
    const shape = line ? network.shapesByLine.get(line) ?? null : null;

    return NextResponse.json(
      {
        source: zditm.agency,
        stops: network.stops,
        routes: network.routes,
        shape,
      },
      { headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" } },
    );
  } catch {
    return NextResponse.json({ error: "Nie udało się pobrać danych sieci ZDiTM." }, { status: 502 });
  }
}
