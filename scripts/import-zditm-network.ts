import "dotenv/config";

import { db } from "../src/lib/db";
import { syncZditmNetwork } from "../src/lib/zditm/import-network";

async function main() {
  const result = await syncZditmNetwork({ force: true });
  if (result.status === "imported") {
    console.log(
      `Zaimportowano: ${result.stops} przystanków, ${result.routes} linii, ${result.trips} kursów i ${result.stopTimes} odjazdów ZDiTM (ważność: ${result.validFrom ?? "?"} – ${result.validUntil ?? "?"}).`,
    );
  } else {
    console.log(result.reason);
  }
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
