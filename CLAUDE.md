@AGENTS.md

# Starring

A minimal, luxury-styled web app for great screen performances. Users swipe through a vertical **reels feed** of actors' defining scenes, open **actor profiles**, and keep a personal **logbook** (seen / rating / notes). It starts with Hollywood and expands into world cinema: Hindi, Tamil, Telugu, Malayalam, Korean, Japanese and more.

Think: Instagram Reels × Letterboxd, at the level of individual scenes and performances.

## Status

- **Built:** all of Phase 1, plus the Phase 2 code (`<ReelPlayer>` and the TMDB script).
- **Catalogue:** steps 1 to 5 of `docs/CATALOGUE_PLAN.md`: filmographies, awards, film pages, biographies and actor search from Wikidata, with posters from TMDB when `TMDB_API_KEY` is set. All three waves of `docs/INGESTION_PLAN.md` are live since 25 December 2026: 147,273 people. What step 6 was for is now a monthly `npm run ingest`, by hand.
- **Clips:** 26 of 45 seed scenes have a `youtubeId`. For the rest, `/api/clips/[sceneId]` searches trusted YouTube channels when `YOUTUBE_API_KEY` is set; otherwise the reel says there is no clip yet. The app never links out to YouTube.
- **Viewers' own content:** any scene can be given a pasted link or an uploaded video or picture, and be replaced, removed, re-tagged or given a thumbnail, with the edit button on its thumbnail. Only that person sees it.
- **Portraits:** all 20 seed actors have a photo from Wikimedia Commons in `public/portraits/`. Their licences require the credits in `data/portrait-credits.json`, shown on `/about`. Every `tmdbId` is still `null`.
- **Accounts:** Phase 3 is built with Postgres and Better Auth (email and password). Not built yet: password-reset emails and Google log-in, which need outside services.
- **Not started:** Phase 4.
- `prototype/index.html` is a working single-file HTML/JS MVP and the **source of truth for UX and visual design**. Open it in a browser to see the intended behaviour.
- `data/actors.json` and `data/scenes.json` are the seed collection (20 actors, 45 scenes).

## Layout

- `src/app/`: routes. `globals.css` holds the design tokens and the reel stage styles.
- `src/components/`: UI. `reels-feed.tsx` owns scrolling, keys and which reel is active; `reel-player.tsx` wraps the YouTube IFrame API; `logo.tsx` holds the logo (the same shapes are in `src/app/icon.svg`). `header.tsx` holds the top bar and the phone's icon bar; `header-search.tsx` holds the search box and what both search boxes share; `feed-top.tsx` holds the row above a phone's reels.
- `src/lib/schema.ts`: zod schemas for all data. `collection.ts`, `logbook.ts` and `youtube.ts` are pure functions, tested in `lib.test.ts`.
- `src/lib/clip-search.ts`: the channel allowlist and clip matching behind `src/app/api/clips/[sceneId]/route.ts`. Server only.
- `src/lib/hooks.ts`: `useLogbook`, `useMarks` (likes and follows), `useCollection`, `usePhoto` and `useAccount`, the only way components reach saved data. Behind them, `account-store.ts` keeps a guest's data in the browser and a logged-in person's in their account, retries failed saves, and moves guest data in at log-in.
- `src/lib/saved-data.ts`: what gets saved, and the difference between two versions of it, which is all the app sends.
- `src/server/`: `db.ts` opens Postgres, `auth.ts` sets up Better Auth, `user-data.ts` holds every query for a person's data, `with-user.ts` guards the routes in `src/app/api/me/`. **Every query must name the user**; nothing else keeps accounts apart. Tested in `server.test.ts`.
- `db/migrations/`: SQL files, run in name order. Add a new file; never edit one that has run.
- `src/lib/photo.ts` checks and shrinks pictures people upload; `blob-store.ts` keeps a guest's pictures and files in IndexedDB. The limit is 4 MB, because Vercel refuses bigger uploads. GIF and WebP files are stored untouched so they stay animated.
- `src/lib/content.ts`: what a person chose for a scene, whether it needs a format, and saving it. `content-picker.tsx` and `scene-editor.tsx` are its screens; `reel-media.tsx` plays everything except YouTube.
- `src/server/video-link.ts` finds the video behind a pasted link, using the known players in `src/lib/video-sites.ts` or what the page says about itself. **Only open people's links through `safe-fetch.ts`**, which refuses private networks.
- **Default thumbnails** are worked out when shown, never stored: `src/lib/thumbnail.ts` uses YouTube's picture or the first frame of a file, and `src/server/video-picture.ts` finds the picture for other sites' players.
- `src/server/files.ts`: uploads, stored in Postgres in 3 MB parts because Vercel caps requests at 4.5 MB. Limits: 50 MB a file, 150 MB a person, 300 MB in all (the free database is about 500 MB). A file is deleted in the same transaction that stops using it.
- A saved scene with a seed scene's id stands in for it, or hides it when `hidden` is true.
- **Deleting an actor** (`withoutActor` in `saved-data.ts`) is private to the person who does it. An actor they added (`-x` ids) goes for good, with its scenes and logbook entries. A built-in or catalogue actor is saved with `hidden: true`, which takes them and their scenes out of everything until restored from their page. It goes through `accountStore.updateOnceSaved`, which changes nothing unless the account saved it.
- **The Actors page is one list**: `oneList` in `src/lib/catalogue.ts` joins the collection with the catalogue pages from `src/lib/catalogue-search.ts`. An actor someone added stands in for the catalogue's person when they share a cinema and their names match, ignoring accents, punctuation and doubled letters.
- **The collection and the catalogue are separate.** The collection (`data/actors.json`, `data/scenes.json`) is what we chose. The catalogue is facts about people and films in Postgres, shared by everyone and holding nothing about users.
- `src/server/catalogue.ts` holds every query for the catalogue, and `src/lib/catalogue.ts` the types and pure functions the screens use. `src/server/wikidata.ts` is the only file that asks Wikidata; `src/server/tmdb.ts` adds posters and roles, never stores them and never fails a page. On a profile it also adds the catalogue's films that TMDB says the person is in, because Wikidata's cast lists are thin outside Hollywood. Nothing saved has those: not the film page's cast from the catalogue, the Add page's suggestions or the search for clips.
- **Catalogue search is written for its indexes** (`011-search.sql`), so that it stays quick with 150,000 people. It matches the `search` columns, which Postgres fills in, and asks one group at a time: exact, then near, then films. `similarity()` and `word_similarity()` alone read every row, so use `%` or `<%` with them, and `spelledLike` for `<%`.
- Questions to Wikidata must name the people inside every part of a `UNION` or `OPTIONAL`. Its service works each part out on its own, for everyone it knows.
- **The ingest pipeline** (`docs/INGESTION_PLAN.md`) fills the catalogue by the thousand: `src/server/bulk.ts` has the tables to download, who comes in, the build and its checks, and `scripts/ingest.ts` the commands. Files go in `.data/ingest/`. Every step is built: download, build, check, load and clips. Only load and clips open the database. Clips are matched by film (`indexUploads` in `clip-finder.ts`), which must find exactly what `matchUploads` finds. `data/ingest-rules.json` holds the waves, who always comes in, 20 known actors, a yes or no on people held for a decision, and `leaveOut`, the people a person ruled out. People listed as adult-film performers never bring a film in, whether by a load or the Add page, and `data/left-out-films.json` holds films that may never come in, whoever is added. **Never take a film off that list.** Never loosen a check to make a build pass.
- `src/server/wikidata-rules.ts` holds the one copy of the rules that turn Wikidata's rows into a person, for `wikidata.ts` and `bulk.ts` alike. Where Wikidata has several answers, take the same one every time. `MIN` finds nothing in a group where some rows lack the value.
- **`saveCatalogue` in `src/server/catalogue.ts` is the only writer of people, films, credits and awards**, for one person or thousands. It writes only what differs, never deletes anyone or changes a slug, and leaves `people.clips` to `saveClips`.
- Actor and film pages are made on their first visit and kept for a day. **Don't pre-render them in the build**: it would open the local database from several processes at once.
- **Actors people add get the same facts as the rest.** `ActorFinder`, on every page, asks `/api/actors/lookup` about each one with no link or clips. `src/server/actor-lookup.ts` matches them to the catalogue or imports them from Wikidata, and finds clips. `src/lib/found.ts` holds the rules for saving the answer: `personSlug` links them, and nothing the person entered changes. A new name breaks the link, so they are looked up again. Failures are shown on the profile and logged in `lookups`.
- **Found clips** are shared facts in `people.clips`. For an added actor they are saved as scenes with `y-` ids; for everyone else they show on the profile and in that actor's feed, and are saved only when someone logs, likes or edits one. `useKept` lists what they logged and liked, which is never dropped. The clips of everyone a person follows come from `/api/actors/clips`. A removed one is kept with `hidden: true`, so it isn't found again. Nobody has approved them, so keep `clipsToTrust` strict: up to 4 a film and 24 in all, and no songs, interviews, events or promotions. A hashtag naming the actor doesn’t count, because channels put the whole cast in every clip’s hashtags. `data/blocked-clips.json` rules a clip out for everyone. After changing the rules, run `npm run ingest -- clips`. `saveClips` is the only writer of `people.clips`. A profile then drops saved finds that no longer pass, unless the person logged them, replaced them or gave them a thumbnail.
- `data/seed-people.json` links seed actors to Wikidata ids and `data/scene-films.json` links scenes to films. A catalogue actor keeps their slug for good. Someone who adds a scene to one saves that actor too.
- `src/server/clip-finder.ts` finds likely clips, and `src/server/review.ts` turns approved ones into scenes. `/review` and `/api/review` work only in development, because they edit `data/`.
- **Biographies** hold a date of birth, place of origin, short summary, height, weight and measurements, each with its source (`Bio` in `src/lib/catalogue.ts`, kept whole in `people.bio`). A fact nobody has recorded stays null and isn't shown. Age is worked out, never stored. Height, weight and measurements are hidden for anyone who may be under 18. Wikidata rarely knows a weight and has no measurements at all, so those can be entered in `data/bio-facts.json`, by slug and with a source: `{ "some-actor": { "height": { "value": 180, "source": "https://…" } } }`. Only use sources whose terms allow it.
- Someone with no Wikimedia photo we can credit gets TMDB's headshot, looked up when shown and never stored.
- **Posters and the picture gallery** are looked up when shown too: posters, portraits and stills from TMDB (`tmdb.ts`), and photos marked as showing the person from Wikimedia Commons (`findPhotosOf` in `wikidata.ts`). Commons photos without an author and licence are left out. Without `TMDB_API_KEY` the filmography is a plain list, and the gallery has only Commons photos.
- `scripts/enrich-tmdb.ts`: fills in portraits.

## Commands

- `npm run dev`, `npm run build`
- `npm test`, `npm run typecheck`, `npm run lint`: run all three before calling work done
- `npm run enrich:tmdb`: needs `TMDB_API_KEY` in `.env.local`
- `npm run db:migrate`: brings the database in `DATABASE_URL` up to date. Without `DATABASE_URL`, Postgres runs inside the app, keeps its files in `.data/` and migrates itself; only one copy of the app can use it at a time.
- `YOUTUBE_API_KEY` in `.env.local` (optional) turns on the clip lookup
- `npm run ingest -- download --wave 1`, `-- build --wave 1`, `-- check`: makes and checks the files for a wave (`pilot`, `1`, `2` or `3`), and writes `report.md` beside them. Needs `WIKIMEDIA_CONTACT`.
- `npm run ingest -- load`: puts the files that passed into the database in `DATABASE_URL`, or the local one. It says what would change and waits for a yes. **Ask the user before loading into the live database.** Stop the dev server first when using the local one.
- `npm run ingest -- clips`: finds clips for everyone in the catalogue, checks the saved ones again, writes `.data/ingest/clips.md` to watch them from, and waits for a yes. Run it monthly. The same rules about the live database and the dev server hold.
- `npm run scenes:find -- --actor <slug>`, or `-- --new 10` for the best-known actors with no scenes: queues clips from films and series to judge at `/review`. A person approves each one, which makes the scene and, for someone new, their place in the collection.
- `npm run actors:fill`: finds every actor people added who is missing facts or clips, and fills them in. `-- --dry-run` only lists them. Stop the dev server first when using the local database.
- `npm run scenes:check`: reports clips that were removed, blocked or made for kids. Run it at least every 30 days.

## Product spec

### Views
**Getting around:** from 760px up, a bar along the top, from edge to edge: the logo and pages at the left, a search box, then Add and Account. The pages show only their icons below 1040px. `/` goes to the search box. Phones have no header. They have a floating glass pill of icons at the foot of every page instead (`.tab-bar`): Reels, Actors, Logbook, Search and Account. Add is the plus at the top of the feed. `--tabs` is the room it needs, so keep content and players clear of it. In the feed it and the row above the reels hide as soon as a swipe starts, because the players pass behind them.

1. **Reels (home, `/`)**: a vertical, snap-scrolling feed of scenes, one per screen.
   - Mobile (<760px): full-bleed and full-screen on plain black, like Instagram, whatever the theme. `phoneRoom` in `reel.tsx` sorts scenes into three layouts: wide, a viewer's own upright video, and another site's upright clip. **All three share one strip**, 48px high, just above the icon bar: the actor's picture and name, Follow (a tick once followed) and the film at the left, then sound, Like and Log as bare icons, always in the same places. What only some reels have goes to the left of those: the star once a scene is logged, or an upright clip's button. A row over the top (`.feed-top`) has a plus that opens Add, the views Reels, Following and Liked, and a filter icon. A horizontal video stands in the middle of the screen, as on Instagram, with the scene's title above it, and "why it matters" cut to one line with "more" above the strip. It moves up only when the caption needs the room, so nothing reaches the player. A viewer's own upright video fills the whole screen, clock included, behind everything else, with the title and caption above the strip. **An upright YouTube clip**, or another site's, runs from the clock down to the strip, with no row at the top, title or caption: a button in the strip opens the views and the filter in its place, and rating is left to the logbook. Cinemas and the reel's number aren't shown, and nor is a found clip's title, which is only "Official clip". An iPhone fades what is just below its clock (WebKit bug 305546), so `--feed-top-y` keeps the row clear of that. On a small phone turned sideways everything but a viewer’s own video fills the height on the left, with the rest beside it.
   - Laptop: the video fills the window between the top bar and a slim strip below it, which holds the caption, sound button, action rail and ↑/↓ buttons. (This replaces the prototype's 9:16 stage.) Support the ArrowUp/ArrowDown and j/k keys.
   - Every scene has a **format**. Vertical fills a phone screen and stands at full height, centred, on a laptop; horizontal fills a laptop window and is 16:9 on a phone. Only a viewer's own file may have the caption over it.
   - **Nothing may sit in front of the YouTube player, or another site's**, on any screen size: no overlays, covers or invisible layers. YouTube's terms forbid it.
   - **Each click on Reels shuffles the feed** and starts it from the top, even from Reels itself, on laptops and phones alike. Scenes with a clip still come first, and a chosen cinema stays chosen. Going back keeps the order. The page picks the shuffle's number on the server (`newShuffle`), and `buildFeed` turns it into an order that scenes loading late don't disturb.
   - Filter by cinema/region, in the header (`.feed-bar`, which counts on the header's widths). From 1520px every cinema shows; below that a button puts them in the place of the search box. On phones the filter icon swaps the views for the cinemas, in the same row. It can't be a sheet or menu, which would lie over the player. You can also open a feed scoped to one actor, ordered by year, and start at a given scene. Saved scenes and found clips load after the first reel is up, so the feed goes back to its first reel once they are in, unless the viewer has moved on.
   - The video plays **inside the reel** (YouTube embed, see below). It autoplays muted when ≥60% visible, even with reduced motion on, and pauses when scrolled away.
2. **Actors (`/actors`)**: a grid of posters (3:4) with portrait, name, cinemas · reel count · logged count. Region chips and search across actor name and film title. It is one list without duplicates: the collection, then the catalogue, best known first. The rest loads as you scroll, with no button unless loading fails. Its catalogue search forgives spelling. On laptops its field is worded differently from the header's search, because it only narrows this list.
3. **Actor profile (`/actors/[slug]`)**: a large portrait, name, cinemas, number of films and TV series (`countByKind`, left out when the catalogue doesn’t know them), tagline, a "Play reels" button, over a slow slideshow of their pictures that fills the header (`profile-backdrop.tsx`, `.profile-backdrop` in `globals.css`). The header is always dark then; without pictures it stays plain. `backdropPictures` in `src/lib/catalogue.ts` picks them: TMDB's portraits and then stills, joined by Commons photos only when there are fewer than four, each with its credit. **A YouTube clip can't go behind the name**, because nothing may be in front of its player. Then a short biography with links to its sources and the day they were checked. Then the **filmography and television** (`filmography.tsx`): posters only, by decade, each opening its film's page. (This replaces the prototype's strip of scenes.) `filmsWithScenes` finds which films have scenes: those lead their decade and are never hidden behind "Show all". Under a mouse pointer or keyboard focus the title, year, role and number of scenes fade in on the poster; nothing moves. A film without a poster shows its title. Below come the picture gallery, whose viewer shows each picture's credit, and awards. Catalogue photos need their credit underneath.
4. **Logbook (`/logbook`)**: the number of scenes logged, then one line with actors, cinemas and average rating, and a count per region once there is more than one. (This replaces the prototype's big numbers and bars.) Export/copy sit beside them. Below is a list of logged scenes, newest first, each with its thumbnail, rating and an editable note that grows as you type. The thumbnail and title open the feed at that scene. A scene with no picture shows its year.
5. **Add (`/add`)**: forms to add an actor, with one or more cinemas and an optional profile photo or GIF, and a scene, with an optional link or uploaded video or picture. A video needs a format. Actors you added have an Edit details button on their profile, and every profile has Delete profile, which asks first. Their biography, films, awards and clips are looked up straight away, with a message while that runs and a Try again button if it fails. Later this becomes a submission and moderation flow.

6. **Log in, sign up and account (`/login`, `/signup`, `/account`)**: the account page has log out, change password and delete account. Browsing and saving work without an account; that data stays in the browser until log-in.
7. **Search (`/search`)**: finds actors and films together. Wide screens type in the header's box, phones in the page's own, opened from the icon bar. Results follow the typing on this page; anywhere else they wait for Enter. **No results drop down from the header**, because they would lie over the feed's player. Before a search it shows the best-known films. `useSearch` in `catalogue-search.ts` asks `/api/actors` and `/api/films`, and keeps the last answer until the next is in. `searchFilms` in `src/server/catalogue.ts` ignores spaces, and tries near spellings only when no title contains the text. The address keeps the search, so going back returns to it.
8. **Film (`/films/[id]`)**: the poster and title over a still, then the scenes, the story and facts, the whole cast and the awards our actors won for it. `loadFilmPage` in `src/server/film-page.ts` puts it together. The story, facts, cast and pictures come from TMDB, are never stored, and are left out when it has none. Cast members we have a profile for come first and link to it.
   - **This is the only home of the scenes** (`film-scenes.tsx`). `filmScenes` in `src/lib/found.ts` collects the viewer's own and the clips found for everyone in the film, each clip once.
   - Scenes are 16:9 tiles from 760px up. On phones they run edge to edge, two to a row, square, with only a hairline between them; an odd one out leads at full width. At rest a tile is only its picture and any Logged badge; a tile with no picture keeps its title. Under a mouse pointer or keyboard focus, the title, actor and edit button fade in on the picture (`scene-card.tsx`); nothing grows, moves or covers its neighbours. Touch screens can't hover, so they always show them.
   - Only a person's own video file plays in a tile, silently and for 15 seconds. YouTube and other sites' players never start there, because they show their own titles and buttons and nothing may cover them. Tapping a thumbnail opens the feed at that scene.
   - Each thumbnail has an **edit button**: replace the content, change its format, use the default thumbnail or choose a picture, or remove the scene after a confirmation. A failed replacement keeps the old content, and a new video asks for its format again. Built-in scenes can be restored.
   - A film only a viewer's scene names isn't in the catalogue, so it has `/films/mine?scene=…` instead, which shows its title and scenes.

### Likes and follows
- Both are private, like the logbook, and are kept in the `marks` table. The buttons are on phones only for now.
- Following an actor puts their scenes, and every clip found for them, in the first third of the main feed. The Following view shows only those. The Liked view shows liked scenes, newest like first.
- A feed keeps the likes and follows it opened with, so tapping a button never moves the reels. Laptops ignore follows.

### Logbook rules
- Logging a scene stores `{ seen: true, at: timestamp }`. Rating (1–5) is available only after logging. Notes are free text.
- Un-logging removes the entry.

## Design system (minimal luxury)

- **Palette**: monochrome plus one accent. Light: bg `#fafaf8`, ink `#121212`, mute `#6f6e6a`, line `#e3e2de`, card `#ffffff`, accent bordeaux `#8c1d34`. Dark: bg `#0a0a0b`, ink `#ecebe8`, mute `#8f8e8a`, line `#242426`, card `#131314`, accent `#cf5a71`. Reel stages are always dark, and plain black on phones.
- **Type**: display is *Bodoni Moda* (400, italic for film titles and the wordmark); UI/body is *Jost* (400/500). Body 16px; nothing below 13px.
- **Details**: hairline 1px borders, pill buttons (44px min target), generous whitespace, no shadows or gradients on UI chrome. The phone's icon bar is the one piece of glass. On laptops, reel backgrounds use a slow-drifting radial gradient tinted by the actor's `hue` at low saturation, plus a subtle film-grain overlay. Poster monograms have a slow silver shimmer, shown only when no portrait exists. Portraits and the pictures behind a name are always in color.
- **Motion**: slow and subtle. Everything respects `prefers-reduced-motion`, except that clips still autoplay. Content doesn’t fade in on scroll. With reduced motion on, the pictures behind a name dissolve without the slow camera.
- Support light and dark via system preference.

## Target stack

- **Next.js (App Router) + TypeScript + Tailwind CSS**, deployed on **Vercel**.
- **Postgres** (any host) through Kysely, with **Better Auth** for accounts. Chosen over Supabase so no single company is needed.
- **TMDB API** for actor metadata and portrait headshots (`profile_path` → `https://image.tmdb.org/t/p/w500{profile_path}`). Use the `next/image` remote pattern for `image.tmdb.org`. TMDB requires attribution ("This product uses the TMDB API but is not endorsed or certified by TMDB") and its logo on an About/credits page.
- **YouTube IFrame Player API** via `youtube-nocookie.com`, embedding clips from official/licensed channels only (e.g. Rotten Tomatoes Movieclips, studio and music-label channels). **Never host, download or re-encode clips for the seed collection.** Links and files that people add are private to them.
- Keep the TMDB API key server-side only (route handler / server component). Cache TMDB responses.

### Data model (Postgres)
The plan for Phase 4, when added actors and scenes become shared. What exists now is in `db/migrations/`: each person has their own rows, the catalogue's tables are shared, and the seed collection stays in `data/*.json`.
```
actors   (id uuid pk, slug text unique, name text, regions text[], hue int, tagline text,
          tmdb_id int null, portrait_path text null, created_by uuid null, status text default 'published')
scenes   (id uuid pk, actor_id uuid fk, film text, year int, title text, why text,
          youtube_id text null, start_seconds int null, created_by uuid null, status text default 'published')
logs     (user_id uuid fk auth.users, scene_id uuid fk, seen_at timestamptz, rating int null check 1..5,
          note text null, primary key (user_id, scene_id))
```
`regions` holds one or more of: Hollywood, Hindi, Tamil, Telugu, Malayalam, Korean, Japanese, Other (extendable).

## Roadmap

**Phase 1: Port the prototype (no backend)**
- Scaffold Next.js + TS + Tailwind. Put the design tokens in Tailwind config / CSS variables and load the fonts with `next/font/google`.
- Build the Reels, Actors, Actor profile and Logbook pages from `data/*.json`. Store the logbook in localStorage behind a small `useLogbook` hook so it can move to accounts later.
- Match the prototype's layouts on mobile and desktop.

**Phase 2: Real media**
- A script (`scripts/enrich-tmdb.ts`) that looks up each actor's `tmdbId` and `portrait_path`.
- Add `youtubeId` (+ optional start time) per scene, chosen by hand from official channels. Build a `<ReelPlayer>` with IntersectionObserver autoplay/pause, a mute toggle and an in-app message when no clip can play.

**Phase 3: Accounts and persistence**
- Postgres schema: everything a person saves is readable and writable only by them.
- Auth, migrate the local logbook on first sign-in, and add a profile page with the user's stats.

**Phase 4: Growth**
- User submissions for actors and scenes go into a `pending` status with a moderation queue.
- Expand world-cinema coverage; add share cards and public logbooks.

## Conventions
- **Before any decision about a YouTube player, preview or thumbnail, read `docs/YOUTUBE_RULES.md`** and check the change against it. If a request would break a rule, say so before building it. Keep its "Where the app stands" section current.
- Small, typed components. Server components by default; client components only for interaction (feed, player, log buttons).
- Accessibility: visible focus, labelled icon buttons, keyboard navigation in the feed.
- Before building anything, check the prototype for the intended behaviour. Ask if the spec and prototype disagree.
- Scene "why it matters" notes in the seed data were written as starter copy. Fact-check them before launch.

## Skills

Third-party skills live in `.claude/skills/`; `SOURCES.md` there lists where each came from and what was changed. This file wins wherever a skill disagrees with it.

**Check every prompt from the user against this list before doing anything else.** Load each skill that fits with the Skill tool and follow it, even if the user doesn't name it. If the work changes partway, such as from planning to coding, check again. If none fits, as with a quick question, just answer. `AGENTS.md` is loaded at the top of this file and always applies.

- Planning or architecture: `gstack-plan`, or `grilling` when the idea itself is unsettled
- Writing code: `karpathy-guidelines`, `typescript-best-practices`, `codebase-design`
- Anything people see, including screens, styling and copy: `impeccable`
- New behaviour: `tdd`. Bugs and slowness: `diagnosing-bugs`
- Reviewing changes, and before every commit: `gstack-review`
