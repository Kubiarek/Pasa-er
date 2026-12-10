import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";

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
  themeColor: "#29725a",
};

export const metadata: Metadata = {
  title: "Pasażer — komunikacja Szczecin",
  description:
    "Błyskawiczny planer podróży, mapa pojazdów GPS na żywo, zatłoczenie, biletomaty i realne odjazdy ZDiTM Szczecin.",
  applicationName: "Pasażer",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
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

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="pl"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0">
        <NavigationTracker />
        {children}
        <MobileBottomNav />
        <PwaRuntime />
      </body>
    </html>
  );
}
