import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Pasażer — komunikacja Szczecin",
    short_name: "Pasażer",
    description:
      "Błyskawiczny planer podróży, mapa pojazdów GPS na żywo, zatłoczenie, biletomaty i realne odjazdy ZDiTM Szczecin.",
    start_url: "/",
    scope: "/",
    dir: "ltr",
    display: "standalone",
    orientation: "portrait-primary",
    prefer_related_applications: false,
    background_color: "#0B0D10",
    theme_color: "#0B0D10",
    lang: "pl",
    categories: ["navigation", "travel", "utilities"],
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "Zaplanuj trasę",
        short_name: "Planer",
        description: "Wyszukaj najszybsze połączenie ZDiTM",
        url: "/",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
      {
        name: "Mapa na żywo",
        short_name: "Mapa",
        description: "Zobacz bieżące autobusy i tramwaje GPS",
        url: "/na-zywo",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
  };
}
