"use client";

import { useParams } from "next/navigation";
import { ActorProfile } from "@/components/actor-profile";
import { Page } from "@/components/page";

/** The catalogue can't be reached. The profile and scenes don't need it, so they still show. */
export default function ActorError({ retry }: { error: unknown; retry: () => void }) {
  const { slug } = useParams<{ slug: string }>();
  return (
    <Page>
      <ActorProfile slug={slug} person="unavailable" today={new Date().toISOString().slice(0, 10)} />
      <section className="mt-12">
        <h2 className="text-[30px]">Filmography</h2>
        <p className="mt-3 text-mute">The film list couldn’t be loaded.</p>
        <button type="button" onClick={() => retry()} className="pill mt-4">
          Try again
        </button>
      </section>
    </Page>
  );
}
