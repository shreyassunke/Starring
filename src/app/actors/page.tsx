import type { Metadata } from "next";
import { ActorsGallery } from "@/components/actors-gallery";
import { Page } from "@/components/page";

export const metadata: Metadata = { title: "Actors" };

export default function ActorsPage() {
  return (
    <Page>
      <h1 className="text-[clamp(36px,6vw,56px)]">The actors</h1>
      <p className="mt-3 max-w-[58ch] text-mute">
        Performers whose scenes changed their cinema, from Hollywood to Chennai, Kochi, Mumbai, Seoul and
        Tokyo.
      </p>
      <ActorsGallery />
    </Page>
  );
}
