# Plan: the big run, from 55 actors to about 6,800

Status: proposed on 23 December 2026. Nothing here is built. It continues `CATALOGUE_PLAN.md`, whose tables, sources and rules still hold.

## Goal

One command, `npm run ingest`, that finds actors, brings in their facts and clips, and can be stopped, restarted and repeated without harm. It must cost nothing to run, stay inside every source's limits, and never touch what people saved.

**What it will not do:** give every actor something to watch. Nearly everyone will have a biography and filmography. Today's channels could give a clip to about 1 in 4 actors from the six non-English cinemas at best. Steps 3 and 4 raise that, and the pilot measures by how much.

## Who to bring in

| Group | Rule | Actors |
|---|---|---|
| Hindi, Tamil, Telugu, Malayalam, Korean, Japanese | 5 or more films in the language | 5,052 |
| English-language | 10 or more films, and articles in 45 or more Wikipedias | 1,805 |
| **Together, counted once** | | **6,848** |

The rule is one setting. Other sizes, if you want them:

| | English: 60+ Wikipedias | 45+ | 30+ |
|---|---|---|---|
| Six cinemas, 10+ films | 3,636 | 4,534 | 6,630 |
| Six cinemas, 5+ films | 5,950 | **6,848** | 8,943 |

I chose the wider net for world cinema and the narrower one for English, because world cinema is the point of the app and English is already the best covered elsewhere.

## What I measured

Measured on 23 December 2026, reading only. Nothing was saved.

| Question | Result |
|---|---|
| Of the 6,848: have a photo / a TMDB id / an English Wikipedia article | 73% / 95% / 93% |
| Under 18 | 5 |
| Listed on Wikidata as adult-film performers | 54, of whom 38 are in the Japanese list |
| Fetching 5 mid-list people from Wikidata | 1.5 to 2.1 seconds |
| Today's query for the top 2,000 English-language actors | **Fails** at Wikidata's 60-second limit |
| The same, split by how many Wikipedias cover them | Works, 17 to 35 seconds a part |
| Matching one actor against our 104,637 listed videos | **3.8 seconds** of processing, so about 7 hours for everyone |
| Live database now | 12 MB for 55 people, 3,570 films and 4,002 credits |

How many actors are named in at least one usable title from today's 28 trusted channels. This is the most the channels could give, because a clip must also name the film:

| Hindi | Malayalam | Tamil | Telugu | Korean | Japanese |
|---|---|---|---|---|---|
| 572 of 885 | 206 of 775 | 191 of 529 | 138 of 464 | 49 of 910 | 6 of 1,844 |

**Why Korean and Japanese are nearly empty.** Their official channels write names in Korean and Japanese, and we only compare English spellings. Looking for native names in the newest 1,600 uploads of four Korean channels found 80 actors. The newest 400 of Netflix Japan found 23. Wikidata has the native name of all but one of the 2,754.

### Limits to stay inside

| Source | Limit | What the run needs |
|---|---|---|
| Wikidata | 60 seconds of query time a minute, 5 queries at once, contact details in the user agent | One request at a time |
| YouTube | 10,000 units a day | About 4,100 to list 41 channels, plus 1 for every 50 videos checked |
| TMDB | About 40 requests a second | One request for each film, kept to 20 a second |
| Database | About 500 MB, of which uploads may use 300 MB | 70 to 100 MB for the catalogue, estimated from today's row sizes |

I estimate 2 to 5 hours of running in all, spread over two days so that YouTube's daily limit is never close. The pilot will replace this estimate with a measurement.

## Design

```
            1 LIST              2 FACTS               3 CLIPS               4 CHECK
 Wikidata ────────> ingest ──────────────> people ──────────────> people.clips ─────> report
 (names, films,     (who to               films       ^                             (coverage,
  fame)              bring in,            credits     │                              failures,
                     and what             awards      │                              samples)
                     went wrong)                      │
                                   channel lists, TMDB's official clips
```

Each stage reads what it needs from the database, does the work that is left, and stops. Running it twice does nothing the second time.

```
npm run ingest -- list                 find who qualifies; brings nobody in
npm run ingest -- facts --limit 200    biography, films and awards
npm run ingest -- clips --limit 200    clips
npm run ingest -- report               who is done, who failed, and why
```

### One new table

```sql
create table ingest (
  id text primary key,        -- Wikidata id
  name text not null,
  fame integer not null,      -- decides the order
  films jsonb not null,       -- how many in each cinema
  held text,                  -- why a person must decide first, or null
  tries integer not null default 0,
  error text,                 -- the last failure, cleared on success
  tried_at timestamptz
);
```

There is no "status" column. Who is done is worked out from `people.imported_at` and `people.clips_at`, which already exist, so the two can't disagree.

### The other design I considered

| | A script with a table (chosen) | A queue on Vercel |
|---|---|---|
| New parts | One table, one script | Queue, workers, monitoring |
| If the computer sleeps | Carry on later with the same command | Keeps going |
| Channel lists (104,637 titles) | A file on this computer, as now | Need somewhere new to live |
| Cost | Nothing | Counts against the plan |

One run of a few hours doesn't justify a queue. Reconsider it if the catalogue has to refresh itself daily.

## Findings

| # | Severity | Problem | Fix |
|---|---|---|---|
| 1 | High | Listing English-language actors times out, so the largest cinema can't be imported at size. | List by fame in parts, and split a part again if it fails. |
| 2 | High | Clip matching reads every title again for every actor: about 7 hours. | Read the titles once into an index of words, and look names up in it. |
| 3 | High | Checking videos costs at least one YouTube unit per actor. 6,848 actors plus the channel lists is over the daily 10,000. | Gather likely videos from many actors and check them 50 at a time. Stop at 8,000 units and carry on the next day. |
| 4 | High | A wrong clip can't be removed for everyone. Removing it hides it for one person, and the next search finds it again. | **Built:** `data/blocked-clips.json`, applied when clips are found and when they are shown. |
| 5 | High | Nobody rechecks found clips, yet YouTube's data must be refreshed or deleted within 30 days. `scenes:check` covers only our own 45 scenes. | Recheck every found clip and drop the dead ones. 15,000 clips cost 300 units. |
| 6 | High | The live database also holds people's accounts. | The run writes only to catalogue tables. Take a Neon branch before each wave, as a way back. |
| 7 | Medium | Two workers can go over Wikidata's 60 seconds a minute, and ignoring its warnings gets a client banned. | One worker. It also removes the chance of two namesakes taking the same address at once. |
| 8 | Medium | When Wikidata is down, each batch is retried, halved and retried again, for hours. | Stop after 5 failures in a row and say how to carry on. |
| 9 | Medium | A restart skips only people imported in the last day, so a two-day run starts over. | `--older-than`, 30 days by default. |
| 10 | Medium | TMDB is asked about the same film once for every actor in it, 40 requests at a time. | Ask once for each film in a run, and slow down when told to. |
| 11 | Medium | Children, and people with adult-film work, would appear with no one having looked. | Leave out anyone known to be under 18. Hold the 54 for a yes or no each, because some are mainstream actors too. |
| 12 | Medium | The live site has no TMDB key, so the 27% without a Wikimedia photo would show initials, and no film would have a poster. | Add the key before the first wave. |
| 13 | Low | More people means more namesakes when someone adds an actor. | The rule stays: closest name, shared cinema, then the better known. Add tests with real namesakes from the list. |

## Build order

### Step 1: The list

| File | Change |
|---|---|
| `db/migrations/010-ingest.sql` | New: the table above, and `names text[]` on `people` and `films` for native names |
| `src/server/wikidata.ts` | List actors by cinema and by fame; fetch names and film titles in the original language |
| `src/server/ingest.ts` | New: what is left to do, and recording what happened |
| `scripts/ingest.ts` | New: the four commands. Replaces `scripts/import-people.ts`, keeping its `--seed` and single-id uses |

Done when: `list` finds about 6,850 people, holds the 54, leaves out the 5, and finds the same people when run again.

### Step 2: Facts

`savePerson` stays as it is, including its refusal to drop more than half of someone's credits. Around it go one worker, the stop after 5 failures, and `--older-than`.

Done when: stopping it half-way and starting again brings in everyone once.

### Step 3: Clips

| File | Change |
|---|---|
| `src/server/title-index.ts` | New: the word index. Give it a name and films, get back likely videos |
| `src/server/clip-finder.ts` | Use the index; check videos in shared batches; ask TMDB once for each film |
| `src/lib/clip-search.ts` | Match native names and titles, and refuse trailers in Korean and Japanese |
| `data/blocked-clips.json` | New: clips never to show, with a reason |
| `scripts/check-scenes.ts` | Also recheck found clips |

The rules for trusting a clip don't loosen: a trusted channel, a title naming both the film and the actor, playable everywhere, one from each film, six at most.

Done when: the 50 actors imported before the big run get the same clips as now or better, and matching all 6,848 takes minutes.

### Step 4: More channels

Coverage depends on this more than on code. These exist, and their newest 200 uploads name many of our actors. **A person must confirm that each owns the rights to what it posts** before it joins the trusted list.

| Channel | Actors named | Channel | Actors named |
|---|---|---|---|
| `@goldminestelefilms` | 62 | `@geethaarts` | 19 |
| `@sribalajimovies` | 40 | `@lycaproductions` | 14 |
| `@saregamamovies` | 36 | `@mythrimoviemakers` | 8 |
| `@sunnxt` | 29 | `@netflixkorea` | 37, by native name |
| `@sureshproductions` | 25 | `@showboxmovie` | 31, by native name |
| `@matineenow` | 20 | `@netflixjp` | 23, by native name |
| | | `@cjenmmovie` | 16, by native name |

The four native-name counts are from 400 uploads each. The YouTube budget above allows for all thirteen.

### Step 5: Pilot, 200 people

About 30 from each cinema: 10 well known, 10 from the middle and 10 from the end of the list. Run it on the local database first, then the live one.

**Carry on only if all of these hold:**

| Check | Pass |
|---|---|
| Imported without help | 98% or more |
| Clips, all watched by a person | 95% show the right actor in the right film |
| Biographies and filmographies, 40 read by a person | No wrong person, and no wrong cinema among the well known |
| YouTube units and database growth | Within a quarter of the estimate |
| Live pages | Actor page and search as fast as before |

If clips fail, tighten the rules and run the pilot again. Facts can go ahead without clips.

### Step 6: The big run

| Wave | Who | People |
|---|---|---|
| 1 | Six cinemas with 10+ films, and English with 60+ Wikipedias | 3,636 |
| 2 | Everyone else on the list | About 3,200 |

Before each wave: a Neon branch. After each wave: `report`, then look at 50 people chosen at random and every clip that more than 3 actors share. The site stays up throughout, and people appear as they are saved. A page someone opened just before can take a day to catch up.

### Step 7: Keeping it fresh

Once a month, by hand: `facts`, then `clips`, then `scenes:check`. Move it to a schedule after it has run cleanly three times. This replaces step 6 of `CATALOGUE_PLAN.md`.

## Tests

No test calls the internet.

| Behaviour | Mistake it would catch |
|---|---|
| A part of the list that times out is split and still found whole | Missing actors nobody notices |
| Listing twice changes nothing and keeps past decisions on held people | A held person slipping in |
| Someone under 18 is left out; someone held isn't imported until approved | Finding 11 |
| Stopping after any person and restarting imports everyone once | Lost or repeated work |
| Five failures in a row stop the run; one failure doesn't | Hammering a source that is down |
| The index finds what today's matching finds, on the saved titles | Clips lost to the faster method |
| 송강호 in a title finds Song Kang-ho, and 예고편 (trailer) is refused | Finding nothing, or only trailers |
| 120 videos wanted by 60 actors cost 3 requests | Running out of YouTube units |
| At the unit limit it stops cleanly and carries on the next day | Half-saved clips |
| A blocked clip is neither found again nor shown | Finding 4 |
| A removed video leaves the actor's clips; one failed check doesn't | Dead reels, or clips lost to a bad moment |
| The run never writes to a person's own tables | Finding 6 |

## What I need from you

1. **A public contact address for Wikimedia**, in `WIKIMEDIA_CONTACT`. It goes out with every request. A page that offers a way to reach you is enough, so it needn't be your email. The project's GitHub page is public and would do if its Issues are open. The app's About page has no contact details yet. More than 30 people can't be imported without it.
2. **Two keys on the live site:** `TMDB_API_KEY` and `YOUTUBE_API_KEY`.
3. **A yes or no on each new channel,** and later on the 54 people held.
4. **An hour or so to watch the pilot's clips.** It is the only real check on their quality.

## Settle before a public launch

The run makes these matter more, but doesn't cause them.

- YouTube's policy on "derived data", described in `CATALOGUE_PLAN.md`, is still unsettled. Thousands of automatic matches are a bigger reason to ask than 45 scenes were.
- TMDB is free for non-commercial use only.
- The app still lacks its own terms and an accepted privacy policy (`YOUTUBE_RULES.md`).

## Not in scope

- **Scenes chosen by a person, with a title and "why it matters".** That stays with `/review`, a few actors at a time.
- **Notes or summaries written by AI.** At this size nobody could check them.
- **Other cinemas,** such as Kannada, Bengali, Chinese or French. The list takes a new language in one line, but the app needs a new region first.
- **A bigger or paid database.** The estimate fits the free one.
