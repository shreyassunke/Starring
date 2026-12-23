import type { Metadata } from "next";
import { AddForms } from "@/components/add-forms";
import { Page } from "@/components/page";
import { WhereSaved } from "@/components/save-status";
import { toActor } from "@/lib/catalogue";
import { seed } from "@/lib/collection";
import type { Actor } from "@/lib/schema";
import { findPerson } from "@/server/catalogue";
import { getDb } from "@/server/db";
import { withPortraits } from "@/server/tmdb";

export const metadata: Metadata = { title: "Add" };

/** An actor from the catalogue. The rest are already in the browser, so a failure only leaves this one out. */
async function loadActor(slug: string): Promise<Actor | undefined> {
  if (slug.endsWith("-x") || seed.actors.some((a) => a.id === slug)) return undefined;
  try {
    const found = await findPerson(await getDb(), slug);
    const [person] = await withPortraits(found ? [found] : []);
    return person && toActor(person);
  } catch (error) {
    console.error(`Loading ${slug} for the Add page failed:`, error);
  }
}

export default async function AddPage({ searchParams }: PageProps<"/add">) {
  const { actor } = await searchParams;
  const slug = typeof actor === "string" ? actor : undefined;
  return (
    <Page>
      <h1 className="text-[clamp(36px,6vw,56px)]">Grow the collection</h1>
      <p className="mt-3 max-w-[58ch] text-mute">
        Add any actor from any cinema, then pin the scenes that made them. They join your
        reels feed straight away.
      </p>
      <WhereSaved className="mt-1" />
      <AddForms initialActorId={slug} catalogueActor={slug ? await loadActor(slug) : undefined} />
    </Page>
  );
}
