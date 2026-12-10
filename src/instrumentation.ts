export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const [{ startZditmAutoSync }, { prewarmGtfsShapes }] = await Promise.all([
      import("@/lib/zditm/auto-sync"),
      import("@/lib/zditm/gtfs"),
    ]);
    // Na Vercel Serverless import w tle obsługuje GitHub Actions / cron; na zwykłym serwerze i lokalnie działa auto-sync.
    if (process.env.VERCEL !== "1") {
      startZditmAutoSync();
    }
    // Rozgrzej polilinie GTFS w tle przy starcie instancji, żeby mini-mapy otwierały się natychmiast
    prewarmGtfsShapes();
  }
}
