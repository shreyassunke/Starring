import type { Metadata, Viewport } from "next";
import { Bodoni_Moda, Jost } from "next/font/google";
import { ActorFinder } from "@/components/actor-finder";
import { Header } from "@/components/header";
import "./globals.css";

const bodoni = Bodoni_Moda({
  subsets: ["latin"],
  style: ["normal", "italic"],
  axes: ["opsz"],
  variable: "--font-bodoni",
});
const jost = Jost({ subsets: ["latin"], variable: "--font-jost" });

export const metadata: Metadata = {
  title: { default: "Starring", template: "%s · Starring" },
  description:
    "Swipe through the defining scenes of great screen actors, from Hollywood to world cinema, and log the ones you've seen.",
};

export const viewport: Viewport = {
  // The page reaches the edges of a phone's screen. The styles keep things clear of its notch and home bar.
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafaf8" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0b" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${bodoni.variable} ${jost.variable}`}>
      <body>
        <Header />
        <ActorFinder />
        {children}
      </body>
    </html>
  );
}
