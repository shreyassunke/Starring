import type { Metadata } from "next";
import { ActorProfile } from "@/components/actor-profile";
import { Page } from "@/components/page";
import { seed } from "@/lib/collection";

export function generateStaticParams() {
  return seed.actors.map((a) => ({ slug: a.id }));
}

export async function generateMetadata({ params }: PageProps<"/actors/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const actor = seed.actors.find((a) => a.id === slug);
  return actor ? { title: actor.name, description: actor.tagline } : { title: "Actor" };
}

export default async function ActorPage({ params }: PageProps<"/actors/[slug]">) {
  const { slug } = await params;
  return (
    <Page>
      <ActorProfile slug={slug} />
    </Page>
  );
}
