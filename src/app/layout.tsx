import type { Metadata, Viewport } from "next";
import { Noto_Sans_Devanagari, Outfit, Plus_Jakarta_Sans } from "next/font/google";
import { BackgroundWatermark } from "@/components/brand/BackgroundWatermark";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans",
  display: "swap",
});

const outfit = Outfit({
  subsets: ["latin"],
  weight: ["600", "700", "800", "900"],
  variable: "--font-display",
  display: "swap",
});

const devanagari = Noto_Sans_Devanagari({
  subsets: ["devanagari"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-devanagari",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "OD Fun — Play • Bet • Win | Cricket & Role Management Portal",
    template: "%s | OD Fun",
  },
  description:
    "OD Fun is an energetic, mobile-first, Hindi-English cricket and multi-level role management platform.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#06122E",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="hi" className={`${plusJakarta.variable} ${outfit.variable} ${devanagari.variable}`}>
      <body className="relative min-h-screen bg-[var(--background)] text-[var(--foreground)] antialiased">
        <BackgroundWatermark />
        {children}
      </body>
    </html>
  );
}
