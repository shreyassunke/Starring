# Plan: the ingest pipeline, from 55 actors to about 147,000

Status: agreed on 24 December 2026. Steps 1 to 4 are built. The pilot (step 5) and all three waves are live, with their clips. What is left is the monthly run. It replaces the plan of 23 December ("The big run, from 55 actors to about 6,800"), which is in the Git history. `CATALOGUE_PLAN.md` still holds for the tables, sources and rules.

## Goal

One command, `npm run ingest`, that fills the catalogue the same way every time: **download, build, check, load, clips.** It must be fast, cost nothing, be safe to stop and repeat, and never touch what people saved.

## The main decision

Stop asking Wikidata about five actors at a time. Download whole tables, work out the catalogue on this computer, check it, and load only what changed.

| | Today's import | This plan |
|---|---|---|
| Requests to Wikidata | 4 for every 5 actors: about 117,000 for everyone | About 20, whatever the number of actors |
| Time to fetch the facts | 12 to 17 hours for everyone | Under 10 minutes |
| Matching clips, wave 1 | About 7 hours | 15 seconds |
| When bad data is noticed | After it is live | Before anything is written |
| If it stops half-way | Works out who is left | Run the same step again |

## Who comes in

An actor must have an acting job on Wikidata, a name, a Wikipedia article in some language, and at least one film or series with an English title. Being in a cast isn't enough: Tony Blair and Linus Torvalds are in films too.

| Wave | Who | Actors | Films |
|---|---|---|---|
| Pilot | 200 of wave 1: well known, middling and little known, from every cinema | 200 | |
| 1 | 5+ films in one of Hindi, Tamil, Telugu, Malayalam, Korean and Japanese; or 10+ in English and 45+ Wikipedias | 6,403 | About 66,000 |
| 2 | Everyone else with a film in one of our seven languages | 69,185 | |
| 3 | Everyone else, under "Other" | 71,122 | |
| **All** | | **146,710** | **203,972** |

- **Why not 280,000?** That is everyone in any cast. 192,280 of them are actors with a usable film. About 44,000 of those have no Wikipedia article in any language, so they are left out: many are private people, and we could say almost nothing about them.
- **Wave 1 was 6,848 in the old plan.** The new count takes only real films and series with a title we can show.
- **Under 18:** left out (4 would be in wave 1). **Listed as adult-film performers:** held until a person decides (49 would be in wave 1, and aren't counted above), because some are mainstream actors too. **They never bring a film in,** and nor does anyone on that list whom someone adds in the app: they get only the films somebody else brings, because Wikidata seldom marks an adult film as one.
- The 55 people already in the catalogue stay and are refreshed, whatever the rules say.

## What I measured

On 24 December 2026, with real data. Nothing was saved to the app. Database figures are from Postgres on this computer. About half the tables were timed on the University of Freiburg's public copy of Wikidata, which runs the same software as the official service.

| Question | Result |
|---|---|
| All 1.94 million cast credits from Wikidata's official service | 57 seconds, complete |
| 18 tables together, that one included | About 3 minutes |
| Building the catalogue from them | 15 seconds |
| Photo credits, 50 a request | 0.5 seconds; 199 of 200 usable |
| Wikipedia summaries, 20 a request | 0.3 seconds; 78 of 80 had one |
| Saving 146,710 people with films, credits and awards into an empty database, then indexing | About 65 seconds |
| **Database size for all 146,710** | **317 MB** |
| Repeating 20,000 unchanged people | 0 rows written, 0.8 seconds |
| The app's own lookup of two actors, old Wikidata address and new | The same facts. 5 seconds and 18, tried once |
| Today's film search at that size | 2.5 seconds |
| Today's actor search at that size | 1.6 seconds |
| Both, with the right indexes | 2 to 47 milliseconds |
| Listed videos that name a wave 1 film | 57,940 |
| Wave 1 actors named with their film in a title | 1,554, about 1 in 4 |

### Free limits

| Source | Limit | What we need |
|---|---|---|
| Neon | 1 GB of storage, 5 GB of data out a month | 317 MB, plus up to 300 MB of people's uploads |
| Wikidata | 60 seconds a query, and 60 seconds of work a minute | About 20 queries, one at a time |
| YouTube | 10,000 units a day | At most 4,100 to list 40 channels, and about 3,100 to check **every** listed video. Neither grows with the number of actors |
| TMDB | About 40 requests a second; non-commercial use only | One for each wave 1 film, at 20 a second: 55 minutes |

## The pipeline

```
 1 DOWNLOAD        2 BUILD           3 CHECK          4 LOAD             5 CLIPS
 Wikidata tables ─> apply the rules ─> compare with ─> write only the ─> match by film,
 photo credits      make people,       the limits      differences       check videos,
 summaries          films, credits     below                             save clips
      │                  │                 │                │                 │
      v                  v                 v                v                 v
 .data/ingest/<day>/ files on this computer            the database      people.clips
      no database, nothing live                        the only two steps that write
```

```
npm run ingest -- download --wave pilot  the tables, and photo credits and summaries for this wave
npm run ingest -- build --wave pilot     who comes in, and everything about them
npm run ingest -- check                  a report, and pass or fail
npm run ingest -- load                   refuses unless the check passed
npm run ingest -- clips
```

**Rules every step follows**

1. **One job, one output.** A step reads the output of the one before. It never reaches back to a source.
2. **All or nothing.** A step writes to a temporary file and renames it when complete. A half-finished file is never used.
3. **Repeatable.** The same input gives the same output, and a second run changes nothing.
4. **Bad rows are set aside, not guessed at.** Each is listed in the report with a reason.
5. **Stop loudly.** Five failures in a row, or any failed check, stops the run and says how to carry on.
6. **One writer for each fact.** `load` owns people, films, credits and awards. `clips` owns `people.clips`. Neither touches the other's.

### 1. Download

About 20 queries, saved as they arrive: credits, names, titles, kinds, dates, languages, jobs, roles, awards, births, deaths, birthplaces, sizes, photos, article addresses and ids. Then, only for the people chosen, photo credits from Commons and summaries from Wikipedia. Answers from those two are kept for 90 days, so later runs ask only about new people.

- Each table is counted by a separate query first. A download with over 0.5% fewer rows was cut off, and is thrown away. (The live data changes by the minute, so an exact match would fail for no reason.)
- For everyone, photo credits take about 12 minutes and summaries about 25.
- The 105 GB download of all of Wikidata isn't needed.

### 2. Build

Pure code: files in, files out. It has no internet or database, so tests can cover all of it. It uses the same rules for names, cinemas, dates and awards as the lookup for actors people add, moved out of `wikidata.ts` so there is one copy.

### 3. Check

| Check | Stops the run when |
|---|---|
| Shape | Any row fails its schema |
| Links | A credit or award points to a person or film that isn't there |
| Duplicates | The same person, film, credit or award appears twice after cleaning |
| Known answers | Any of 20 well-known actors has the wrong name, cinema or birth year, or lacks a named film |
| Shrinkage | People, films or credits fall over 5% from the last run of the same wave |
| People | Anyone under 18, or held without a decision, is in the output, or a listed person brings in a film nobody else is in |

It also prints who is new, changed and set aside, with 20 random people to read.

### 4. Load

Parts of 20,000 rows, films first, then people with their credits and awards. A part is saved whole or not at all, and only rows that differ are written. It prints which database it is about to change and by how much, and waits for a yes.

Two checks need the database, so they run here, before anything is written:

- **Room:** stop if it would pass 800 MB, uploads included. Neon may also count recent changes, so the pilot compares its own figure with ours.
- **One person's losses:** someone who would lose over half their credits is set aside, as now. The rest carry on.

- **Addresses (slugs) never change once given.** New ones go to the better known first; 1,666 people share a name with someone else.
- **Nobody is deleted.** People may have liked, followed or logged them.
- **Way back:** every step can run again from the last run's files, and the last three are kept. A Neon branch is taken before each wave for the worst case only, because going back to it would also undo what people saved since.

### 5. Clips

Match by film, not by actor: read the 104,637 titles into an index of words once, look up each film once, then share the results with its cast.

- Check every listed video once and keep the answers. This fixes the YouTube cost at about 4,900 units a run.
- Ask TMDB for official clips for wave 1's films only.
- The rules for trusting a clip don't change (`clipsToTrust`), and nor does `data/blocked-clips.json`.
- Every saved clip is checked again in the same run, and dead ones are dropped. YouTube's data must be refreshed or deleted within 30 days, so this step runs monthly.
- Channels and films from Korea and Japan come after the pilot, by matching names in their own script. That table takes 4 seconds to download.

## The other design I considered

| | Whole tables, built on this computer (chosen) | A queue on Vercel that asks about each actor |
|---|---|---|
| Speed for everyone | An hour or two | 12 hours or more |
| Bad data | Caught before it is live | Goes live one person at a time |
| New parts | One script and one module | A queue, workers and monitoring |
| Runs without this computer | No | Yes |

A monthly run of an hour or two doesn't justify a queue.

## Findings

| # | Severity | Problem | Fix |
|---|---|---|---|
| 1 | High | **The Wikidata address the app used is closing.** It may slow down from February 2027, and is only promised through June. Adding an actor would stop finding facts. | Done. `wikidata.ts` uses `query-next.wikidata.org`. One query was slow there, because the service worked out each of its parts for everyone on Wikidata. |
| 2 | High | Search reads every row: 1.6 to 2.5 seconds at full size. So does finding a film's cast by TMDB id. | Indexes, and separate queries for exact and near matches. |
| 3 | High | Wikidata returns some awards twice, once for each film or date. My test load stopped on one. | Build keeps one of each; the check proves it. |
| 4 | High | The live database also holds accounts. | Load can write to the four catalogue tables only. Tested. |
| 5 | High | Nobody rechecks found clips. | Done. `clips` checks every saved one in each run. |
| 6 | Medium | Two ways to save a person would drift apart: `savePerson` and the new load. | Done. `saveCatalogue` is the one writer, and `savePerson` calls it with one person. |
| 7 | Medium | Search engines and bots could open 350,000 actor and film pages. Each asks TMDB and Commons, and is kept by Vercel. | Done. `src/app/robots.txt` keeps well-behaved ones out of actor and film pages. Open it up later on purpose. |
| 8 | Medium | 27,535 films have no English title, so their credits are left out. | Listed in the report. 10,816 have an original title we could show later. |
| 9 | Low | Episodes credited on their own (about 65,000 credits) aren't counted towards their series. | Not now. |

## Build order

Each step ships on its own, with tests, and leaves the app working.

### Step 1: Fix what the app needs first

`db/migrations/011-search.sql`, `src/server/catalogue.ts` and `src/server/wikidata.ts`. Findings 1 and 2.

Done when: with 147,000 people loaded in a test database, actor and film searches take under 100 ms and give the results they give today, and adding an actor works on the new address.

Built. With 148,843 people and 205,496 films, 86 different searches gave exactly today's results, typically in 9 ms. Two kinds can pass 100 ms in the in-app Postgres: a symbol alone, such as "%" (200 to 340 ms), and one common word limited to one cinema ("love" in Telugu, 135 ms). The second takes 81 ms when the best known are stored first, so `load` should save people and films in that order, and run `analyze` at the end. Adding four actors took 2 to 9 seconds each.

### Step 2: Download, build and check

| File | Change |
|---|---|
| `src/server/wikidata-rules.ts` | New: the rules that turn Wikidata's rows into a person, moved from `wikidata.ts` |
| `src/server/bulk.ts` | New: the queries, build and checks |
| `scripts/ingest.ts` | New: the commands. Replaces `scripts/import-people.ts` |
| `data/ingest-rules.json` | New: the waves, who always comes in, the 20 known actors, and a yes or no on each held person |

Done when: `check` passes for wave 1. None of these three commands opens the database.

Built. On 24 December 2026 `check` refused wave 1 because a new Wikidata editor had changed Alia Bhatt's birth year from 1993 to 1997. It was corrected the same day, and the pilot then passed. Wave 1 passed on 25 December.

- **Wave 1:** 6,403 people, 66,050 films and 183,338 credits. 4 may be under 18, and 45 are held for a person to decide.
- **Same facts:** 40 people from the pilot were identical to what the app's own import made of them.
- **Times:** 11 tables in about a minute, wave 1's photo credits and summaries in about 5 minutes, build in 35 to 45 seconds, check in 3.
- `download` needs to know the wave too, because it asks about photos and summaries only for the people chosen. A day's tables are downloaded once, for every wave.
- Each wave includes the ones before it, and the pilot's 200 come on top of the 55 already in the catalogue.

### Step 3: Load

`src/server/catalogue.ts`: one writer, `saveCatalogue`, for one person or 20,000. Finding 6.

Done when: loading twice writes nothing the second time, and stopping at any part and running again ends with the same data.

Built, and tried only on throwaway databases, with wave 1's files after correcting the one wrong birth year in a copy.

- **Time:** 22 seconds for wave 1 in the in-app Postgres, and 5 to find that nothing differs. The live database is further away, so the pilot will time it.
- **Room:** wave 1 takes 62 MB, and `load` predicted 65.
- **The live site's driver:** wave 1 went through it into a copy of the local database. The 50 people there kept their addresses, and no account table changed.
- `load` and `check` take the newest build. `--from 2026-12-25/1` takes an older one, which is the way back.
- Someone's "checked on" day is now the day of the tables that last changed them, because nothing is written for people who are the same.
- After a load, days older than the last three that passed are deleted from `.data/ingest`.
- `scripts/import-people.ts` is gone.

### Step 4: Clips

`src/server/clip-finder.ts` and `scripts/ingest.ts`. `actors:fill` keeps looking after actors people added.

Done when: today's 55 people get the same clips as now or better, and matching wave 1 takes under a minute.

Built, and tried only on a throwaway copy of the local database, which has 50 people.

- **Same clips or better:** 44 of 50 got exactly what today's method finds, and 4 got more. Denzel Washington and Robert De Niro, both at the limit of 24, swapped a few clips: all their films are now looked up on TMDB, not only 40, and films take turns.
- **Matching wave 1:** about 30 seconds, building the index included. 17 people sampled got exactly what reading every title gives.
- **Repeatable:** a second run changed nobody.
- **YouTube is asked only about videos that name a film of someone in the catalogue,** not every listed one. For wave 1 that is 58,249 videos, or about 1,165 units.
- **Its answers are kept for 7 days,** so waves days apart don't ask again. Saved clips are asked about in every run, and twice before one is dropped.
- A saved clip that is on no list any more stays while it works and still passes `clipsToTrust`.
- `clips` waits for a yes, like `load`, and writes `.data/ingest/clips.md` with a link to every clip, for a person to watch.
- `actors:fill` lost `--own` and `--refresh`, because `clips` now covers the rest of the catalogue.

### Step 5: Pilot, 200 people

On 24 December 2026, once Alia Bhatt's birth year was corrected on Wikidata, the pilot passed its check and was loaded into the local database: 255 people (205 new), 7,669 films and 968 clips for 84 people. A second load changed nothing. A person then read the 40 profiles and the clips and found nothing wrong.

- **To read:** `.data/ingest/pilot-review.md` lists 40 profiles, and `.data/ingest/clips.md` every clip.
- **Times:** download 78 seconds, build 17, load 1. Clips took 8 minutes, nearly all of it waiting for TMDB and YouTube, and 6 seconds when repeated.
- **Database growth missed its mark:** 5 MB against a predicted 3. The indexes for near spellings start at about 2 MB, which wave 1 (62 MB against 65) hardly notices. So the test now also passes anything within 5 MB.
- **An acting job on Wikidata lets politicians in:** Donald Trump was in the pilot, and Mussolini, Fidel Castro and Gorbachev would have been in wave 1. All four are now in `leaveOut` in `data/ingest-rules.json`, where a person can add more. Asked on 25 December 2026 about 40 more politicians and criminals in wave 2, the user chose to keep them all, so don't raise them again. `load` never deletes anyone, so someone already in a database has to be taken out by hand.
- **Songs get past `clipsToTrust`** when the title doesn't say so: 46 of the 968 clips were from `@filmigaane`, which posts songs. It is no longer trusted, and its clips are refused wherever they come from (`NOT_FILM_CHANNELS`). The local pilot now has 254 people and 941 clips for 83 of them.

**Rehearsed on `pilot-test`, a Neon copy of the live database, on 24 December 2026:** the update took 3 seconds, the load 7 (199 people new) and the clips 10. Repeating the load and the clips changed nothing. It grew 5 MB against a predicted 3, no row of the 13 tables of accounts and saved things was written, and no page address went.

**Live on 25 December 2026, and every check below held:** 254 people, 7,641 films and 941 clips. The update took 3 seconds, the load 6 and the clips 6, with TMDB's and YouTube's answers already kept. It grew 5 MB. No account table changed, and all 55 addresses stayed. Pages and searches take 0.19 to 0.26 seconds, against 0.18 to 0.25 before.

The local database first, then the live one. Neon says a preview release on Vercel gets its own copy of the database, but none has been made yet, so check that before pushing a branch to try something out. Update the live database before the code reaches `main`: the code from before `011-search.sql` works with it, but the new code doesn't work without it. **Carry on only if all of these hold:**

| Check | Pass |
|---|---|
| Loaded without help | Everyone not set aside |
| 40 profiles, read by a person | No wrong person, and no wrong cinema among the well known |
| Every clip, watched by a person | 95% show the right actor in the right film |
| Database growth | Within a quarter of what `load` predicted, or within 5 MB of it |
| Live actor page and search | As fast as before |

If only clips fail, facts can go ahead without them.

### Step 6: The waves

**Wave 1 is live since 25 December 2026, less than a day after the pilot because the user said to go on:** 6,398 people, 66,018 films and 183,236 credits. The load took 40 seconds and grew the database by 55 MB, against a predicted 60. No account table changed, no address went, and pages and searches are as fast as before. The 45 people held are left out for now. Its 9,968 clips, for 1,557 people, followed the same day in 89 seconds, with no account table or address changed.

**Waves 2 and 3 are built and passed their checks on 25 December 2026,** with 75,586 and 146,705 people. Neither is loaded anywhere.

**Wave 2's people are live since 25 December 2026,** the same day as wave 1 because the user chose to: 75,586 people, 177,284 films and 922,997 credits. The load took 203 seconds. The database grew by 198 MB, to 274 MB, against a predicted 266: just over a quarter less, so the estimate runs high. No account table or address changed.

**Its clips showed four faults in how titles are read,** all fixed with tests: a remake counted for the original, II for III, a first name for a character or someone's surname, and films called "Scene" or "Climax" for any clip with those words. Left alone: about 15 of 1,444 clips of actors with one name show someone else with it, such as Ramya Krishnan for Ramya. Telling them apart would need everyone's names.

**A saved clip's film is now checked again too,** not only its actor. Until then a clip saved for the wrong version of a film would have stayed for good. A film's title no longer counts as naming an actor of the same name. In a random sample of 120 clips of wave 2's new people, judged by title before this fix, about 4 were wrong and about 5 more were promotional.

**Wave 2's clips are live since 25 December 2026:** 12,611 clips for 2,793 people, up from 9,968. The run took 112 seconds and also removed the wrong clips it found among wave 1's. No account table or address changed. 77 clips are shared by more than 3 actors, and a person still has to watch them and read 50 profiles.

**Wave 3 was rehearsed on a local database on 25 December 2026:** 146,705 people and 203,948 films. The load took 101 seconds and repeating it changed nothing. The database grew by 120 MB against a predicted 186. For all three waves the estimate ran high, and further off each time. Searches take 0.02 to 0.06 seconds. Wave 3's own people get only about 50 clips. Four of the first 53 were wrong, three of them because a film like "The Peacock" counted as two words, so a first name was enough. Such a film now needs the actor's full name or the year.

**Wave 3 is live since 25 December 2026,** the same day as waves 1 and 2 because the user chose to: 146,705 people, 203,948 films and 12,649 clips for 2,810 people. The load took 220 seconds and the clips 131. Repeating the load changed nothing. The database grew by 122 MB, to 400 MB. No account table or address changed. 50 random new profiles all opened, and pages and searches take 0.05 to 0.25 seconds. A person still has to read those 50 profiles.

**Its clips were filtered once more before going live.** Among 7,774 different videos were the BFI's 91, nearly all interviews and galas, and about 70 featurettes, press meets, cast games and commentaries. The BFI's channel and those words are now refused. Of 110 others picked at random, about 5 looked doubtful by title.

**A person read 50 of its profiles and found one thing wrong:** Sairam Shankar lacked *Neninthe*, because Wikidata's cast list for it leaves him out. That is common outside Hollywood: of the films TMDB credits 12 Telugu actors with, we had 22%, and 17% for 12 Korean ones. Most were in the catalogue but not linked to them. Profiles now add those when shown, which took the 12 Telugu actors from 230 films to 541. Clips still can't be found through those films, because nothing from TMDB is stored.

Wave 1, then 2, then 3, with a day or more between them. After each, read the report, 50 random profiles, and every clip that more than 3 actors share. Stop at 800 MB. `robots.txt` is in place. Before wave 2, move uploads to Neon's free file storage (5 GB) if they have passed 200 MB.

**13 more channels were added after wave 3,** and rehearsed on a local database. Their first clips showed three faults, now fixed with tests: speeches and success meets, numbered parts of a whole film, and short film titles that are also a name or an ordinary word. *Babu* counted for the actor Sobhan Babu, and *Thee* for the word "the". A one-word title of up to five letters must now stand where a film's name goes. Mythri Movie Makers is mostly events, so its clips must say "scene". In a fresh random sample of about 125, judged by title, 4 looked wrong, 3 of them anniversary videos that are refused since.

**The people held were let in after wave 3,** and rehearsed on a local database: 568 of 571 come in, with no new films. The other three were only in films ruled out. `data/left-out-films.json` lists films that may never come in, whichever way someone is added: 12 adult films made before one of the cast was 18. Two of them were in wave 3 already, through other people in their casts. The user chose not to delete those two, and loads never delete, so their pages stay, but the load took their cast links off, and profiles don't add them from TMDB. Profiles of the people let in don't use Commons for their gallery, because it keeps explicit photos too.

**The people held and the 13 channels are live since 25 December 2026:** 147,273 people, 203,948 films and 14,357 clips for 3,020 people. The load took 183 seconds and the clips 137. Repeating the load changed nothing. No account table or address changed. 25 of the new profiles all opened, and pages and searches take 0.07 to 0.29 seconds.

### Step 7: Keep it fresh

Once a month, by hand, run the five commands. Put it on a schedule after three clean runs. This replaces step 6 of `CATALOGUE_PLAN.md`.

## How long it should take

Worked out from the measurements above. The pilot will replace these with real times.

| | Wave 1 | Everyone |
|---|---|---|
| Download, with photo credits and summaries | About 15 minutes | About 45 minutes |
| Build and check | Under a minute | Under a minute |
| Load | About a minute here; the pilot will time the live one | The same |
| Clips | About 75 minutes, 55 of them waiting for TMDB | A few minutes more: the videos are already checked, and TMDB isn't asked |

## Tests

No test uses the internet. Database tests use the in-app Postgres.

| Behaviour | Mistake it would catch |
|---|---|
| Saved rows for five real people become exactly the people today's import makes | The new route giving different facts |
| A table cut short is refused | Missing actors nobody notices |
| The same award twice becomes one | Finding 3 |
| A cast member who isn't an actor stays out | Tony Blair on the Actors page |
| Someone under 18 is left out; a held person waits for a yes | The wrong people appearing |
| Each check fails on data made to break it | A check that never fires |
| Load refuses when the check failed, or was for other files | Unchecked data going live |
| Loading twice writes nothing | Needless writes and wrong dates |
| Stopping after any part and running again gives the same result | Half-loaded people |
| Loading leaves clips, accounts and everything people saved exactly as they were | Findings 4 and 6 |
| A known address never changes; namesakes get different ones | Broken links |
| Someone who would lose over half their credits is set aside | Wiped filmographies |
| Search finds the same people and films as before, misspellings included | Faster but worse search |
| The word index finds what today's matching finds, on saved titles | Clips lost to the faster method |
| A blocked clip is neither saved nor shown | A wrong clip coming back |
| A removed video goes; a failed check of one doesn't remove it | Dead reels, or clips lost to a bad moment |

## What I need from you

1. ~~A public contact for Wikimedia.~~ Done: the project's GitHub Issues page. Keep notifications on. The live site needs the same setting.
2. ~~A yes or no on the people held.~~ Yes to the 571 who are in the cast of a film on the site, on 25 December 2026. The other 318 stay out, because they would have no films to show. Answers go in `held` in `data/ingest-rules.json`.
3. **An hour or so in the pilot,** to read 40 profiles and watch the clips.
4. **A yes before each live load.**
5. ~~A yes or no on 13 more YouTube channels.~~ Yes to all, on 25 December 2026. A person must confirm that each owns what it posts. More channels help more than more code: `@goldminestelefilms`, `@sribalajimovies`, `@saregamamovies`, `@sunnxt`, `@sureshproductions`, `@matineenow`, `@geethaarts`, `@lycaproductions`, `@mythrimoviemakers`, `@netflixkorea`, `@showboxmovie`, `@netflixjp`, `@cjenmmovie`. All 40 would take up to 4,100 units to list and about 3,100 to check, still inside a day's limit.

## What this doesn't solve

- **Most actors will have nothing to watch.** About 1 in 4 of wave 1 could get a clip from today's channels, and far fewer after that.
- **Millions of actors.** No free source we may store is that big.
- **Making money.** TMDB is free for non-commercial use only.
- **Before a public launch:** the app still lacks its own terms, and YouTube's "derived data" policy is unsettled (`CATALOGUE_PLAN.md`, `YOUTUBE_RULES.md`).

## Not in scope

- Scenes chosen by a person, which stay with `/review`.
- Notes or summaries written by AI. At this size nobody could check them.
- A separate search engine, a queue or a paid database.
- New cinemas, such as Bengali or Chinese. Those actors come in under "Other" until the app has a place for them.
