# Marquee

Reels for great screen performances: swipe through actors' defining scenes, open their profiles, and log what you've watched.

## Run it

```
npm install
npm run dev
```

Then open http://localhost:3000. Your logbook and anything you add are saved in your browser.

## Add clips and portraits

- **Clips:** set `youtubeId` (and optionally `startSeconds`) for a scene in `data/scenes.json`. Use official or licensed channels only. Until a scene has a clip, its play button opens a YouTube search.
- **Portraits:** copy `.env.example` to `.env.local`, add a free TMDB API key, and run `npm run enrich:tmdb`. Before publishing portraits, add the TMDB logo to the About page, as their terms require.

## More

- `CLAUDE.md`: spec, design system, code layout and roadmap
- `prototype/index.html`: the original single-file prototype
