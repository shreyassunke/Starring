# Plan: a film catalogue that supports thousands of actors

Status: steps 1 to 5 are built (23 December 2026). Still to do: import more than a small sample, which needs `WIKIMEDIA_CONTACT`; review the clips; and step 6, which waits until the import has run cleanly by hand a few times. `CLAUDE.md` describes the result. The plan for importing many more actors is in `INGESTION_PLAN.md`, which also replaces step 6.

## Goal

The app is full of actors and their best scenes. Someone can also find any well-known actor from the cinemas we cover, see their full filmography, and add scenes to them. It must keep working at 5,000 actors, cost nothing to run at this size, and not depend on a source that could be withdrawn.

## The main decision

Keep two things apart:

- **The collection** is what Starring says: hand-picked scenes, taglines and clips. It is small, and it stays in `data/*.json`.
- **The catalogue** is facts: people, films, and who was in what. It is large and imported, and it lives in Postgres. Only the server reads it.

```
 Wikidata ──┐
            ├─> import script ──> Postgres: people, films, credits
 Commons  ──┘   (run by hand)                  │
                                               v
                                      src/server/catalogue.ts ──> actor pages (cached)
 TMDB ────────> src/server/tmdb.ts ────────────^                  /api/actors (search)
                (optional, cached, never stored)

 data/*.json ──> seed ──> useCollection() ──> reels, logbook     (unchanged)
 a person's own rows ──────────^
```

### The other design I considered

Move everything into Postgres, including the 45 scenes, and have every screen fetch from it.

| | Catalogue beside the collection (chosen) | Everything in Postgres |
|---|---|---|
| Reels, logbook and guest mode | Unchanged | Rewritten to load data |
| If the database is down | Reels still work | Nothing works |
| What screens need to know | Three read functions | Loading and errors everywhere |
| When it stops working well | At roughly 500 shared scenes | Later |

The scenes file is 11 KB today, so 500 scenes would be about 125 KB in the browser. Move scenes to Postgres at that point, or when Phase 4 submissions start, whichever is first.

## What I measured

| Question | Result |
|---|---|
| Database size for 5,000 actors, 60,000 films, 200,000 credits (simulated) | 45 MB, including search indexes |
| Loading one filmography at that size | 9 ms |
| Misspelled name search ("Fahad") at that size | 20 ms |
| Importing films for the 20 current actors | 1,799 credits in 4.5 seconds, 5 actors per request |
| 20 actors in one request | Failed (502), so batches must stay small |
| Actors with 10 or more films in their original language | Hindi 501, Tamil 285, Telugu 245, Malayalam 522, Korean 441, Japanese 898, English 13,511 |
| Current scenes matched automatically to exactly one film | 42 of 45 |
| Actor photos with author details available in bulk | 19 of 20 |

Speeds are from the in-app Postgres on this computer. A hosted database adds network time.

The six non-English cinemas come to about 2,900 actors, with some counted twice. All of them plus the 2,000 best-known English-language actors is about 5,000.

## Data model

One migration, `db/migrations/005-catalogue.sql`. Three shared tables with no user data:

```sql
create extension if not exists pg_trgm;

create table people (
  id text primary key,            -- Wikidata id, such as Q873
  slug text not null unique,      -- never changes once given
  name text not null,
  regions text[] not null check (cardinality(regions) > 0),
  born date,
  died date,
  tmdb_id integer,
  imdb_id text,
  fame integer not null,          -- number of Wikipedia languages; orders lists
  photo jsonb,                    -- file, author, license, link: read and written whole
  imported_at timestamptz not null
);

create table films (
  id text primary key,
  title text not null,
  year integer,                   -- null when Wikidata has no date
  fame integer not null,          -- as for people; picks which films to find scenes for first
  kind text not null check (kind in ('film', 'tv')),
  tmdb_id integer
);

create table credits (
  person_id text not null references people (id) on delete cascade,
  film_id text not null references films (id) on delete cascade,
  role text,
  primary key (person_id, film_id)
);
```

Plus indexes on `credits (film_id)`, `people (fame)`, and trigram indexes on `people.name` and `films.title`.

- **Names:** `people`, not `actors`, because `actors` already holds each person's own additions.
- **TMDB text and pictures are not stored.** They stay in Next's cache for 30 days, well inside TMDB's 6-month limit. Dropping TMDB would mean deleting one file and its calls.
- **Slugs:** the 20 current actors keep theirs, through a small file, `data/seed-people.json`, that maps each slug to its Wikidata id. Two people with the same name get `-2`. Added actors always end in `-x`, so they can't clash.

## Findings

| # | Severity | Problem | Fix |
|---|---|---|---|
| 1 | High | `loggedScenes` drops a scene when its actor isn't in the browser's collection. Add a scene to a catalogue actor, log it, and it would vanish from the logbook. | When someone adds a scene to a catalogue actor, save that actor to their own list under the same slug. The existing tables already allow this. |
| 2 | High | If that actor later joins the built-in 20, `mergeCollection` would list them twice. | The built-in actor wins. Add it with a test. |
| 3 | High | `next build` uses several processes, but the local database allows only one. Reading it during a build would fail. | `generateStaticParams` returns an empty list. Each page is made on its first visit, then cached. |
| 4 | High | A bad edit on Wikidata, or a cut-off reply, could wipe a filmography. | Import each person in one transaction. Skip and report anyone who would lose more than half their credits. |
| 5 | Medium | A database failure would break profiles that work today. | An error screen that still shows the existing profile and scenes, without the filmography. Failed pages are not cached. |
| 6 | Medium | Many famous films have no English title in Wikidata, only a "multiple languages" one. It hid 7 of our 45 scenes in my first test. | Always read both. Skip the few films with neither, and count them in the report. |
| 7 | Medium | Wikidata lists unreleased films. *Heat 2* is already under Leonardo DiCaprio. | Films dated in the future go under "Upcoming", undated ones under "Undated". |
| 8 | Medium | `/about` names TMDB but doesn't show its logo, which TMDB requires. | Add the logo before turning TMDB on. |
| 9 | Medium | Catalogue photos need credit, and `/about` can't list 5,000. | Show the credit under the photo on each profile. No author or licence details means no photo. |
| 10 | Medium | `clip-search.ts` assumes a search costs 101 of 10,000 daily units. YouTube now allows only 100 searches a day, counted separately. | Find scenes ahead of time (step 2), so live lookups are rare. Correct the comment. |
| 11 | Low | "Hollywood" would include all English-language film. | Accept for now. Regions come from the original languages of a person's films. |

## Build order

Each step works on its own and can be released separately.

### Step 1: Catalogue and full filmographies for the current 20 actors

| File | Change |
|---|---|
| `db/migrations/005-catalogue.sql` | New: the tables above |
| `src/server/db.ts` | Add the table types; turn on `pg_trgm` for the local database |
| `src/server/wikidata.ts` | New: fetches and checks people and films. The only file that knows Wikidata's format |
| `src/server/catalogue.ts` | New: `savePerson`, `findPerson`, and later `searchPeople` |
| `scripts/import-people.ts` | New: `npm run catalogue:import -- --seed`, or a list of Wikidata ids. Since replaced by `npm run ingest` |
| `data/seed-people.json` | New: slug to Wikidata id |
| `src/app/actors/[slug]/page.tsx`, `error.tsx` | Load the person; handle failure |
| `src/components/filmography.tsx` | New: the film list |
| `src/lib/collection.ts` | Built-in actor wins when merging |

The import runs two requests at a time, five actors each, waits when Wikidata asks it to, and can be stopped and restarted. The local database allows one program at a time, so stop `npm run dev` first.

Wikimedia asks automated clients for contact details. Decide which public address or project page to use before the first real import.

### Step 2: Scenes for about 100 actors

No free source lists films' best scenes, so this can't be fully automatic. A tool finds likely clips and a person approves each one.

```
 an actor's best-known films (catalogue)
              │
              v
 TMDB, official channels ────────> likely clips ──> review page ──> data/scenes.json
                                                     a person watches,
                                                     names and approves
```

**Where clips come from, in this order**

1. **TMDB's video list.** It gives YouTube ids by film, marked as Clip, Trailer and so on, and its rules allow official videos only. No title matching is needed. It needs the free TMDB key and is for non-commercial use. It has clips for 24 of our 44 films (116 clips): 17 of 20 Hollywood, 3 of 11 Hindi, 1 of 4 Malayalam, both Korean, 1 of 2 Japanese, and no Tamil or Telugu. So it covers Hollywood well, and Indian cinema needs the channels below. Some "clips" are songs or long previews, and a few aren't marked official, so they still need review.
2. **Official YouTube channels,** as described below.
3. **Links pasted by hand** from YouTube or Vimeo, when the rights holder posted them.
4. **Public-domain films** on the Internet Archive. Wikidata links 15 of Toshiro Mifune's 90 titles to it. Check the rights to each film, because being on the Archive doesn't prove it is free to use.

**Not used**
- **Scraping any site.** YouTube, TikTok and Vimeo ban it in their terms.
- **Instagram and TikTok for the shared collection.** Neither gives us a way to find official clips by film, and many film clips there are reposts. TikTok's player also shows an advert for its app. People can still paste these links for themselves.
- **KinoCheck.** It had no scene clips for any of the 42 films we could look up, only some trailers.

**Why browse channels instead of searching.** Listing a channel's uploads costs 1 unit per 50 videos, out of 10,000 free units a day. Searching is limited to 100 a day, so it is the fallback.

**Why a person must check.** I looked at the YouTube titles of our 26 existing clips: 25 name the film, 10 give the year and 12 name the actor. Software can find the film, but not reliably who is in the scene or whether it is any good.

| File | Change |
|---|---|
| `scripts/find-scenes.ts` | New: `npm run scenes:find -- --actor mohanlal` lists likely clips from TMDB and trusted channels |
| `src/lib/clip-search.ts` | Share its channel list and title matching with the tool |
| `src/app/review/page.tsx` and its route | New: works only in `npm run dev`, never on the public site |
| `data/scenes.json`, `data/actors.json` | Approved scenes, and any actor who is new to the collection |
| `data/scene-films.json` | New: links each scene to its film. *The Godfather*, *Paan Singh Tomar* and *Nayakan* need choosing by hand |
| `scripts/check-scenes.ts` | New: `npm run scenes:check` finds clips that were removed, can't be embedded, are blocked in some countries or are made for kids |
| `src/lib/lib.test.ts` | Stop expecting exactly 45 scenes |

On the review page, the clip plays with nothing over it. The reviewer picks the lead actor, writes our own title and "why it matters", sets the start time and format, then approves or skips. "Why it matters" can stay empty until someone writes it. Any AI-drafted note must be checked against the clip.

An actor who is new to the collection gets their name, cinemas and credited photo from the catalogue. The tagline is written by hand.

**Order of work:** the 20 current actors first, including the 19 scenes that have no clip. Then about 80 more across all seven cinemas, aiming for 4 or 5 scenes each. At about 500 scenes, move shared scenes to Postgres.

**Limits to expect**
- Some official clips play in only a few countries. Of our 26, *Parasite* plays in 1 country, *There Will Be Blood* in 2 and *Brokeback Mountain* in 3. The tool must show this, and prefer a clip that plays everywhere.
- Coverage follows what studios upload. Neither Toshiro Mifune scene nor Rajinikanth scene has a clip today, so some cinemas will need more channels added by hand.
- A scene belongs to one actor. A shared scene goes to its lead, or is entered once for each.

**YouTube's rules**
- Keep only the video's id and our own words. YouTube's titles and descriptions are used while finding clips, then deleted within 30 days.
- Run `scenes:check` at least every 30 days. It checks 50 clips per unit.
- **Unsettled:** the policies forbid making "derived data" from the API, and YouTube's guide warns against combining it with other sources. That section is mostly about statistics, and it doesn't mention matching titles to films. Have someone confirm this before a commercial launch. The safe alternative is to paste links by hand into the same review page, which needs no API.
- Never download clips, and never scrape YouTube's pages.

### Step 3: Many actors, with search

- `npm run catalogue:import -- --cinema Malayalam --top 200` picks actors with 10 or more films, best known first. (Since replaced by `npm run ingest`.)
- `GET /api/actors?q=&region=&after=` returns 48 at a time. It has no user data, so it can be cached publicly.
- `/actors` is one list: the collection first, then the catalogue, without duplicates. Search covers both and forgives misspellings.
- "Add a scene" works from any catalogue actor (findings 1 and 2).
- Start with 200 per cinema, check them by eye, then grow to 5,000. I estimate under an hour for the full import; the 200s will show the real speed.

### Step 4: TMDB on top (needs your free key)

- `src/server/tmdb.ts` makes one request per profile, which returns posters and character names for the whole filmography.
- With no key, or if TMDB fails, the page simply shows less.

### Step 5: Film pages and awards

- `/films/[id]`: the film, its people in our catalogue, and its scenes in the collection. It can only list actors we have imported, so it must say so.
- An `awards` table, and a filmography picker on the Add page so people don't type film names.

### Biographies (built after step 5)

- `db/migrations/007-bio.sql` adds `people.bio`, one document that is read and written whole. Every fact in it carries its source. It replaces the `born` and `died` columns, which couldn't say that only a year is known.
- Coverage among the 60 best-known actors of a cinema: birth date, birthplace and a Wikipedia article for nearly all; height for 4 (Malayalam) to 25 (Hindi); weight for 0 to 11. Wikidata has no body measurements. Sites that list them rarely say where they come from, and their terms don't allow copying, so they aren't scraped. `data/bio-facts.json` holds facts entered by hand.
- Wikipedia's text is CC BY-SA 4.0, so each summary links to its article and says it was shortened.
- `scenes:find` also looks for clips of series.

### Actors people add (built after step 5)

- An actor someone adds is linked to who they are in the catalogue (`actors.person_slug`), and their profile shows that person's biography, films and awards. Someone who isn't in the catalogue yet is imported from Wikidata.
- A match needs nearly the same name, or one of Wikidata's other names for them, and a shared cinema. The better known of two namesakes wins.
- Nobody approves the clips found this way, unlike those of `scenes:find`. So the rules are stricter: a trusted channel, a title that names the film and the actor (or a description that says who they play), playable everywhere, and no songs, interviews or promotions. There are at most four from each film and 24 in all. `data/blocked-clips.json` lists clips a person ruled out for everyone. They are called "Official clip" and have no note, because nobody has watched them.
- They are kept in `people.clips` and looked for again after 30 days, or after 7 when there were none.

### Step 6: Automatic updates

A weekly job that refreshes the oldest entries first. Leave it until the import has run cleanly by hand a few times.

## How it should look

The filmography is for reading, so it stays quiet and uses the existing design:

- It sits below Scenes, so scenes remain the main event.
- One row per film: year, title in italic Bodoni, character name in the muted colour, with a hairline between rows. No cards.
- Newest first, grouped by decade. The first 20 rows show, with a "Show all 336 films" button. That matters for Mohanlal.
- TV is a separate group after films.
- Posters, once TMDB is on, are small and only from 760px up.
- A catalogue actor with no scenes gets their portrait or monogram, the filmography, and one clear "Add a scene" button.

## Tests

| Behaviour | Mistake it would catch |
|---|---|
| Saved Wikidata replies become the right people and films, including "multiple languages" titles | Famous films going missing |
| A malformed or cut-off reply is rejected | Bad data being stored |
| Importing the same person twice changes nothing | Duplicates |
| A person who would lose over half their credits is skipped | Wiped filmographies |
| A slug survives a name change, and namesakes get different ones | Broken links |
| Every built-in actor has a Wikidata id | A built-in profile with no filmography |
| "Fahad" finds Fahadh Faasil; region filter and paging never repeat or skip anyone | Broken search |
| A logged scene on a catalogue actor appears in the logbook, for guests and accounts | Finding 1 |
| A built-in actor is never listed twice | Finding 2 |
| Clip titles match the right film, and trailers and untrusted channels are refused | Wrong or unofficial clips |
| Approving a clip adds one valid scene, and approving it again adds nothing | Broken or repeated scenes |
| The review page and its route don't exist on the public site | Strangers editing the collection |
| A removed or blocked clip is reported, but the scene is kept | Dead reels, or lost scenes |
| With no TMDB key, or when TMDB fails, the filmography still shows | A hard dependency on TMDB |

Database tests use the in-app Postgres, as `server.test.ts` does now. No test calls the internet. Before release, check in a browser at phone and laptop widths, and run `npm run build` with the local database.

## Security

- The catalogue has no user data, and its code never touches user tables. The rule that every user query names the user is unchanged.
- One web address can start an import: `POST /api/actors/lookup`, for an actor someone added. It takes a name and cinemas, answers only the app's own pages, and imports one person at a time. The whole site may ask Wikidata 30 times a day (300 with `WIKIMEDIA_CONTACT`) and YouTube 40 times. A name nobody was found for isn't asked about again for an hour.
- `lookups` holds the names asked about, what came back and why anything failed, for 90 days. It holds nothing about who asked.
- Search text is limited to 100 characters and always passed as a parameter.
- Clip lookup stays limited to built-in scenes, so a bigger catalogue can't use up the YouTube quota.
- Imported facts about people are their name, dates, place of birth, a short Wikipedia summary, films, awards, and height and weight when Wikidata has them. Nothing is imported about health, religion, family or relationships.
- Height, weight and measurements are hidden for anyone who may be under 18.

## Not in scope

- **IMDb and OMDb data:** their terms don't allow this use.
- **A separate search engine:** Postgres is fast enough at this size.
- **A job queue:** one script does the work.
- **Recommendations:** useful later, but they need people logging scenes first.
- **Moving scenes to Postgres, public submissions and moderation:** Phase 4.
- **YouTube player changes:** none are needed.

## What this doesn't solve

Step 2 gives about 100 actors real scenes. After step 3, thousands more will have a filmography and nothing to watch. Reviewing is the slow part, so covering them depends on more reviewers, or on Phase 4 submissions.
