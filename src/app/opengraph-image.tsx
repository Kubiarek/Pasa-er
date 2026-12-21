import { ImageResponse } from "next/og";

export const alt = "Pasażer Szczecin — planer podróży ZDiTM i kolei na żywo";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          height: "100%",
          width: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: "#0B0D10",
          padding: "64px 72px",
          color: "#F3F4F6",
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
          border: "1px solid rgba(255,255,255,0.08)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "18px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              fontSize: "52px",
              fontWeight: 800,
              letterSpacing: "-0.04em",
            }}
          >
            <span>pasażer</span>
            <span style={{ color: "#10B981" }}>.</span>
          </div>
          <div
            style={{
              display: "flex",
              padding: "8px 18px",
              borderRadius: "12px",
              backgroundColor: "#14171D",
              border: "1px solid rgba(255,255,255,0.12)",
              fontSize: "20px",
              fontWeight: 700,
              letterSpacing: "0.14em",
              color: "#9CA3AF",
            }}
          >
            SZCZECIN
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          <div
            style={{
              fontSize: "54px",
              fontWeight: 800,
              lineHeight: 1.12,
              letterSpacing: "-0.03em",
              maxWidth: "960px",
            }}
          >
            Planer podróży, mapa GPS na żywo i kolej w Zachodniopomorskiem
          </div>
          <div style={{ fontSize: "26px", color: "#9CA3AF", lineHeight: 1.4 }}>
            Tramwaje i autobusy ZDiTM · Polregio · SKM Szczecin · PKP Intercity
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
          {[
            { label: "ZDiTM Live GPS", bg: "rgba(16,185,129,0.16)", border: "rgba(16,185,129,0.4)", color: "#34D399" },
            { label: "Kolej PL ↔ DE", bg: "rgba(234,88,12,0.16)", border: "rgba(234,88,12,0.4)", color: "#FB923C" },
            { label: "Radar przesiadek", bg: "rgba(59,130,246,0.16)", border: "rgba(59,130,246,0.4)", color: "#60A5FA" },
          ].map((pill) => (
            <div
              key={pill.label}
              style={{
                display: "flex",
                padding: "10px 20px",
                borderRadius: "14px",
                backgroundColor: pill.bg,
                border: `1px solid ${pill.border}`,
                color: pill.color,
                fontSize: "20px",
                fontWeight: 700,
              }}
            >
              {pill.label}
            </div>
          ))}
        </div>
      </div>
    ),
    size,
  );
}
