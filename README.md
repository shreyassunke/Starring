# Cinemax

Reels for great screen performances: swipe through actors' defining scenes, open their profiles, and log what you've watched.

## Run it

```
npm install
npm run dev
```

Then open http://localhost:3000. Your logbook and anything you add are saved in your browser.

## Add clips and portraits

- **Clips:** set `youtubeId` (and optionally `startSeconds`) for a scene in `data/scenes.json`. Use official or licensed channels only. 26 of the 45 scenes have one.
- **Automatic clips (optional):** put a YouTube Data API v3 key in `.env.local` as `YOUTUBE_API_KEY`. For a scene without a clip, or whose clip is blocked, `/api/clips/<sceneId>` then looks for one on the trusted channels listed in `src/lib/clip-search.ts`. Without a key, the reel says there is no official clip yet.
- **Portraits:** copy `.env.example` to `.env.local`, add a free TMDB API key, and run `npm run enrich:tmdb`. Before publishing portraits, add the TMDB logo to the About page, as their terms require.

## More

- `CLAUDE.md`: spec, design system, code layout and roadmap
- `prototype/index.html`: the original single-file prototype
