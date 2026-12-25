import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import {
  type Built,
  type Checked,
  type Choice,
  MOST_ROOM,
  TABLE_NAMES,
  type TableName,
  WAVES,
  type Wave,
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
import { type Changes, databaseSize, saveCatalogue, tidyCatalogue } from "@/server/catalogue";
import { getDb, usesLocalDatabase } from "@/server/db";
import { createWikidata } from "@/server/wikidata";
import rulesJson from "../data/ingest-rules.json";

/**
 * Fills the catalogue in steps, each of which can be stopped and run again:
 *
 *   npm run ingest -- download --wave 1   the tables, and photo credits and summaries for the people in this wave
 *   npm run ingest -- build --wave 1      who comes in, and everything about them
 *   npm run ingest -- check               a report to read, and pass or fail
 *   npm run ingest -- load                puts what passed into the database, after a yes
 *
 * The waves are pilot, 1, 2 and 3. Everything goes into .data/ingest, and only load opens the database: the one in
 * DATABASE_URL, or the local one. Check and load take the newest build, or an older one: --from 2026-12-25/1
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

async function load() {
  const { day, folder, title, built, hash } = await buildAsked();
  const refusal = whyNotLoad(await readChecked(folder), hash);
  if (refusal) stop(`${title}: ${refusal}`);
  // The check read every row of these very files.
  const catalogue = built as Built;
  const { hostname, pathname } = new URL(process.env.DATABASE_URL || "local:");
  const target = usesLocalDatabase() ? "the local database in .data/db" : `the database${pathname.replace("/", " ")} at ${hostname}`;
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
  else stop("Say what to do: download, build, check or load.");
} catch (error) {
  stop(reasonOf(error));
}
