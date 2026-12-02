import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { business } from "@/config/business";

const funnel = localFont({
  src: "../fonts/FunnelDisplay.ttf",
  variable: "--font-funnel",
  weight: "300 800",
  display: "swap",
});

const jakarta = localFont({
  src: "../fonts/PlusJakartaSans.ttf",
  variable: "--font-jakarta",
  weight: "200 800",
  display: "swap",
});

const instrument = localFont({
  src: "../fonts/InstrumentSerif-Italic.woff2",
  variable: "--font-instrument",
  style: "italic",
  weight: "400",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: business.appName, template: `%s · ${business.appName}` },
  description: `${business.company.name}'s go-to-market engine: daily brief, leads, outreach and content.`,
  robots: { index: false, follow: false },
  icons: { icon: "/brand/mark.svg" },
};

export const viewport: Viewport = {
  themeColor: "#0B0E16",
  width: "device-width",
  initialScale: 1,
  // Lets the phone tab bar sit above the home indicator (env(safe-area-inset-bottom)).
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang={business.market.locale} className={`${funnel.variable} ${jakarta.variable} ${instrument.variable} h-full`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
