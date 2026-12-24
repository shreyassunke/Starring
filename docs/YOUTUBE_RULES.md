# YouTube player rules

**Read this before changing anything that shows, starts, sizes, covers or responds to a YouTube player or thumbnail.**
Check the change against the rules, and say plainly if a request would break one.

This is a summary in our own words, made on 23 December 2026. It is not legal advice. The originals decide, and they change:

- [Required Minimum Functionality](https://developers.google.com/youtube/terms/required-minimum-functionality) (RMF below)
- [Developer Policies](https://developers.google.com/youtube/terms/developer-policies) (DP below)
- [Branding Guidelines](https://developers.google.com/youtube/terms/branding-guidelines) (not summarised here)
- [Revision history](https://developers.google.com/youtube/terms/revision-history)
- [Player parameters](https://developers.google.com/youtube/player_parameters): the only supported ways to change the player

There is no exception for small, private or unfinished apps. YouTube can suspend access for breaking the rules.

## The player

| Rule | Source |
|---|---|
| Put nothing in front of any part of the player, and don't obscure it. This includes its controls, and invisible layers. | RMF, Overlays and frames |
| Change the player only in ways its documentation describes. | RMF, Player attributes |
| Don't block or modify any part of the player or what it does. Don't remove, hide or disable its links. | DP, prohibited actions |
| Don't hide or interfere with YouTube's branding or attribution. | DP, Branding |
| Don't use hovering over or touching the player to trigger an action for the viewer. | RMF, Mouseovers |
| At least 200 × 200 px, and big enough for its controls. For 16:9, 480 × 270 or more is recommended. | RMF, Player size |
| Send the `Referer` header. Use `strict-origin-when-cross-origin`. | RMF, Identity |
| Don't nest the player in frames to hide where it is used. | DP, prohibited actions |

## Starting by itself

| Rule | Source |
|---|---|
| Start only once the player is visible, with more than half of it on screen. | RMF, Autoplay |
| Once the player is fully visible, start straight away. | RMF, Autoplay |
| Only one player may autoplay on a screen at a time. | RMF, Autoplay |
| No background playing: the player must be on the screen the viewer is looking at. | DP, prohibited actions |
| A thumbnail that starts a video must be at least 120 × 70 px. | RMF, Autoplay |

## The videos

- Never download, cache or store them, or offer them offline.
- Don't separate or replace the sound or the picture.
- Don't charge for watching, reward it, or require anything but pressing play.
- Don't block YouTube's adverts or sell adverts on the player.
- Look up whether each video is Made for Kids. If it is, turn tracking off.
- Data from the YouTube Data API may be kept for 30 days at most, then refreshed or deleted.

## The app around them

- Link to [YouTube's Terms of Service](https://www.youtube.com/t/terms), and say in our own terms that using the app means agreeing to them.
- Have people accept a privacy policy before using the app. It must link to [Google's](http://www.google.com/policies/privacy).
- Wherever YouTube videos or thumbnails appear, make clear that they come from YouTube.

## What the player can't do

- `controls=0` doesn't remove the title, pause button and logo shown for about the first four seconds. No documented setting does. Hiding the player until they fade is slow, and breaks the autoplay rule.
- Clicks on the player belong to YouTube, so they can't also open something of ours.

## Where the app stands

Keep this up to date.

**Follows the rules**
- Reels: nothing in front of the player, and it plays only when at least 60% visible.
- The clip beside an actor's name (`profile-clip.tsx`):
  - It isn't behind the name, because nothing may be in front of the player. It fills the space next to it instead, or above it on small screens.
  - The site's sticky header would slide over it, so the header scrolls away with the page until the clip is off screen. An open dialog takes the player off the page, which pauses it, and leaves the thumbnail.
  - It plays silently, one player at a time, only when at least 60% visible and the browser tab is showing. Its controls are off through the documented `controls=0`. The title and logo YouTube shows at the start stay.
  - The line under it names the film and says that the clip is from YouTube.
- Scene cards on actor profiles show only YouTube's thumbnail and never start its player, so our title and edit button can sit on the picture. The line under the Filmography and Television headings always says the clips are from YouTube, and each card names it under a pointer.
- The logbook shows only thumbnails, never a player, and always names YouTube beside them.
- Finding clips (`npm run scenes:find`, then `/review` in development):
  - Nothing sits in front of the review page's player.
  - Video and channel names stay in `.data/review`, never in `data/`. The scene tools and the review page delete them once they are 30 days old, but only when one of them runs.
  - Clips that are made for kids or can't be embedded are left out.
- Clips the app finds by itself for an actor (`src/server/actor-lookup.ts`):
  - They come only from trusted channels, and those made for kids or not embeddable are left out.
  - Descriptions are read to tell scenes from promotions, and then dropped.
  - Only the video's id, its shape, and the film's name and year from our own catalogue are kept. YouTube's titles and channel names aren't stored, not even in the log of lookups.
  - They play like any other reel, and only as thumbnails on profiles.
- `npm run scenes:check` reports clips in the collection that were removed, are blocked somewhere or are made for kids. Run it at least every 30 days.

**Known breaches**
- None in the players. The list below still has to be done.

**Missing before a public launch**
- Link to YouTube's terms, our own terms, and a privacy policy people accept
- Made for Kids check for links people paste themselves. The collection's own clips are covered by `npm run scenes:check`. Found clips are checked when found, and again only when an actor's clips are looked for again.
- A decision on whether to show YouTube's logo beside thumbnails, and not only its name. The logo has [its own rules](https://developers.google.com/youtube/terms/branding-guidelines), such as linking to YouTube.
