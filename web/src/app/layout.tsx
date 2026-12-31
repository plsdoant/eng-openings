import type { Metadata, Viewport } from "next";
import { Sofia_Sans_Semi_Condensed } from "next/font/google";
import { SiteAnalytics } from "@/components/SiteAnalytics";
import "./globals.css";
import "./simple.css";

// A narrow sans, like the type on a shipping label: long titles have to fit.
// Next downloads it at build time and serves it from this site.
const sofia = Sofia_Sans_Semi_Condensed({
  subsets: ["latin"],
  weight: ["400", "600"],
  variable: "--sofia",
  display: "swap",
  fallback: ["Avenir Next Condensed", "Arial Narrow", "system-ui", "sans-serif"],
});

export const metadata: Metadata = {
  title: "Engineering Openings",
  description: "Engineering internships to sort, and the applications sent so far.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

/** Before the first paint, so neither the theme nor the look flashes. */
const init = `
  try {
    var t = localStorage.getItem("eo_theme");
    if (t === "dark" || (!t && matchMedia("(prefers-color-scheme: dark)").matches))
      document.documentElement.classList.add("dark");
  } catch (e) {}
  try {
    if (localStorage.getItem("eo_look") === "simple") document.documentElement.dataset.look = "simple";
  } catch (e) {}
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={sofia.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: init }} />
      </head>
      <body>
        {children}
        <SiteAnalytics />
      </body>
    </html>
  );
}
