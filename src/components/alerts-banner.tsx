"use client";

import { useEffect, useState } from "react";

type AlertItem = {
  id: string;
  header: string;
  description: string;
  effectLabel: string;
  severity: "high" | "medium" | "info";
  url: string | null;
};

export function AlertsBanner() {
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch("/api/zditm/alerts");
        if (!response.ok) return;
        const payload = (await response.json()) as { alerts: AlertItem[] };
        if (active) setAlerts(payload.alerts ?? []);
      } catch {
        // Nie blokuj strony przy braku komunikatów
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  if (alerts.length === 0) return null;

  const hasHigh = alerts.some((alert) => alert.severity === "high");

  return (
    <div
      className={`mb-5 rounded-2xl border px-4 py-3 text-sm transition ${
        hasHigh
          ? "border-[#e7c4b5] bg-[#fff5f0] text-[#7c321c]"
          : "border-[#e5d8b8] bg-[#fffbf0] text-[#6d5015]"
      }`}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-3 text-left font-semibold"
      >
        <span className="flex items-center gap-2">
          <span aria-hidden="true">{hasHigh ? "⚠️" : "ℹ️"}</span>
          <span>
            {alerts.length === 1
              ? `1 aktywny komunikat ZDiTM: ${alerts[0].header}`
              : `${alerts.length} aktywne komunikaty o utrudnieniach ZDiTM w Szczecinie`}
          </span>
        </span>
        <span className="shrink-0 text-xs underline underline-offset-2">
          {expanded ? "Ukryj" : "Szczegóły"}
        </span>
      </button>

      {expanded && (
        <div className="mt-3 space-y-2.5 border-t border-current/15 pt-3">
          {alerts.map((alert) => (
            <article key={alert.id} className="rounded-xl bg-white/70 p-3 text-[#14211d]">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                    alert.severity === "high"
                      ? "bg-[#f8dcd1] text-[#8d351b]"
                      : "bg-[#f5ebd0] text-[#73510f]"
                  }`}
                >
                  {alert.effectLabel}
                </span>
                <h3 className="font-semibold">{alert.header}</h3>
              </div>
              {alert.description && (
                <p className="mt-1.5 text-xs leading-5 text-[#495751]">{alert.description}</p>
              )}
              {alert.url && (
                <a
                  href={alert.url}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1.5 inline-block text-xs font-semibold text-[#29725a] hover:underline"
                >
                  Czytaj komunikat ZDiTM ↗
                </a>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
