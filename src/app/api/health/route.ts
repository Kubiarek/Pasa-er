import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { polishRailConfig } from "@/lib/rail/config";
import { checkRateLimit } from "@/lib/rate-limit";
import { zditm } from "@/lib/zditm/config";
import { warsawClock } from "@/lib/zditm/service-date";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const rl = checkRateLimit(request, "health", 60, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { status: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec), "Cache-Control": "no-store" } },
    );
  }
  try {
    const [feed, railFeed] = await Promise.all([
      db.transitFeed.findUnique({
        where: { provider_city: { provider: zditm.agency, city: "Szczecin" } },
        select: {
          importedAt: true,
          validFrom: true,
          validUntil: true,
          _count: { select: { stops: true, routes: true, trips: true } },
        },
      }),
      db.transitFeed.findUnique({
        where: { provider_city: { provider: polishRailConfig.provider, city: polishRailConfig.region } },
        select: {
          importedAt: true,
          validFrom: true,
          validUntil: true,
          _count: { select: { stops: true, routes: true, trips: true, routeShapes: true } },
        },
      }),
    ]);

    const today = warsawClock().date;
    const isFresh = Boolean(feed && feed._count.trips > 0 && (!feed.validUntil || feed.validUntil >= today));
    const isRailFresh = Boolean(
      railFeed && railFeed._count.trips > 0 && (!railFeed.validUntil || railFeed.validUntil >= today),
    );

    return NextResponse.json(
      {
        status: isFresh ? "ok" : "degraded",
        database: "connected",
        gtfs: feed
          ? {
              importedAt: feed.importedAt.toISOString(),
              validFrom: feed.validFrom ? feed.validFrom.toISOString().slice(0, 10) : null,
              validUntil: feed.validUntil ? feed.validUntil.toISOString().slice(0, 10) : null,
              stops: feed._count.stops,
              routes: feed._count.routes,
              trips: feed._count.trips,
              isFresh,
            }
          : null,
        railGtfs: railFeed
          ? {
              importedAt: railFeed.importedAt.toISOString(),
              validFrom: railFeed.validFrom ? railFeed.validFrom.toISOString().slice(0, 10) : null,
              validUntil: railFeed.validUntil ? railFeed.validUntil.toISOString().slice(0, 10) : null,
              stops: railFeed._count.stops,
              routes: railFeed._count.routes,
              trips: railFeed._count.trips,
              shapes: railFeed._count.routeShapes,
              isFresh: isRailFresh,
            }
          : null,
      },
      { status: isFresh ? 200 : 503, headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { status: "error", database: "unreachable", gtfs: null, railGtfs: null },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
