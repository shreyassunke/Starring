import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import {
  type Built,
  type Choice,
  TABLE_NAMES,
  type TableName,
  WAVES,
  type Wave,
  build,
  check,
  choose,
  countsOf,
  downloadTables,
  extrasFor,
  hashOf,
  photoAnswers,
  readAnswers,
  report,
  rulesSchema,
  summaryAnswers,
  updateAnswers,
  writeWhole,
} from "@/server/bulk";
import { createWikidata } from "@/server/wikidata";
import rulesJson from "../data/ingest-rules.json";

/**
 * Fills the catalogue in steps, each of which can be stopped and run again:
 *
 *   npm run ingest -- download --wave 1   the tables, and photo credits and summaries for the people in this wave
 *   npm run ingest -- build --wave 1      who comes in, and everything about them
 *   npm run ingest -- check               a report to read, and pass or fail
 *
 * The waves are pilot, 1, 2 and 3. Everything goes into .data/ingest, and none of these steps opens the database.
 */

const ROOT = path.join(process.cwd(), ".data", "ingest");
const PHOTOS = path.join(ROOT, "photos.json");
const SUMMARIES = path.join(ROOT, "summaries.json");
/** How many failures in a row stop the download. */
const ATTEMPTS = 5;

try {
  process.loadEnvFile(".env.local");
} catch {}

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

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
    stop(`${error instanceof Error ? error.message : String(error)}\nStopped after ${ATTEMPTS} failures in a row. What was finished is kept: run the same command again to carry on.`);
  }
  finished("Downloaded");
}

type Notes = Pick<Choice, "setAside" | "adult"> & { wave: Wave; day: string };
const lines = (rows: unknown[]) => rows.map((row) => `${JSON.stringify(row)}\n`).join("");

async function buildWave(wave: Wave) {
  const day = (await days()).find(hasTables) ?? stop("There are no tables yet. Run the download first.");
  const choice = chooseFrom(day, wave);
  const built = build(choice, { photos: await readAnswers(PHOTOS, photoAnswers), summaries: await readAnswers(SUMMARIES, summaryAnswers) });
  const folder = path.join(ROOT, day, wave);
  const making = `${folder}.tmp`;
  await rm(making, { recursive: true, force: true });
  await mkdir(making, { recursive: true });
  const notes: Notes = { wave, day, setAside: choice.setAside, adult: choice.adult };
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

/** What `check` decided, and about which files. */
type Checked = { passed: boolean; hash: string };

async function checkNewest() {
  const builds = [];
  for (const day of await days()) {
    for (const wave of WAVES) {
      const folder = path.join(ROOT, day, wave);
      const notes = path.join(folder, "notes.json");
      if (existsSync(notes)) builds.push({ day, wave, folder, made: (await stat(notes)).mtimeMs });
    }
  }
  const newest = builds.toSorted((a, b) => b.made - a.made)[0] ?? stop("There is nothing to check yet. Run the build first.");
  const notes = JSON.parse(await readFile(path.join(newest.folder, "notes.json"), "utf8")) as Notes;
  const { built, hash } = await readBuild(newest.folder);
  // The last run of this wave that passed.
  let last: Built | null = null;
  for (const { day, wave, folder } of builds) {
    const file = path.join(folder, "check.json");
    if (wave !== newest.wave || day >= newest.day || !existsSync(file)) continue;
    if (!(JSON.parse(await readFile(file, "utf8")) as Checked).passed) continue;
    last = (await readBuild(folder)).built as Built;
    break;
  }
  const problems = check(built, { rules, day: notes.day, adult: notes.adult, last: last && countsOf(last) });
  const file = path.join(newest.folder, "report.md");
  const title = `Wave ${notes.wave}, with the tables of ${notes.day}`;
  // Rows that failed the first check can't be described.
  const readable = problems.some((p) => p.check === "Shape") ? { people: [], films: [] } : (built as Built);
  await writeWhole(file, report({ built: readable, last, setAside: notes.setAside, problems, hash, title }));
  await writeWhole(path.join(newest.folder, "check.json"), JSON.stringify({ passed: !problems.length, hash } satisfies Checked));
  for (const { check: name, detail } of problems.slice(0, 20)) console.error(`${name}: ${detail}`);
  console.log(`${title}: ${problems.length ? `FAILED, ${problems.length} problems` : "passed"}. Read ${path.relative(process.cwd(), file)}`);
  finished("Checked");
  if (!problems.length) return;
  const tables = path.relative(process.cwd(), path.join(ROOT, notes.day, "tables"));
  stop(`This build can't be loaded. Fix the cause, then build and check again. If Wikidata itself is wrong, wait until it is corrected there, delete ${tables} and start from the download.`);
}

try {
  if (step === "download") await download(waveAsked());
  else if (step === "build") await buildWave(waveAsked());
  else if (step === "check") await checkNewest();
  else stop("Say what to do: download, build or check.");
} catch (error) {
  stop(error instanceof Error ? error.message : String(error));
}
