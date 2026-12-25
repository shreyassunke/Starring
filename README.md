# Starring

Reels for great screen performances: swipe through actors' defining scenes, open their profiles, and log what you've watched.

## Run it

```
npm install
npm run dev
```

Then open http://localhost:3000. Create an account to keep your logbook, actors, scenes and pictures; without one they stay in your browser.

The database runs inside the app and lives in `.data/`. Back that folder up (with the app stopped) if you care about what is in it, and run only one copy of the app at a time.

## Publish it

1. Create a Postgres database with any host.
2. Put its connection string in `.env.local` as `DATABASE_URL` and run `npm run db:migrate`. Repeat after updates that add files to `db/migrations/`.
3. On the web host, set `DATABASE_URL` and `BETTER_AUTH_SECRET` (a long random value). Set `BETTER_AUTH_URL` too if the site isn't on Vercel or has its own domain.

## Add clips and portraits

- **Clips:** set `youtubeId` (and optionally `startSeconds`) for a scene in `data/scenes.json`. Use official or licensed channels only. 26 of the 45 scenes have one.
- **Automatic clips (optional):** put a YouTube Data API v3 key in `.env.local` as `YOUTUBE_API_KEY`. For a scene without a clip, or whose clip is blocked, `/api/clips/<sceneId>` then looks for one on the trusted channels listed in `src/lib/clip-search.ts`. Without a key, the reel says there is no clip yet.
- **Your own content:** in the app, use the edit button on any scene thumbnail on an actor's profile to paste a link, upload a file, or choose a thumbnail. Without one, a scene shows the thumbnail from the video's own site, or its first frame. Uploads are kept in the database: up to 50 MB each and 150 MB per person, set in `src/lib/file-parts.ts` and `src/server/files.ts`.
- **Portraits:** the seed actors have photos from Wikimedia Commons in `public/portraits/`, credited in `data/portrait-credits.json` and on the About page. Replace a photo and its credit together. For actors without one, copy `.env.example` to `.env.local`, add a free TMDB API key, and run `npm run enrich:tmdb`.

## Fill the film catalogue

Film lists, awards and the actors beyond the collection come from Wikidata. Stop the app before running these on the local database: only one program can use it at a time.

1. Set `WIKIMEDIA_CONTACT` in `.env.local` to a public page or address. Wikimedia asks for one.
2. Run `npm run ingest -- download --wave pilot`, `npm run ingest -- build --wave pilot`, `npm run ingest -- check` and `npm run ingest -- load`, in that order. This brings in the collection's actors, the others in `data/ingest-rules.json` and 200 more. Waves `1`, `2` and `3` bring in thousands. If a step stops, run it again to carry on. `docs/INGESTION_PLAN.md` explains each one.
3. `npm run scenes:find -- --actor mohanlal` looks for clips of an actor's films (needs `YOUTUBE_API_KEY`). Then start the app and approve or skip each one at http://localhost:3000/review. What you approve is written to `data/`.
4. `npm run ingest -- clips` finds clips for everyone in the catalogue and drops saved ones that stopped working (needs `YOUTUBE_API_KEY`). It lists them in `.data/ingest/clips.md` and asks before saving. Run it at least every 30 days.
5. `npm run actors:fill` finds every actor people added who has no biography, films or clips, and fills in what it can. Add `-- --dry-run` to only list them. The app also does this by itself when someone adds an actor.
6. `npm run scenes:check` reports the collection's clips that stopped working. Run it at least every 30 days.

On a published site, actor and film pages show a new import within a day.

## More

- `CLAUDE.md`: spec, design system, code layout and roadmap
- `prototype/index.html`: the original single-file prototype
