import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { z } from "zod";
import {
  type Built,
  type Checked,
  type Choice,
  MOST_ROOM,
  TABLE_NAMES,
  type TableName,
  WAVES,
  type Wave,
  answersSchema,
  build,
  check,
  checkedSchema,
  choose,
  countsOf,
  downloadTables,
  extrasFor,
  hashOf,
  outdated,
  photoAnswers,
  readAnswers,
  report,
  roomNeeded,
  rulesSchema,
  summaryAnswers,
  updateAnswers,
  whyNotLoad,
  writeWhole,
} from "@/server/bulk";
import { type Changes, clipTargets, databaseSize, saveCatalogue, saveClips, tidyCatalogue } from "@/server/catalogue";
import { type ClipTarget, clipsAmong, findVideosOf, indexUploads, loadVideos, videoSchema } from "@/server/clip-finder";
import { getDb, usesLocalDatabase } from "@/server/db";
import { findOfficialClips } from "@/server/tmdb";
import { createWikidata } from "@/server/wikidata";
import rulesJson from "../data/ingest-rules.json";
import { allUploads } from "./channel-uploads";

/**
 * Fills the catalogue in steps, each of which can be stopped and run again:
 *
 *   npm run ingest -- download --wave 1   the tables, and photo credits and summaries for the people in this wave
 *   npm run ingest -- build --wave 1      who comes in, and everything about them
 *   npm run ingest -- check               a report to read, and pass or fail
 *   npm run ingest -- load                puts what passed into the database, after a yes
 *   npm run ingest -- clips               finds everyone's clips and checks the saved ones, and saves them after a yes
 *
 * The waves are pilot, 1, 2 and 3. Everything goes into .data/ingest, and only load and clips open the database: the
 * one in DATABASE_URL, or the local one. Check and load take the newest build, or an older one: --from 2026-12-25/1
 */

const ROOT = path.join(process.cwd(), ".data", "ingest");
const PHOTOS = path.join(ROOT, "photos.json");
const SUMMARIES = path.join(ROOT, "summaries.json");
const VIDEOS = path.join(ROOT, "videos.json");
const OFFICIAL = path.join(ROOT, "official-clips.json");
/** How many failures in a row stop a step. */
const ATTEMPTS = 5;

try {
  process.loadEnvFile(".env.local");
} catch {}

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const args = process.argv.slice(2);
const [step] = args;
const rules = rulesSchema.parse(rulesJson);
const startedAt = Date.now();
const finished = (what: string) => console.log(`${what} in ${Math.round((Date.now() - startedAt) / 1000)} seconds.`);

function waveAsked(): Wave {
  const asked = args[args.indexOf("--wave") + 1];
  const wave = args.includes("--wave") && WAVES.find((w) => w === asked);
  return wave || stop(`Say which wave: --wave ${WAVES.join(", --wave ")}.`);
}

/** The days there are tables for, newest first. */
async function days(): Promise<string[]> {
  const names = existsSync(ROOT) ? await readdir(ROOT) : [];
  return names.filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name)).sort().reverse();
}
const tableFile = (day: string, name: TableName) => path.join(ROOT, day, "tables", `${name}.tsv`);
const hasTables = (day: string) => TABLE_NAMES.every((name) => existsSync(tableFile(day, name)));
const chooseFrom = (day: string, wave: Wave) => choose((name) => readFileSync(tableFile(day, name), "utf8"), { wave, rules, day });

async function download(wave: Wave) {
  const contact = process.env.WIKIMEDIA_CONTACT?.trim();
  if (!contact) stop("Set WIKIMEDIA_CONTACT in .env.local to a public page or address first. Wikimedia asks for one, and it is sent with every request.");
  const wikidata = createWikidata({ contact, attempts: ATTEMPTS });
  const day = new Date(startedAt).toISOString().slice(0, 10);
  const log = (line: string) => console.log(line);
  try {
    await downloadTables(path.join(ROOT, day, "tables"), wikidata, log);
    const { photos, articles } = extrasFor(chooseFrom(day, wave));
    // Two different sites, so neither gets more than one request at a time.
    await Promise.all([
      updateAnswers(PHOTOS, { schema: photoAnswers, wanted: photos, atOnce: 50, ask: wikidata.loadPhotos, now: startedAt, log }),
      updateAnswers(SUMMARIES, { schema: summaryAnswers, wanted: articles, atOnce: 20, ask: wikidata.loadSummaries, now: startedAt, log }),
    ]);
  } catch (error) {
    stop(`${reasonOf(error)}\nStopped after ${ATTEMPTS} failures in a row. What was finished is kept: run the same command again to carry on.`);
  }
  finished("Downloaded");
}

type Notes = Pick<Choice, "setAside" | "adult" | "first"> & { wave: Wave; day: string };
const lines = (rows: unknown[]) => rows.map((row) => `${JSON.stringify(row)}\n`).join("");

async function buildWave(wave: Wave) {
  const day = (await days()).find(hasTables) ?? stop("There are no tables yet. Run the download first.");
  const choice = chooseFrom(day, wave);
  const built = build(choice, { photos: await readAnswers(PHOTOS, photoAnswers), summaries: await readAnswers(SUMMARIES, summaryAnswers) });
  const folder = path.join(ROOT, day, wave);
  const making = `${folder}.tmp`;
  await rm(making, { recursive: true, force: true });
  await mkdir(making, { recursive: true });
  const notes: Notes = { wave, day, setAside: choice.setAside, adult: choice.adult, first: choice.first };
  await writeWhole(path.join(making, "films.ndjson"), lines(built.films));
  await writeWhole(path.join(making, "people.ndjson"), lines(built.people));
  await writeWhole(path.join(making, "notes.json"), JSON.stringify(notes));
  // An older check goes with the files it was for.
  await rm(folder, { recursive: true, force: true });
  await rename(making, folder);
  const { people, films, credits } = countsOf(built);
  console.log(`Wave ${wave}, with the tables of ${day}: ${people} people, ${films} films and ${credits} credits. ${choice.setAside.length} set aside.`);
  finished("Built");
}

async function readBuild(folder: string) {
  const [films, people] = await Promise.all(["films.ndjson", "people.ndjson"].map((file) => readFile(path.join(folder, file), "utf8")));
  const parse = (text: string): unknown[] => text.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { built: { films: parse(films!), people: parse(people!) }, hash: hashOf(films!, people!) };
}

async function readChecked(folder: string): Promise<Checked | null> {
  const file = path.join(folder, "check.json");
  return existsSync(file) ? checkedSchema.parse(JSON.parse(await readFile(file, "utf8"))) : null;
}

/** Every build there is, newest day first. */
async function allBuilds() {
  const builds = [];
  for (const day of await days()) {
    for (const wave of WAVES) {
      const folder = path.join(ROOT, day, wave);
      const notes = path.join(folder, "notes.json");
      if (existsSync(notes)) builds.push({ day, wave, folder, made: (await stat(notes)).mtimeMs });
    }
  }
  return builds;
}

/** The build made last, or the one named by `--from`. */
async function buildAsked() {
  const builds = await allBuilds();
  const from = args.includes("--from") ? (args[args.indexOf("--from") + 1] ?? "") : null;
  const asked = from === null ? builds.toSorted((a, b) => b.made - a.made)[0] : builds.find((b) => `${b.day}/${b.wave}` === from);
  if (!asked) stop(from === null ? "There are no files yet. Run the build first." : `There is no build "${from}". There are: ${builds.map((b) => `${b.day}/${b.wave}`).join(", ") || "none"}.`);
  const notes = JSON.parse(await readFile(path.join(asked.folder, "notes.json"), "utf8")) as Notes;
  return { ...asked, notes, title: `Wave ${asked.wave}, with the tables of ${asked.day}`, ...(await readBuild(asked.folder)) };
}

async function checkBuild() {
  const { day, wave, folder, notes, title, built, hash } = await buildAsked();
  // The last run of this wave that passed.
  let last: Built | null = null;
  for (const older of await allBuilds()) {
    if (older.wave !== wave || older.day >= day || !(await readChecked(older.folder))?.passed) continue;
    last = (await readBuild(older.folder)).built as Built;
    break;
  }
  const problems = check(built, { rules, day, adult: notes.adult, last: last && countsOf(last) });
  const file = path.join(folder, "report.md");
  // Rows that failed the first check can't be described.
  const readable = problems.some((p) => p.check === "Shape") ? { people: [], films: [] } : (built as Built);
  await writeWhole(file, report({ built: readable, last, setAside: notes.setAside, problems, hash, title }));
  await writeWhole(path.join(folder, "check.json"), JSON.stringify({ passed: !problems.length, hash } satisfies Checked));
  for (const { check: name, detail } of problems.slice(0, 20)) console.error(`${name}: ${detail}`);
  console.log(`${title}: ${problems.length ? `FAILED, ${problems.length} problems` : "passed"}. Read ${path.relative(process.cwd(), file)}`);
  finished("Checked");
  if (!problems.length) return;
  const tables = path.relative(process.cwd(), path.join(ROOT, day, "tables"));
  stop(`This build can't be loaded. Fix the cause, then build and check again. If Wikidata itself is wrong, wait until it is corrected there, delete ${tables} and start from the download.`);
}

const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;
const describe = (changes: Changes) =>
  Object.entries(changes).map(([table, { added, changed, removed }]) => {
    const [fresh, edited, gone] = [added, changed, removed].map((n) => n.toLocaleString("en"));
    return `  ${table.padEnd(8)} ${fresh} new, ${edited} changed${removed ? `, ${gone} removed` : ""}`;
  });

/** Asks for a yes. No answer, as when nobody is at the keyboard, is a no. */
async function agreed(question: string): Promise<boolean> {
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  const closed = new Promise<string>((resolve) => lines.once("close", () => resolve("")));
  const answer = await Promise.race([lines.question(question), closed]);
  lines.close();
  return answer.trim().toLowerCase() === "yes";
}

/** Which database would change, without its password. */
function databaseName(): string {
  if (usesLocalDatabase()) return "the local database in .data/db";
  const { hostname, pathname } = new URL(process.env.DATABASE_URL!);
  return `the database${pathname.replace("/", " ")} at ${hostname}`;
}

async function load() {
  const { day, folder, title, built, hash } = await buildAsked();
  const refusal = whyNotLoad(await readChecked(folder), hash);
  if (refusal) stop(`${title}: ${refusal}`);
  // The check read every row of these very files.
  const catalogue = built as Built;
  const target = databaseName();
  const db = await getDb();
  try {
    const options = { checkedAt: new Date(day), attempts: ATTEMPTS };
    const { changes, setAside } = await saveCatalogue(db, catalogue, { ...options, dryRun: true });
    const [size, room] = [await databaseSize(db), roomNeeded(changes)];
    console.log(`${title}\nInto ${target}, which holds ${megabytes(size)} and would grow by about ${megabytes(room)}:`);
    console.log(describe(changes).join("\n"));
    if (setAside.length) console.log(`${setAside.length} set aside, and left as they are:\n${setAside.map((p) => `  ${p.name} (${p.id}): ${p.reason}`).join("\n")}`);
    if (size + room > MOST_ROOM) return refuse(`That would pass ${megabytes(MOST_ROOM)}, so nothing was changed.`);
    if (Object.values(changes).every((c) => c.added + c.changed + c.removed === 0)) return console.log("Nothing differs, so there is nothing to do.");
    if (!(await agreed(`Change ${target}? Type yes to go on: `))) return refuse("Nothing was changed.");
    const from = Date.now();
    const saved = await saveCatalogue(db, catalogue, { ...options, onPart: (done, of) => console.log(`Saved part ${done} of ${of}`) });
    await tidyCatalogue(db);
    console.log(`Saved in ${Math.round((Date.now() - from) / 1000)} seconds:\n${describe(saved.changes).join("\n")}`);
    console.log(`The database grew by ${megabytes((await databaseSize(db)) - size)}, to ${megabytes(await databaseSize(db))}.`);
  } catch (error) {
    return refuse(`${reasonOf(error)}\nStopped after ${ATTEMPTS} failures in a row. Parts already saved are kept: run the same command again to carry on.`);
  } finally {
    await db.destroy();
  }
  const runs = await Promise.all((await allBuilds()).map(async (b) => ({ day: b.day, passed: (await readChecked(b.folder))?.passed ?? false })));
  const passed = new Set(runs.filter((run) => run.passed).map((run) => run.day));
  for (const old of outdated((await days()).map((d) => ({ day: d, passed: passed.has(d) })))) {
    await rm(path.join(ROOT, old), { recursive: true, force: true });
    console.log(`Deleted the files of ${old}. The last three runs are kept.`);
  }
}

const DAY = 24 * 60 * 60 * 1000;
/** Long enough to run the waves days apart, and well inside the 30 days YouTube allows. */
const KEEP_VIDEOS_FOR = 7 * DAY;
/** TMDB accepts about 40 requests a second. */
const TMDB_A_SECOND = 20;
const videoAnswers = answersSchema(videoSchema);
const officialAnswers = answersSchema(z.array(z.string()));

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Asks again after a failure. A used-up daily limit won't pass by waiting. */
async function insist<T>(ask: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask();
    } catch (error) {
      if (attempt === ATTEMPTS || reasonOf(error).endsWith("answered 403")) throw error;
      await wait(1000 * attempt);
    }
  }
}

async function findOfficial(targets: (ClipTarget & { id: string })[], key: string): Promise<Map<string, string[]>> {
  const newest = (await allBuilds()).toSorted((a, b) => b.made - a.made)[0];
  const notes = newest && (JSON.parse(await readFile(path.join(newest.folder, "notes.json"), "utf8")) as Partial<Notes>);
  const first = notes?.first && new Set(notes.first);
  const films = new Map<string, Parameters<typeof findOfficialClips>[0]>(
    targets.filter((t) => !first || first.has(t.id) || t.clips.length).flatMap((t) => t.films.flatMap((f) => (f.tmdbId && f.year ? [[`${f.kind}/${f.tmdbId}`, { ...f, tmdbId: f.tmdbId }] as const] : []))),
  );
  console.log(`Asking TMDB about ${films.size.toLocaleString("en")} films…`);
  await updateAnswers(OFFICIAL, {
    schema: officialAnswers,
    wanted: [...films.keys()],
    atOnce: TMDB_A_SECOND,
    keepFor: () => KEEP_VIDEOS_FOR,
    now: startedAt,
    log: (line) => console.log(line),
    ask: async (batch) => {
      const [found] = await Promise.all([
        Promise.all(
          batch.map(async (name) => {
            // A film TMDB has since removed has no clips.
            const ids = await insist(() => findOfficialClips(films.get(name)!, key).catch((error) => (reasonOf(error).endsWith("answered 404") ? [] : Promise.reject(error))));
            return [name, ids] as const;
          }),
        ),
        wait(1000),
      ]);
      return new Map(found);
    },
  });
  const answers = await readAnswers(OFFICIAL, officialAnswers);
  return new Map(targets.flatMap((t) => t.films.flatMap((f) => (f.tmdbId && answers[`${f.kind}/${f.tmdbId}`]?.value?.length ? [[f.id, answers[`${f.kind}/${f.tmdbId}`]!.value!] as const] : []))));
}

async function clips() {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) stop("Set YOUTUBE_API_KEY in .env.local first (see .env.example).");
  const tmdbKey = process.env.TMDB_API_KEY;
  if (!tmdbKey) console.log("TMDB_API_KEY isn't set, so only YouTube channels are searched.");
  const target = databaseName();
  await mkdir(ROOT, { recursive: true });
  const db = await getDb();
  try {
    const targets: (ClipTarget & { id: string })[] = [];
    for await (const person of clipTargets(db)) targets.push(person);
    const official = tmdbKey ? await findOfficial(targets, tmdbKey) : new Map<string, string[]>();
    const index = indexUploads(await allUploads(key, { whole: true }));
    const matching = Date.now();
    const found = new Map(targets.map((t) => [t.slug, findVideosOf(t, { index, official })]));
    console.log(`Matched ${targets.length.toLocaleString("en")} people in ${Math.round((Date.now() - matching) / 1000)} seconds.`);

    const saved = new Set(targets.flatMap((t) => t.clips.map((c) => c.youtubeId)));
    await updateAnswers(VIDEOS, {
      schema: videoAnswers,
      wanted: [...found.values()].flatMap((list) => list.map((f) => f.youtubeId)),
      atOnce: 50,
      // What is saved is checked again in every run.
      keepFor: (id) => (saved.has(id) ? DAY : KEEP_VIDEOS_FOR),
      now: startedAt,
      log: (line) => console.log(line),
      ask: async (batch) => {
        const videos = await insist(() => loadVideos(batch, key));
        // Before a saved clip is dropped, YouTube is asked a second time.
        const missing = batch.filter((id) => saved.has(id) && !videos.has(id));
        if (missing.length) for (const [id, video] of await insist(() => loadVideos(missing, key))) videos.set(id, video);
        return videos;
      },
    });
    const videos = new Map(Object.entries(await readAnswers(VIDEOS, videoAnswers)).map(([id, { value }]) => [id, value]));
    const results = targets.map((t) => ({ person: t, clips: clipsAmong(found.get(t.slug)!, videos, t.name) }));
    const differs = results.filter(({ person, clips: next }) => JSON.stringify(next.map((c) => c.youtubeId)) !== JSON.stringify(person.clips.map((c) => c.youtubeId)));
    const has = results.filter((r) => r.clips.length);
    const file = path.join(ROOT, "clips.md");
    await writeWhole(file, clipsReport(results));
    console.log(`Into ${target}: ${has.length.toLocaleString("en")} of ${targets.length.toLocaleString("en")} people would have clips, ${has.reduce((n, r) => n + r.clips.length, 0).toLocaleString("en")} in all.`);
    console.log(`${differs.length.toLocaleString("en")} people differ from what is saved. Read ${path.relative(process.cwd(), file)}`);
    // Those with clips are saved even when nothing differs, because the day they were checked does.
    const saving = results.filter((r) => r.clips.length || r.person.clips.length).map(({ person, clips: next }) => ({ slug: person.slug, clips: next, before: person.clips }));
    if (!saving.length) return console.log("There is nothing to save.");
    if (!(await agreed(`Change ${target}? Type yes to go on: `))) return refuse("Nothing was changed.");
    let count = 0;
    for (let i = 0; i < saving.length; i += 1000) count += await insist(() => saveClips(db, saving.slice(i, i + 1000)));
    console.log(`Saved the clips of ${count.toLocaleString("en")} people.${count < saving.length ? ` ${saving.length - count} were changed by the app meanwhile, and left alone.` : ""}`);
    finished("Done");
  } catch (error) {
    return refuse(`${reasonOf(error)}\nStopped. No clip was dropped because of this, and answers already here are kept: run the same command again to carry on. YouTube's daily limit starts again at midnight Pacific time.`);
  } finally {
    await db.destroy();
  }
}

/** For a person to watch and judge. It has our own words only, because YouTube's titles may not be kept. */
function clipsReport(results: { person: ClipTarget; clips: ClipTarget["clips"] }[]): string {
  const link = (id: string) => `https://www.youtube.com/watch?v=${id}`;
  const gone = results.flatMap(({ person, clips: next }) => person.clips.filter((c) => !next.some((n) => n.youtubeId === c.youtubeId)).map((c) => `- ${person.name}, ${c.film} (${c.year}): ${link(c.youtubeId)}`));
  const sharing = Map.groupBy(results.flatMap(({ person, clips: next }) => next.map((c) => ({ ...c, name: person.name }))), (c) => c.youtubeId);
  const shared = [...sharing].filter(([, list]) => list.length > 3).map(([id, list]) => `- ${list[0]!.film} (${list[0]!.year}), ${list.map((c) => c.name).join(", ")}: ${link(id)}`);
  const everyone = results.filter((r) => r.clips.length).map(({ person, clips: next }) => `### ${person.name}\n\n${next.map((c) => `- [ ] ${c.film} (${c.year}): ${link(c.youtubeId)}`).join("\n")}`);
  return [
    `# Clips found on ${new Date(startedAt).toISOString().slice(0, 10)}`,
    `To rule a clip out for everyone, add its id and the reason to data/blocked-clips.json, and run this step again.`,
    `## No longer shown (${gone.length})`,
    gone.join("\n") || "None.",
    `## Shared by more than 3 actors (${shared.length})`,
    shared.join("\n") || "None.",
    `## Everyone's clips`,
    ...everyone,
  ].join("\n\n") + "\n";
}

/** Like `stop`, but lets the database close first. */
function refuse(message: string) {
  console.error(message);
  process.exitCode = 1;
}

try {
  if (step === "download") await download(waveAsked());
  else if (step === "build") await buildWave(waveAsked());
  else if (step === "check") await checkBuild();
  else if (step === "load") await load();
  else if (step === "clips") await clips();
  else stop("Say what to do: download, build, check, load or clips.");
} catch (error) {
  stop(reasonOf(error));
}
