import type { RealtimeTripUpdate } from "@/lib/zditm/realtime";

/**
 * Dopasowuje aktualizację GTFS-RT dla kursu kolejowego z ochroną przed
 * przenoszeniem opóźnień między różnymi dniami rozkładowymi (np. nocny IC z wczoraj vs dzisiaj).
 */
export function getRailTripRealtimeUpdate(
  updates: Map<string, RealtimeTripUpdate> | null | undefined,
  tripExternalId: string,
  expectedDateCompact?: string | null,
): RealtimeTripUpdate | undefined {
  if (!updates || !tripExternalId) return undefined;
  if (expectedDateCompact) {
    const dated = updates.get(`${tripExternalId}:${expectedDateCompact}`);
    if (dated) return dated;
  }
  const untagged = updates.get(tripExternalId);
  if (!untagged) return undefined;
  if (expectedDateCompact && untagged.startDate && untagged.startDate !== expectedDateCompact) {
    return undefined;
  }
  return untagged;
}
