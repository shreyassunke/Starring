import type { Metadata } from "next";
import { Page } from "@/components/page";

export const metadata: Metadata = { title: "About and credits" };

export default function AboutPage() {
  return (
    <Page>
      <h1 className="text-[clamp(36px,6vw,56px)]">About Cinemax</h1>
      <div className="mt-6 max-w-[62ch] space-y-4">
        <p>
          Cinemax collects the scenes that define great screen actors. Swipe through the reels, open an
          actor’s profile, and log the scenes you’ve seen.
        </p>
        <p>Your logbook and anything you add are saved only in this browser.</p>
        <h2 className="pt-6 text-[30px]">Credits</h2>
        <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
        <p>Clips are embedded from YouTube and belong to their owners. Cinemax never hosts or copies them.</p>
      </div>
    </Page>
  );
}
