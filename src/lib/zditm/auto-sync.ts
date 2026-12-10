import { syncZditmNetwork } from "./import-network";

const SYNC_INTERVAL_MS = 6 * 3_600_000; // co 6 godzin
const INITIAL_DELAY_MS = 2_000;

const globalForSync = globalThis as unknown as {
  zditmAutoSyncStarted?: boolean;
  zditmLastCheckAt?: number;
};

async function runCheck(trigger: string) {
  globalForSync.zditmLastCheckAt = Date.now();
  try {
    const result = await syncZditmNetwork({ force: false });
    if (result.status === "imported") {
      console.info(
        `[ZDiTM auto-sync:${trigger}] Zaktualizowano rozkład: ${result.stops} przystanków, ${result.routes} linii, ${result.trips} kursów (ważny do ${result.validUntil ?? "brak daty"}).`,
      );
    } else {
      console.info(`[ZDiTM auto-sync:${trigger}] ${result.reason}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[ZDiTM auto-sync:${trigger}] Nie udało się sprawdzić/zaktualizować GTFS: ${message}`);
  }
}

/**
 * Uruchamia automatyczne sprawdzanie aktualności rozkładu GTFS ZDiTM w tle
 * (po starcie serwera oraz cyklicznie co 6 godzin).
 * Nie blokuje startu Next.js ani zamknięcia procesu (`unref()`).
 */
export function startZditmAutoSync() {
  if (globalForSync.zditmAutoSyncStarted) return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.DISABLE_GTFS_AUTO_SYNC === "true" || process.env.VERCEL === "1") return;
  if (!process.env.DATABASE_URL) return;

  globalForSync.zditmAutoSyncStarted = true;

  const startupTimer = setTimeout(() => {
    void runCheck("startup");
  }, INITIAL_DELAY_MS);
  startupTimer.unref();

  const periodicTimer = setInterval(() => {
    void runCheck("interval");
  }, SYNC_INTERVAL_MS);
  periodicTimer.unref();
}

/**
 * Pozwala endpointom w tle wywołać sprawdzenie świeżości rozkładu, jeśli dawno
 * nie było sprawdzane (np. po wygaśnięciu rozkładu w bazie).
 */
export function triggerZditmAutoSyncIfStale() {
  if (process.env.DISABLE_GTFS_AUTO_SYNC === "true" || process.env.VERCEL === "1" || !process.env.DATABASE_URL) return;
  const last = globalForSync.zditmLastCheckAt ?? 0;
  if (Date.now() - last < 15 * 60_000) return;
  void runCheck("on-demand");
}
