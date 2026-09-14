/**
 * Jedno źródło prawdy o danych ZDiTM.
 * Kolejne miasta dostaną własne pliki konfiguracji i adaptery.
 */
export const zditm = {
  agency: "ZDiTM Szczecin",
  attributionUrl: "https://www.zditm.szczecin.pl/pl/zditm/dla-programistow/gtfs",
  license: "CC0-1.0",
  feeds: {
    staticSchedule: "https://www.zditm.szczecin.pl/storage/gtfs/gtfs.zip",
    tripUpdates: "https://www.zditm.szczecin.pl/storage/gtfs/gtfs-rt-trips.pb",
    vehiclePositions: "https://www.zditm.szczecin.pl/storage/gtfs/gtfs-rt-vehicles.pb",
    alerts: "https://www.zditm.szczecin.pl/storage/gtfs/gtfs-rt-alerts.pb",
    vehiclesJson: "https://www.zditm.szczecin.pl/api/v2/vehicles",
  },
  refreshIntervalsSeconds: {
    tripUpdates: 10,
    vehiclePositions: 10,
    alerts: 60,
  },
} as const;
