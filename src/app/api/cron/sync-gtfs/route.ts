import { NextRequest, NextResponse } from "next/server";

import { syncZditmNetwork } from "@/lib/zditm/import-network";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function isAuthorized(request: NextRequest): boolean {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) return false;
  const authHeader = request.headers.get("authorization");
  if (authHeader === `Bearer ${expected}`) return true;
  const querySecret = request.nextUrl.searchParams.get("secret");
  return querySecret === expected;
}

async function handleSync(request: NextRequest) {
  if (!process.env.CRON_SECRET?.trim()) {
    return NextResponse.json(
      { error: "CRON_SECRET nie jest skonfigurowany w zmiennych środowiskowych." },
      { status: 503 },
    );
  }
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Brak autoryzacji." }, { status: 401 });
  }

  const force = request.nextUrl.searchParams.get("force") === "1";
  try {
    const result = await syncZditmNetwork({ force });
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Nieznany błąd synchronizacji GTFS.";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}

export async function GET(request: NextRequest) {
  return handleSync(request);
}

export async function POST(request: NextRequest) {
  return handleSync(request);
}
