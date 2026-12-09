"use client";

import { useEffect, useState } from "react";

import { LiveMap } from "./live-map";
import { LiveVehicles } from "./live-vehicles";

export type LiveVehicleItem = {
  id: number;
  fleetNumber: string | null;
  line: string;
  mode: string | null;
  lowFloor: boolean | null;
  occupancyStatus: string | null;
  ticketMachine: { cards: boolean; coins: boolean } | null;
  stuck: boolean;
  headsign: string | null;
  nextStop: string | null;
  delayMinutes: number | null;
  position: { latitude: number; longitude: number };
  updatedAt: string | null;
};

export type LiveVehiclesPayload = {
  source: string;
  fetchedAt: string;
  vehicles: LiveVehicleItem[];
};

export function LiveDashboard() {
  const [vehiclesData, setVehiclesData] = useState<LiveVehiclesPayload | null>(null);
  const [vehiclesError, setVehiclesError] = useState(false);

  useEffect(() => {
    let active = true;

    async function loadVehicles() {
      try {
        const response = await fetch("/api/zditm/vehicles", { cache: "no-store" });
        if (!response.ok) throw new Error("Request failed");
        const nextData: LiveVehiclesPayload = await response.json();
        if (active) {
          setVehiclesData(nextData);
          setVehiclesError(false);
        }
      } catch {
        if (active) setVehiclesError(true);
      }
    }

    void loadVehicles();
    const intervalId = window.setInterval(() => void loadVehicles(), 10_000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, []);

  return (
    <>
      <LiveMap vehicles={vehiclesData?.vehicles ?? null} vehiclesError={vehiclesError} />
      <LiveVehicles data={vehiclesData} error={vehiclesError} />
    </>
  );
}
