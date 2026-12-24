import type { Metadata } from "next";
import { Page } from "@/components/page";
import actors from "../../../data/actors.json";
import credits from "../../../data/portrait-credits.json";

export const metadata: Metadata = { title: "About and credits" };

export default function AboutPage() {
  return (
    <Page>
      <h1 className="text-[clamp(36px,6vw,56px)]">About Starring</h1>
      <div className="mt-6 max-w-[62ch] space-y-4">
        <p>
          Starring collects the scenes that define great screen actors. Swipe through the reels, open an
          actor’s profile, and log the scenes you’ve seen.
        </p>
        <p>With an account, your logbook and anything you add are saved to it. Without one, they
          stay in your browser.</p>
        <h2 className="pt-6 text-[30px]">Credits</h2>
        <p>
          Film lists, awards and the facts in biographies come from{" "}
          <a href="https://www.wikidata.org/" className="underline underline-offset-4">
            Wikidata
          </a>
          , which anyone can correct. Summaries are shortened from{" "}
          <a href="https://en.wikipedia.org/" className="underline underline-offset-4">
            Wikipedia
          </a>{" "}
          under{" "}
          <a href="https://creativecommons.org/licenses/by-sa/4.0/" className="underline underline-offset-4">
            CC BY-SA 4.0
          </a>
          . Each profile links to its sources. Starring adds only the scenes.
        </p>
        <a href="https://www.themoviedb.org/" className="inline-flex min-h-11 items-center">
          {/* eslint-disable-next-line @next/next/no-img-element -- a vector file has nothing to optimize */}
          <img src="/tmdb.svg" alt="The Movie Database (TMDB)" width={110} height={14} className="h-3.5 w-auto" />
        </a>
        <p>
          Posters, stills, cast lists, film details and some headshots come from TMDB. This product uses the TMDB API but is not endorsed or
          certified by TMDB.
        </p>
        <p>
          The collection’s clips are embedded from YouTube and belong to their owners. Starring never hosts or copies
          them. Links and files you add yourself are visible only to you, so only add what you have the right to use.
        </p>
        <h2 className="pt-6 text-[30px]">Portraits</h2>
        <p>
          Photos from Wikimedia Commons, cropped and shown in black and white. These are for the actors in the
          collection. For everyone else, the credit is under the photo on their profile.
        </p>
      </div>
      <ul className="mt-4 max-w-[62ch] divide-y divide-line">
        {actors.map(({ id, name }) => {
          const credit = Object.entries(credits).find(([actorId]) => actorId === id)?.[1];
          return (
            credit && (
              <li key={id} className="py-2.5 text-[15px]">
                <a href={credit.source} className="underline underline-offset-4">
                  {name}
                </a>{" "}
                <span className="text-mute">
                  by {credit.author},{" "}
                  {credit.licenseUrl ? (
                    <a href={credit.licenseUrl} className="underline underline-offset-4">
                      {credit.license}
                    </a>
                  ) : (
                    credit.license
                  )}
                </span>
              </li>
            )
          );
        })}
      </ul>
    </Page>
  );
}
