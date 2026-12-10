import "dotenv/config";

import { db } from "../src/lib/db";
import { syncPolishRailNetwork } from "../src/lib/rail/import-rail";

async function main() {
  const force = process.argv.includes("--force");
  const startedAt = Date.now();
  const result = await syncPolishRailNetwork({ force });
  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);

  if (result.status === "skipped") {
    console.log(`Pominięto import kolei (${elapsedSec}s): ${result.reason}`);
    return;
  }

  console.log(
    `Zaimportowano kolej Zachodniopomorskie (${elapsedSec}s): ${result.stops} peronów/stacji, ${result.routes} linii, ${result.trips} kursów, ${result.stopTimes} odjazdów, ${result.shapes} przebiegów torów (ważne: ${result.validFrom}..${result.validUntil}).`,
  );
}

main()
  .catch((error) => {
    console.error("Błąd importu GTFS kolei:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
