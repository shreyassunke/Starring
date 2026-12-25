import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { type Photo, bioSchema, mayBeUnder18, photoSchema, plain } from "@/lib/catalogue";
import { type Region, regionSchema } from "@/lib/schema";
import type { Changes, ImportedPerson } from "./catalogue";
import { EVERY_ACTOR, type Wikidata, awardsQuery, bioQuery, kindsQuery, label, peopleQuery } from "./wikidata";
import { CINEMAS, type CreditFacts, type Row, articleOf, bioFrom, filmFrom, idOf, kindsFrom, numberOf, personFrom, photoFileOf } from "./wikidata-rules";

/**
 * Brings in people by the thousand: whole tables from Wikidata, the catalogue worked out from them, and the checks it must
 * pass. `scripts/ingest.ts` runs these. Nothing here knows the database.
 */

// ---- What to bring in ----

export const WAVES = ["pilot", "1", "2", "3"] as const;
export type Wave = (typeof WAVES)[number];

const idSchema = z.string().regex(/^Q\d{1,12}$/);
/** Lets in anyone with this many films in one of these cinemas, and articles in this many Wikipedias. Without cinemas, any film counts. */
const waySchema = z.strictObject({ films: z.number().int().min(1), cinemas: z.array(regionSchema).optional(), wikipedias: z.number().int().optional() });

/** `data/ingest-rules.json` */
export const rulesSchema = z.strictObject({
  /** How many people from wave 1 the pilot has. */
  pilot: z.number().int().positive(),
  /** Any one of its ways lets someone into a wave. Each wave also has everyone from those before it. */
  waves: z.strictObject({ "1": z.array(waySchema), "2": z.array(waySchema), "3": z.array(waySchema) }),
  /** People who are in the catalogue already, and come in whatever the waves say. */
  always: z.record(idSchema, z.string()),
  /** Facts about well-known actors, which every build must get right. */
  known: z.array(z.strictObject({ id: idSchema, name: z.string(), cinema: regionSchema, born: z.number().int(), film: z.string() })).min(1),
  /** People Wikidata lists as adult-film performers. Nobody else on that list comes in until a person has decided, and those who do bring no films. */
  held: z.record(idSchema, z.enum(["yes", "no"])),
  /** People a person ruled out, though Wikidata lists acting among their jobs. This wins over everything else. */
  leaveOut: z.record(idSchema, z.string()),
});
export type Rules = z.infer<typeof rulesSchema>;

// ---- 1. Download ----

const EVERY_CAST = `{ SELECT DISTINCT ?film WHERE { ?film wdt:P161 ?anyone } }`;

export const TABLES = {
  kinds: kindsQuery,
  types: `SELECT ?film ?type WHERE { ${EVERY_CAST} ?film wdt:P31 ?type }`,
  films: `SELECT ?film (MIN(?titleEn) AS ?title) (MIN(?titleMul) AS ?titleAny) (MIN(?date) AS ?released) (MIN(?start) AS ?began)
    (MIN(?links) AS ?fame) (MIN(?movieId) AS ?tmdbFilm) (MIN(?seriesId) AS ?tmdbTv)
  WHERE {
    ${EVERY_CAST} ?film wikibase:sitelinks ?links . ${label("?film", "title")}
    OPTIONAL { ?film wdt:P577 ?date } OPTIONAL { ?film wdt:P580 ?start }
    OPTIONAL { ?film wdt:P4947 ?movieId } OPTIONAL { ?film wdt:P4983 ?seriesId }
  } GROUP BY ?film`,
  languages: `SELECT DISTINCT ?film ?code WHERE { ${EVERY_CAST} ?film wdt:P364/wdt:P424 ?code }`,
  credits: `SELECT ?film ?person WHERE { ?film wdt:P161 ?person }`,
  // Two rows for a film with both kinds of role. In one group, MIN would find nothing: each row lacks the other's.
  roles: `SELECT ?film ?person ?role ?roleAny WHERE {
    { SELECT ?film ?person (MIN(?roleEn) AS ?role) WHERE {
      ?film p:P161 ?credit . ?credit ps:P161 ?person ; a wikibase:BestRank ; pq:P453/rdfs:label ?roleEn . FILTER(LANG(?roleEn) = "en")
    } GROUP BY ?film ?person } UNION { SELECT ?film ?person (MIN(?roleText) AS ?roleAny) WHERE {
      ?film p:P161 ?credit . ?credit ps:P161 ?person ; a wikibase:BestRank ; pq:P4633 ?roleText .
    } GROUP BY ?film ?person }
  }`,
  people: peopleQuery(EVERY_ACTOR),
  wikipedias: `SELECT ?person (COUNT(?article) AS ?count) WHERE {
    ${EVERY_ACTOR} ?article schema:about ?person ; schema:isPartOf ?site . ?site wikibase:wikiGroup "wikipedia"
  } GROUP BY ?person`,
  bios: bioQuery(EVERY_ACTOR),
  awards: awardsQuery(EVERY_ACTOR),
  adult: `SELECT DISTINCT ?person WHERE { ?person wdt:P106 wd:Q488111 }`,
} satisfies Record<string, string>;
export type TableName = keyof typeof TABLES;
export const TABLE_NAMES = Object.keys(TABLES) as TableName[];

/** The data changes by the minute, so the two counts are rarely quite the same. */
const COMPLETE = 0.995;

/** Writes a file whole or not at all. */
export async function writeWhole(file: string, text: string): Promise<void> {
  await writeFile(`${file}.tmp`, text);
  await rename(`${file}.tmp`, file);
}

/** Saves the tables this folder doesn't have yet, one at a time, because Wikidata limits how much one client may ask. */
export async function downloadTables(folder: string, { loadTable }: Pick<Wikidata, "loadTable">, log: (line: string) => void): Promise<void> {
  await mkdir(folder, { recursive: true });
  for (const name of TABLE_NAMES) {
    const file = path.join(folder, `${name}.tsv`);
    if (existsSync(file)) continue;
    const rows = await loadTable(TABLES[name], async (answer, expected) => {
      let lines = 0;
      let last = 0;
      const count = async function* (chunks: AsyncIterable<Uint8Array>) {
        for await (const chunk of chunks) {
          for (const byte of chunk) if (byte === 10) lines++;
          last = chunk.at(-1) ?? last;
          yield chunk;
        }
      };
      await pipeline(Readable.from(answer as unknown as AsyncIterable<Uint8Array>), count, createWriteStream(`${file}.tmp`));
      // The first line has the names of the columns.
      const got = lines - 1;
      if (last !== 10 || got < expected * COMPLETE) {
        await rm(`${file}.tmp`);
        throw new Error(`The table "${name}" was cut short: ${got} of ${expected} rows`);
      }
      await rename(`${file}.tmp`, file);
      return got;
    });
    log(`${name}: ${rows.toLocaleString("en")} rows`);
  }
}

const KEEP_ANSWERS_FOR = 90 * 24 * 60 * 60 * 1000;
/** Batches between saves, so that stopping loses little. */
const SAVE_EVERY = 25;

/** What Commons or Wikipedia said, by what they were asked. Null when they had nothing we can use. */
export const answersSchema = <T extends z.ZodType>(value: T) => z.record(z.string(), z.object({ at: z.number(), value: value.nullable() }));
export const photoAnswers = answersSchema(photoSchema);
export const summaryAnswers = answersSchema(z.string());
type Answers<T> = Record<string, { at: number; value: T | null }>;

export async function readAnswers<T>(file: string, schema: z.ZodType<Answers<T>>): Promise<Answers<T>> {
  return existsSync(file) ? schema.parse(JSON.parse(await readFile(file, "utf8"))) : {};
}

/** Asks about whatever the file has no recent answer to, and forgets the old ones. */
export async function updateAnswers<T>(
  file: string,
  { schema, wanted, atOnce, ask, now, log, keepFor = () => KEEP_ANSWERS_FOR }: {
    schema: z.ZodType<Answers<T>>;
    wanted: string[];
    atOnce: number;
    ask: (batch: string[]) => Promise<Map<string, T | null>>;
    now: number;
    log: (line: string) => void;
    keepFor?: (key: string) => number;
  },
): Promise<void> {
  const saved = await readAnswers(file, schema);
  const answers = new Map(Object.entries(saved).filter(([key, a]) => now - a.at < keepFor(key)));
  const missing = [...new Set(wanted)].filter((key) => !answers.has(key));
  for (let i = 0; i < missing.length; i += atOnce) {
    const batch = missing.slice(i, i + atOnce);
    const found = await ask(batch);
    for (const key of batch) answers.set(key, { at: now, value: found.get(key) ?? null });
    const done = i + batch.length;
    if ((i / atOnce) % SAVE_EVERY === SAVE_EVERY - 1 || done === missing.length) {
      await writeWhole(file, JSON.stringify(Object.fromEntries(answers)));
      log(`${path.basename(file, ".json")}: ${done.toLocaleString("en")} of ${missing.length.toLocaleString("en")}`);
    }
  }
}

// ---- 2. Build ----

const cell = (text: string): string | undefined =>
  text.startsWith("<") ? text.slice(1, -1) : text.startsWith('"') ? text.slice(1, text.lastIndexOf('"')) : text || undefined;

/** The rows of a table. A line with the wrong number of columns goes to `spoiled`. There are millions, so this avoids making arrays. */
function* rowsOf(table: string, spoiled: (line: string) => void): Generator<Row> {
  const lineEnd = (from: number) => (table.indexOf("\n", from) + 1 || table.length + 1) - 1;
  let end = lineEnd(0);
  const names = table.slice(0, end).split("\t").map((name) => name.replace(/^\?/, "").trimEnd());
  const last = names.pop()!;
  lines: for (let start = end + 1; start < table.length; start = end + 1) {
    end = lineEnd(start);
    const row: Row = {};
    let from = start;
    for (const name of names) {
      const tab = table.indexOf("\t", from);
      if (tab === -1 || tab > end) {
        spoiled(table.slice(start, end));
        continue lines;
      }
      row[name] = cell(table.slice(from, tab));
      from = tab + 1;
    }
    const rest = table.slice(from, end);
    if (rest.includes("\t")) spoiled(table.slice(start, end));
    else {
      row[last] = cell(rest);
      yield row;
    }
  }
}

export type SetAside = { reason: string; id: string | null; name: string | null };
/** Someone who comes in, with all that Wikidata says about them. */
type Chosen = { id: string; row: Row; credits: CreditFacts[]; awards: Row[]; facts: Row[] };
export type Choice = { people: Chosen[]; setAside: SetAside[]; /** Everyone considered whom Wikidata lists as an adult-film performer. */ adult: string[]; /** Who would be in wave 1 too. Only their films are looked up on TMDB. */ first: string[] };

const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};
const cinemasOf = (credit: CreditFacts): Region[] => credit.languages.flatMap((code) => CINEMAS[code] ?? []);

/** Who comes in. The same tables and rules always choose the same people. `day` is the day of the tables, like "2026-12-24". */
export function choose(read: (table: TableName) => string, { wave, rules, day }: { wave: Wave; rules: Rules; day: string }): Choice {
  const setAside: SetAside[] = [];
  const rows = (name: TableName) => rowsOf(read(name), (line) => setAside.push({ reason: `a spoiled row in the table "${name}"`, id: null, name: line.slice(0, 200) }));

  const kindOf = kindsFrom(rows("kinds"));
  const types = new Map<string, string[]>();
  for (const { film, type } of rows("types")) push(types, idOf(film)!, idOf(type) ?? "");
  const films = new Map<string, Omit<CreditFacts, "role">>();
  const untitled = new Set<string>();
  for (const row of rows("films")) {
    const id = idOf(row.film)!;
    const film = filmFrom(row, types.get(id) ?? [], kindOf);
    if (film === "no title") untitled.add(id);
    else if (film !== "not a film") films.set(id, { film, languages: [] });
  }
  for (const { film, code } of rows("languages")) if (code) films.get(idOf(film)!)?.languages.push(code);

  // Only actors with an article are looked at, and whoever is in the catalogue already.
  const wikipedias = new Map<string, number>();
  for (const { person, count } of rows("wikipedias")) wikipedias.set(idOf(person)!, numberOf(count) ?? 0);
  const actors = new Map<string, { row: Row; credits: Map<string, CreditFacts>; untitled: Set<string> }>();
  for (const row of rows("people")) {
    const id = idOf(row.person)!;
    if (wikipedias.has(id) || rules.always[id]) actors.set(id, { row, credits: new Map(), untitled: new Set() });
  }
  for (const { film, person } of rows("credits")) {
    const actor = actors.get(idOf(person) ?? "");
    const filmId = idOf(film)!;
    if (!actor) continue;
    const found = films.get(filmId);
    if (found) actor.credits.set(filmId, { ...found, role: null });
    else if (untitled.has(filmId)) actor.untitled.add(filmId);
  }

  const comesIn = (id: string, among: Exclude<Wave, "pilot">) => {
    const credits = [...actors.get(id)!.credits.values()];
    return WAVES.slice(1, WAVES.indexOf(among) + 1).some((w) =>
      rules.waves[w as Exclude<Wave, "pilot">].some(({ films: least, cinemas, wikipedias: articles = 0 }) => {
        const enough = cinemas ? cinemas.some((region) => credits.filter((c) => cinemasOf(c).includes(region)).length >= least) : credits.length >= least;
        return enough && (wikipedias.get(id) ?? 0) >= articles;
      }),
    );
  };
  const wanted = new Set([...actors.keys()].filter((id) => rules.always[id] || comesIn(id, wave === "pilot" ? "1" : wave)));

  const facts = new Map<string, Row[]>();
  for (const row of rows("bios")) {
    const id = idOf(row.person)!;
    if (wanted.has(id)) push(facts, id, row);
  }
  const adult: string[] = [];
  for (const { person } of rows("adult")) {
    const id = idOf(person)!;
    if (wanted.has(id)) adult.push(id);
  }
  const isAdult = new Set(adult);

  for (const [id, name] of Object.entries(rules.always)) if (!actors.has(id)) setAside.push({ reason: "in the catalogue already, but not an actor on Wikidata", id, name });
  let chosen = [...wanted].flatMap((id): Chosen[] => {
    const { row, credits } = actors.get(id)!;
    const name = row.name ?? row.nameAny ?? null;
    const own = facts.get(id) ?? [];
    const born = bioFrom(id, own, null).born?.value;
    const reason = !name
      ? "no name we can show"
      : !credits.size
        ? "in the catalogue already, but has no film we can show"
        : born && mayBeUnder18(born, day)
          ? "may be under 18"
          : isAdult.has(id) && rules.held[id] !== "yes"
            ? rules.held[id] === "no"
              ? "listed as an adult-film performer, and a person said no"
              : "listed as an adult-film performer, and waiting for a person to decide"
            : null;
    if (reason) {
      setAside.push({ reason, id, name });
      return [];
    }
    const byId = [...credits.values()].sort((a, b) => (a.film.id < b.film.id ? -1 : 1));
    return [{ id, row, credits: byId, awards: [], facts: own }];
  });
  // The best known first.
  chosen.sort((a, b) => Number(b.row.fame) - Number(a.row.fame) || (a.id < b.id ? -1 : 1));
  if (wave === "pilot") {
    const pilot = pickPilot(chosen.filter((p) => !rules.always[p.id]), rules.pilot);
    chosen = chosen.filter((p) => rules.always[p.id] || pilot.has(p.id));
  }
  // After the pilot is picked, so that ruling one person out doesn't swap the others.
  for (const { id, row } of chosen) if (rules.leaveOut[id]) setAside.push({ reason: "left out by a person", id, name: row.name ?? row.nameAny ?? null });
  chosen = chosen.filter((p) => !rules.leaveOut[p.id]);
  // Wikidata seldom marks an adult film as one, so someone on its list of adult-film performers never brings a film in.
  const brought = new Set(chosen.filter((p) => !isAdult.has(p.id)).flatMap((p) => p.credits.map((c) => c.film.id)));
  chosen = chosen.flatMap((p): Chosen[] => {
    if (!isAdult.has(p.id)) return [p];
    const credits = p.credits.filter((c) => brought.has(c.film.id));
    if (credits.length) return [{ ...p, credits }];
    setAside.push({ reason: "listed as an adult-film performer, and only in films that nobody else brings", id: p.id, name: p.row.name ?? p.row.nameAny ?? null });
    return [];
  });

  const byPerson = new Map(chosen.map((p) => [p.id, p]));
  for (const { film, person, role, roleAny } of rows("roles")) {
    const credit = byPerson.has(idOf(person) ?? "") && actors.get(idOf(person)!)?.credits.get(idOf(film)!);
    if (credit) credit.role = role ?? credit.role ?? roleAny ?? null;
  }
  for (const row of rows("awards")) {
    const id = idOf(row.person)!;
    if (byPerson.has(id) && !row.award && !row.awardAny) setAside.push({ reason: "an award with no name in English", id, name: byPerson.get(id)!.row.name ?? null });
    else byPerson.get(id)?.awards.push(row);
  }
  for (const id of new Set(chosen.flatMap((p) => [...actors.get(p.id)!.untitled]))) setAside.push({ reason: "a film with no title in English", id, name: null });
  const first = chosen.filter(({ id }) => rules.always[id] || comesIn(id, "1")).map((p) => p.id);
  return { people: chosen, setAside, adult, first };
}

/** Well known, middling and little known people from every cinema. `people` come best known first. */
function pickPilot(people: Chosen[], size: number): Set<string> {
  const cinemas = new Map<Region, string[]>(Object.values(CINEMAS).map((region) => [region, []]));
  for (const { id, row, credits, facts } of people) {
    const [main] = personFrom({ row, credits, awards: [], facts, photo: null, summary: null })?.regions ?? [];
    if (main) cinemas.get(main)?.push(id);
  }
  const picked = new Set<string>();
  // The smallest first, so that the others make up for one with too few.
  const groups = [...cinemas.values()].sort((a, b) => a.length - b.length);
  for (const [i, ids] of groups.entries()) {
    const share = Math.min(ids.length, Math.round((size - picked.size) / (groups.length - i)));
    for (let n = 0; n < share; n++) picked.add(ids[Math.round((n * (ids.length - 1)) / Math.max(share - 1, 1))]!);
  }
  return picked;
}

/** The photos and articles to ask Commons and Wikipedia about. */
export const extrasFor = ({ people }: Choice) => ({
  photos: people.flatMap((p) => photoFileOf(p.row) ?? []),
  articles: people.flatMap((p) => articleOf(p.facts) ?? []),
});

const count = z.number().int().min(0);
const year = z.number().int().min(1).max(9999).nullable();
const tmdbId = z.number().int().positive().nullable();
const filmSchema = z.strictObject({ id: idSchema, title: z.string().trim().min(1), year, fame: count, kind: z.enum(["film", "tv"]), tmdbId });
const personSchema = z.strictObject({
  id: idSchema,
  name: z.string().trim().min(1),
  regions: z.array(regionSchema).min(1),
  tmdbId,
  imdbId: z.string().min(1).nullable(),
  fame: count,
  photo: photoSchema.nullable(),
  bio: bioSchema,
  credits: z.array(z.strictObject({ filmId: idSchema, role: z.string().min(1).nullable() })).min(1),
  awards: z.array(z.strictObject({ id: z.string().min(1), name: z.string().min(1), year, filmId: idSchema.nullable() })),
});
export type BuiltFilm = z.infer<typeof filmSchema>;
export type BuiltPerson = z.infer<typeof personSchema>;
export type Built = { people: BuiltPerson[]; films: BuiltFilm[] };

/** The catalogue for the people chosen, best known first. */
export function build({ people }: Choice, answers: { photos: Answers<Photo>; summaries: Answers<string> }): Built {
  const answerTo = <T>(from: Answers<T>, key: string | undefined): T | null => {
    if (!key) return null;
    const answer = from[key];
    if (!answer) throw new Error(`Commons or Wikipedia hasn't been asked about "${key}". Run the download again for this wave.`);
    return answer.value;
  };
  const films = new Map<string, BuiltFilm>();
  const built = people.map((chosen): BuiltPerson => {
    const { credits, awards, facts, row } = chosen;
    const person: ImportedPerson | null = personFrom({
      row,
      credits,
      awards,
      facts,
      photo: answerTo(answers.photos, photoFileOf(row)),
      summary: answerTo(answers.summaries, articleOf(facts)),
    });
    if (!person) throw new Error(`${chosen.id} has no name`);
    for (const { film } of credits) films.set(film.id, film);
    const { films: own, ...rest } = person;
    return { ...rest, awards: rest.awards.toSorted((a, b) => (a.id < b.id ? -1 : 1)), credits: own.map((f) => ({ filmId: f.id, role: f.role })) };
  });
  return { people: built, films: [...films.values()].sort((a, b) => b.fame - a.fame || (a.id < b.id ? -1 : 1)) };
}

// ---- 3. Check ----

export type Problem = { check: "Shape" | "Links" | "Duplicates" | "Known answers" | "Shrinkage" | "People"; detail: string };
export type Counts = { people: number; films: number; credits: number };

export const countsOf = ({ people, films }: Built): Counts => ({ people: people.length, films: films.length, credits: people.reduce((n, p) => n + p.credits.length, 0) });
/** How much of the last run may be missing. */
const MOST_LOST = 0.05;

/** Everything wrong with a build. It must be empty before anything is loaded. */
export function check(
  built: { people: unknown[]; films: unknown[] },
  { rules, day, adult, last }: { rules: Rules; day: string; adult: string[]; /** The last run of the same wave, if there was one. */ last: Counts | null },
): Problem[] {
  const problems: Problem[] = [];
  const shaped = <T>(schema: z.ZodType<T>, rows: unknown[], what: string) =>
    rows.flatMap((row, i): T[] => {
      const parsed = schema.safeParse(row);
      if (parsed.success) return [parsed.data];
      const [issue] = parsed.error.issues;
      problems.push({ check: "Shape", detail: `${what} ${i + 1}: ${issue?.path.join(".")} ${issue?.message}` });
      return [];
    });
  const films = shaped(filmSchema, built.films, "film");
  const people = shaped(personSchema, built.people, "person");

  const repeated = (keys: string[], what: string) => {
    const seen = new Set<string>();
    for (const key of keys) {
      if (seen.has(key)) problems.push({ check: "Duplicates", detail: `${what} ${key} appears twice` });
      seen.add(key);
    }
    return seen;
  };
  const filmIds = repeated(films.map((f) => f.id), "film");
  repeated(people.map((p) => p.id), "person");
  const listed = new Set(adult);
  const brought = new Set(people.filter((p) => !listed.has(p.id)).flatMap((p) => p.credits.map((c) => c.filmId)));
  for (const person of people) {
    const who = `${person.name} (${person.id})`;
    const own = repeated(person.credits.map((c) => c.filmId), `${who}: credit`);
    repeated(person.awards.map((a) => a.id), `${who}: award`);
    for (const id of own) if (!filmIds.has(id)) problems.push({ check: "Links", detail: `${who} is in the film ${id}, which isn't there` });
    for (const { filmId } of person.awards) if (filmId && !filmIds.has(filmId)) problems.push({ check: "Links", detail: `${who} has an award for the film ${filmId}, which isn't there` });
    const born = person.bio.born?.value;
    if (born && mayBeUnder18(born, day)) problems.push({ check: "People", detail: `${who} may be under 18` });
    if (listed.has(person.id) && rules.held[person.id] !== "yes") problems.push({ check: "People", detail: `${who} is held, and nobody has said yes` });
    if (listed.has(person.id) && !person.credits.every((c) => brought.has(c.filmId))) problems.push({ check: "People", detail: `${who} brings in a film that nobody else is in` });
    if (rules.leaveOut[person.id]) problems.push({ check: "People", detail: `${who} was left out by a person` });
  }

  const titles = new Map(films.map((f) => [f.id, plain(f.title)]));
  const byId = new Map(people.map((p) => [p.id, p]));
  for (const { id, name, cinema, born, film } of rules.known) {
    const wrong = (what: string) => problems.push({ check: "Known answers", detail: `${name} (${id}) ${what}` });
    const person = byId.get(id);
    if (!person) {
      wrong("is missing");
      continue;
    }
    if (plain(person.name) !== plain(name)) wrong(`is called ${person.name}`);
    if (!person.regions.includes(cinema)) wrong(`is under ${person.regions.join(", ")}, not ${cinema}`);
    if (!person.bio.born?.value.startsWith(String(born))) wrong(`was born in ${person.bio.born?.value ?? "an unknown year"}, not ${born}`);
    if (!person.credits.some((c) => titles.get(c.filmId) === plain(film))) wrong(`isn't in ${film}`);
  }

  const now = countsOf({ people, films });
  for (const what of ["people", "films", "credits"] as const) {
    if (last && now[what] < last[what] * (1 - MOST_LOST)) problems.push({ check: "Shrinkage", detail: `${now[what]} ${what}, and there were ${last[what]}` });
  }
  return problems;
}

/** Tells one build from another, so that nothing is loaded on the strength of a check of other files. */
export const hashOf = (...files: string[]) => files.reduce((hash, text) => hash.update(text).update("\0"), createHash("sha256")).digest("hex");

/** What `check` decided, and about which files. */
export const checkedSchema = z.object({ passed: z.boolean(), hash: z.string() });
export type Checked = z.infer<typeof checkedSchema>;

// ---- 4. Load ----

/** Why files can't be loaded, or null when they can. */
export function whyNotLoad(checked: Checked | null, hash: string): string | null {
  if (!checked) return "These files haven't been checked yet. Run the check first.";
  if (checked.hash !== hash) return "These files have changed since they were checked. Run the check again.";
  return checked.passed ? null : "These files failed their check, so they can't be loaded. Its report says why.";
}

/** The room a row takes with its indexes, measured with wave 1. A changed row needs as much as a new one until Postgres clears the old one away. */
const BYTES = { people: 1600, films: 400, credits: 140, awards: 260 };
export const roomNeeded = (changes: Changes) =>
  (Object.keys(BYTES) as (keyof typeof BYTES)[]).reduce((sum, table) => sum + BYTES[table] * (changes[table].added + changes[table].changed), 0);
/** Neon's free database holds 1 GB, and may also count recent changes. */
export const MOST_ROOM = 800_000_000;

const RUNS_KEPT = 3;
/** The days whose files can go. The last three that passed a check are kept, to go back to, and everything since. */
export function outdated(days: { day: string; passed: boolean }[]): string[] {
  const oldest = days.filter((d) => d.passed).map((d) => d.day).sort().at(-RUNS_KEPT);
  return oldest ? days.map((d) => d.day).filter((day) => day < oldest).sort() : [];
}

// ---- The report ----

const MOST_LISTED = 100;

/** The report a person reads before loading, in Markdown. */
export function report(
  { built, last, setAside, problems, hash, title }: { built: Built; last: Built | null; setAside: SetAside[]; problems: Problem[]; hash: string; title: string },
): string {
  const counts = countsOf(built);
  const titles = new Map(built.films.map((f) => [f.id, f.title]));
  const line = (p: BuiltPerson) => {
    const known = p.credits.slice(0, 3).map((c) => titles.get(c.filmId)).join("; ");
    return `- [${p.name}](https://www.wikidata.org/wiki/${p.id}), ${p.regions.join("/")}, born ${p.bio.born?.value ?? "?"}, ${p.credits.length} films, such as ${known}`;
  };
  const list = (lines: string[]) => [...lines.slice(0, MOST_LISTED), ...(lines.length > MOST_LISTED ? [`- and ${lines.length - MOST_LISTED} more`] : [])];
  const before = new Map(last?.people.map((p) => [p.id, JSON.stringify(p)]));
  const fresh = built.people.filter((p) => !before.has(p.id));
  const changed = built.people.filter((p) => before.has(p.id) && before.get(p.id) !== JSON.stringify(p));
  const reasons = Map.groupBy(setAside, (s) => s.reason);
  // Different people in every build, but the same ones when the report is made again.
  const toRead = built.people.map((p) => ({ p, order: hashOf(hash, p.id) })).sort((a, b) => (a.order < b.order ? -1 : 1)).slice(0, 20);
  return [
    `# ${title}`,
    "",
    `**${problems.length ? `Failed: ${problems.length} problems. This can't be loaded.` : "Passed."}** ${counts.people} people, ${counts.films} films, ${counts.credits} credits.`,
    "",
    ...(problems.length ? ["## Problems", "", ...list(problems.map((p) => `- ${p.check}: ${p.detail}`)), ""] : []),
    "## 20 people to read",
    "",
    ...toRead.map(({ p }) => line(p)),
    "",
    ...(last ? [`## New: ${fresh.length}`, "", ...list(fresh.map(line)), "", `## Changed: ${changed.length}`, "", ...list(changed.map(line)), ""] : ["There is no earlier run of this wave, so everyone is new.", ""]),
    `## Set aside: ${setAside.length}`,
    "",
    ...[...reasons].flatMap(([reason, all]) => [
      `### ${reason}: ${all.length}`,
      "",
      ...list(all.map((s) => (s.id ? `- [${s.name ?? s.id}](https://www.wikidata.org/wiki/${s.id})${s.name ? ` ${s.id}` : ""}` : `- ${s.name}`))),
      "",
    ]),
  ].join("\n");
}
