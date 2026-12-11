import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";

import { ActiveTripBanner } from "@/components/active-trip-banner";
import { MobileBottomNav } from "@/components/mobile-bottom-nav";
import { PwaRuntime } from "@/components/pwa-runtime";
import { NavigationTracker } from "@/components/smart-back";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0B0D10" },
    { media: "(prefers-color-scheme: light)", color: "#0B0D10" },
  ],
};

export const metadata: Metadata = {
  title: "Pasażer — komunikacja Szczecin",
  description:
    "Superszybki planer podróży, mapa pojazdów GPS na żywo, radar przesiadek i realne odjazdy ZDiTM Szczecin.",
  applicationName: "Pasażer",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Pasażer",
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

/**
 * Synchroniczny skrypt inicjalizacji motywu uruchamiany przed pierwszym malowaniem (zero FOUC).
 * Domyślny motyw to zawsze Dark Mode (`dark`), dopóki użytkownik jawnie nie przełączy na `light`.
 */
const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('pasazer-theme');var r=document.documentElement;if(t==='light'){r.classList.remove('dark');r.classList.add('light');}else{r.classList.remove('light');r.classList.add('dark');}}catch(e){document.documentElement.classList.add('dark');}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="pl"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} dark h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col bg-background text-foreground pb-[calc(4.25rem+env(safe-area-inset-bottom))] md:pb-0">
        <NavigationTracker />
        <ActiveTripBanner />
        {children}
        <MobileBottomNav />
        <PwaRuntime />
      </body>
    </html>
  );
}
