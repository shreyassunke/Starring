"use client";

import Link from "next/link";
import { useState } from "react";
import { type CastMember, toActor } from "@/lib/catalogue";
import { Portrait } from "./portrait";

const SHOWN_AT_FIRST = 16;

/** Who is in a film. Those with a profile come first and link to it. */
export function FilmCast({ cast }: { cast: CastMember[] }) {
  const [all, setAll] = useState(false);
  if (!cast.length) return null;
  return (
    <section className="mt-14">
      <h2 className="mb-5 text-[30px]">Cast</h2>
      <ul className="cast-grid">
        {(all ? cast : cast.slice(0, SHOWN_AT_FIRST)).map((member, i) => (
          <li key={member.slug ?? `${member.name} ${i}`}>
            {member.slug ? (
              <Link href={`/actors/${member.slug}`} prefetch={false} className="group block">
                <Member member={member} />
              </Link>
            ) : (
              <Member member={member} />
            )}
          </li>
        ))}
      </ul>
      {!all && cast.length > SHOWN_AT_FIRST && (
        <button type="button" onClick={() => setAll(true)} className="pill mt-8">
          Show all {cast.length} people
        </button>
      )}
    </section>
  );
}

function Member({ member: { slug, name, role, portraitPath } }: { member: CastMember }) {
  return (
    <>
      {/* Someone without a profile has no picture chosen by the viewer either, so any name that isn't a slug will do. */}
      <Portrait actor={toActor({ slug: slug ?? `not a slug: ${name}`, name, regions: [], tmdbId: null, portraitPath })} sizes="(width >= 760px) 160px, 31vw" />
      <span className="mt-2.5 block font-display text-[18px] leading-tight wrap-anywhere underline-offset-4 group-hover:underline">{name}</span>
      {role && <span className="mt-1 block text-[14px] leading-snug text-mute wrap-anywhere">{role}</span>}
    </>
  );
}
