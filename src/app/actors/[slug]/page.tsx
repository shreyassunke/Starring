import type { Metadata } from "next";
import { cache } from "react";
import { ActorProfile } from "@/components/actor-profile";
import { Page } from "@/components/page";
import { seed } from "@/lib/collection";
import { getDb } from "@/server/db";
import { loadPersonPage } from "@/server/person-page";

/** A day. New imports reach pages that have already been made once this passes. */
export const revalidate = 86400;

/**
 * Pages are made on their first visit. Making them during the build would open the local database
 * from several processes at once, which it can't do.
 */
export function generateStaticParams() {
  return [];
}

/** Addresses ending in "-x" are actors people added, whom only their browser knows. */
const loadPerson = cache(async (slug: string) => (slug.endsWith("-x") ? null : loadPersonPage(await getDb(), slug)));

export async function generateMetadata({ params }: PageProps<"/actors/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const actor = seed.actors.find((a) => a.id === slug);
  if (actor) return { title: actor.name, description: actor.tagline };
  // The page itself reports a failure; a missing title shouldn't get in first.
  const person = await loadPerson(slug).catch(() => null);
  return person ? { title: person.name, description: `The films and defining scenes of ${person.name}.` } : { title: "Actor" };
}

export default async function ActorPage({ params }: PageProps<"/actors/[slug]">) {
  const { slug } = await params;
  return (
    <Page>
      <ActorProfile slug={slug} person={await loadPerson(slug)} today={new Date().toISOString().slice(0, 10)} />
    </Page>
  );
}
