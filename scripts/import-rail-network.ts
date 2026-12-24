import "dotenv/config";

import { db } from "../src/lib/db";
import { syncPolishRailNetwork } from "../src/lib/rail/import-rail";
import { emitGithubAnnotation, sanitizeErrorMessage, sleep, waitForDatabase } from "./wait-for-db";

const MAX_IMPORT_ATTEMPTS = 2;

async function main() {
  const force = process.argv.includes("--force");
  await waitForDatabase();

  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_IMPORT_ATTEMPTS; attempt += 1) {
    const startedAt = Date.now();
    try {
      const result = await syncPolishRailNetwork({ force });
      const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);

      if (result.status === "skipped") {
        const msg = `Pominięto import kolei (${elapsedSec}s): ${result.reason}`;
        console.log(msg);
        emitGithubAnnotation("notice", msg);
        return;
      }

      const msg = `Zaimportowano kolej Zachodniopomorskie (${elapsedSec}s): ${result.stops} peronów/stacji, ${result.routes} linii, ${result.trips} kursów, ${result.stopTimes} odjazdów, ${result.shapes} przebiegów torów (ważne: ${result.validFrom}..${result.validUntil}).`;
      console.log(msg);
      emitGithubAnnotation("notice", msg);
      return;
    } catch (error) {
      lastError = error;
      const safeMsg = sanitizeErrorMessage(error instanceof Error ? error.message : String(error));
      console.error(`Import kolei attempt ${attempt}/${MAX_IMPORT_ATTEMPTS} failed: ${safeMsg}`);
      if (attempt < MAX_IMPORT_ATTEMPTS) {
        console.log("Retrying Rail GTFS import in 15s...");
        await sleep(15_000);
      }
    }
  }

  const finalMsg = sanitizeErrorMessage(lastError instanceof Error ? lastError.message : String(lastError));
  emitGithubAnnotation("error", `Rail GTFS import failed: ${finalMsg}`);
  throw lastError;
}

main()
  .catch((error) => {
    console.error("Błąd importu GTFS kolei:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
