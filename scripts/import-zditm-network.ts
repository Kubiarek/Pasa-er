import "dotenv/config";

import { db } from "../src/lib/db";
import { syncZditmNetwork } from "../src/lib/zditm/import-network";
import { emitGithubAnnotation, sanitizeErrorMessage, sleep, waitForDatabase } from "./wait-for-db";

const MAX_IMPORT_ATTEMPTS = 2;

async function main() {
  await waitForDatabase();

  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_IMPORT_ATTEMPTS; attempt += 1) {
    try {
      const result = await syncZditmNetwork({ force: true });
      if (result.status === "imported") {
        const msg = `Zaimportowano: ${result.stops} przystanków, ${result.routes} linii, ${result.trips} kursów i ${result.stopTimes} odjazdów ZDiTM (ważność: ${result.validFrom ?? "?"} – ${result.validUntil ?? "?"}).`;
        console.log(msg);
        emitGithubAnnotation("notice", msg);
      } else {
        console.log(result.reason);
        emitGithubAnnotation("notice", result.reason);
      }
      return;
    } catch (error) {
      lastError = error;
      const safeMsg = sanitizeErrorMessage(error instanceof Error ? error.message : String(error));
      console.error(`Import ZDiTM attempt ${attempt}/${MAX_IMPORT_ATTEMPTS} failed: ${safeMsg}`);
      if (attempt < MAX_IMPORT_ATTEMPTS) {
        console.log("Retrying ZDiTM GTFS import in 15s...");
        await sleep(15_000);
      }
    }
  }

  const finalMsg = sanitizeErrorMessage(lastError instanceof Error ? lastError.message : String(lastError));
  emitGithubAnnotation("error", `ZDiTM GTFS import failed: ${finalMsg}`);
  throw lastError;
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
