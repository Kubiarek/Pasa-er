export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startZditmAutoSync } = await import("@/lib/zditm/auto-sync");
    startZditmAutoSync();
  }
}
