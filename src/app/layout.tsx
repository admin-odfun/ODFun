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
    default: "OD Fun — खेल, कॉइन वॉलेट एवं सुरक्षित प्रबंधन पोर्टल",
    template: "%s | OD Fun",
  },
  description:
    "OD Fun एक आधुनिक, मोबाइल-प्रथम, हिंदी 5-स्तरीय भूमिका, कॉइन वॉलेट एवं P&L प्रबंधन पोर्टल है।",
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
