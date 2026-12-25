import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import rulesJson from "../../data/ingest-rules.json";
import leftOutFilms from "../../data/left-out-films.json";
import fixture from "./bulk.fixture.json";
import {
  type Built,
  type Rules,
  TABLE_NAMES,
  type TableName,
  type Wave,
  build,
  check,
  choose,
  countsOf,
  hashOf,
  downloadTables,
  outdated,
  photoAnswers,
  readAnswers,
  report,
  rulesSchema,
  summaryAnswers,
  updateAnswers,
  whyNotLoad,
} from "./bulk";
import { createWikidata } from "./wikidata";

/** Rows Wikidata sent for five real people on 25 December 2026, and what the app's own import made of the same people. */
const { expected, outsider } = fixture;
const answers = { photos: photoAnswers.parse(fixture.photos), summaries: summaryAnswers.parse(fixture.summaries) };
const DAY = "2026-12-25";
const [JISHNU, RAINA, ILEANA, AMANDA, SONG] = ["Q6203171", "Q15215273", "Q3629983", "Q212002", "Q484400"] as const;

const rules = (over: Partial<Rules> = {}): Rules => ({
  pilot: 200,
  waves: { "1": [{ films: 5, cinemas: ["Korean"] }], "2": [{ films: 3, cinemas: ["Korean", "Hindi"] }], "3": [{ films: 1 }] },
  always: {},
  known: [{ id: SONG, name: "Song Kang-ho", cinema: "Korean", born: 1967, film: "Parasite" }],
  held: {},
  leaveOut: {},
  ...over,
});
type Lines = Record<TableName, string[]>;
const entity = (id: string) => `<http://www.wikidata.org/entity/${id}>`;
const choice = ({ wave = "3", over, change }: { wave?: Wave; over?: Partial<Rules>; change?: (tables: Lines) => void } = {}) => {
  const tables: Lines = structuredClone(fixture.tables);
  change?.(tables);
  return choose((name) => `${tables[name].join("\n")}\n`, { wave, rules: rules(over), day: DAY });
};
const idsOf = (chosen: { people: { id: string }[] }) => chosen.people.map((p) => p.id).sort();
const everyone = [JISHNU, RAINA, ILEANA, AMANDA, SONG].sort();
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);

describe("building the catalogue from tables", () => {
  it("makes the same people as the app's own import", () => {
    const { people, films } = build(choice(), answers);
    const titles = new Map(films.map((f) => [f.id, f]));
    const joined = people.map(({ credits, ...p }) => ({ ...p, films: credits.map((c) => ({ ...titles.get(c.filmId), role: c.role })) }));
    expect(joined.sort(byId)).toEqual(expected.map((p) => ({ ...p, films: p.films.toSorted(byId), awards: p.awards.toSorted(byId) })).sort(byId));
  });

  it("makes the same files whatever order the rows come in", () => {
    const reversed = choice({ change: (tables) => TABLE_NAMES.forEach((name) => tables[name].splice(1, Infinity, ...tables[name].slice(1).reverse())) });
    expect(build(reversed, answers)).toEqual(build(choice(), answers));
  });

  it("keeps an award that is listed twice once", () => {
    const awardsOf = (change?: (tables: Lines) => void) => build(choice({ change }), answers).people.find((p) => p.id === ILEANA)!.awards;
    const twice = awardsOf((tables) => tables.awards.push(...tables.awards.filter((line) => line.startsWith(entity(ILEANA)))));
    expect(twice.length).toBeGreaterThan(0);
    expect(twice).toEqual(awardsOf());
  });

  it("leaves out a cast member who isn't an actor", () => {
    expect(fixture.tables.credits.some((line) => line.endsWith(entity(outsider)))).toBe(true);
    expect(idsOf(choice())).toEqual(everyone);
  });

  it("keeps a role that is given in two ways", () => {
    const [film] = fixture.tables.credits.find((line) => line.endsWith(entity(SONG)))!.split("\t");
    const roleOf = (rows: string[]) => {
      const chosen = choice({ change: (tables) => (tables.roles = [tables.roles[0]!, ...rows]) });
      return chosen.people.find((p) => p.id === SONG)!.credits.find((c) => film === entity(c.film.id))!.role;
    };
    const named = `${film}\t${entity(SONG)}\t"The Driver"@en\t`;
    const written = `${film}\t${entity(SONG)}\t\t"driver"`;
    expect(roleOf([named, written])).toBe("The Driver");
    expect(roleOf([written, named])).toBe("The Driver");
    expect(roleOf([written])).toBe("driver");
  });

  it("sets a spoiled row aside and carries on", () => {
    const { people, setAside } = choice({ change: (tables) => tables.languages.push("half a row") });
    expect(people).toHaveLength(5);
    expect(setAside).toContainEqual({ reason: 'a spoiled row in the table "languages"', id: null, name: "half a row" });
  });

  it("stops when nobody has asked about someone's photo", () => {
    expect(() => build(choice(), { ...answers, photos: {} })).toThrow("Run the download again");
  });
});

describe("choosing who comes in", () => {
  it("lets each wave in by its own rules, with everyone from the waves before", () => {
    expect(idsOf(choice({ wave: "1" }))).toEqual([SONG]);
    expect(idsOf(choice({ wave: "2" }))).toEqual([SONG, RAINA, ILEANA].sort());
    expect(idsOf(choice({ wave: "3" }))).toEqual(everyone);
  });

  it("counts each cinema on its own", () => {
    // Ileana D'Cruz has 15 films in Telugu and 9 in Hindi.
    const films = (least: number) => ({ waves: { "1": [{ films: least, cinemas: ["Hindi" as const, "Telugu" as const] }], "2": [], "3": [] } });
    expect(idsOf(choice({ wave: "1", over: films(15) }))).toEqual([ILEANA]);
    expect(idsOf(choice({ wave: "1", over: films(16) }))).toEqual([]);
  });

  it("asks for enough Wikipedias where a rule does", () => {
    const wikipedias = (least: number) => ({ waves: { "1": [{ films: 1, wikipedias: least }], "2": [], "3": [] } });
    const known = Number(fixture.tables.wikipedias.find((line) => line.startsWith(entity(AMANDA)))!.split("\t")[1]);
    expect(idsOf(choice({ wave: "1", over: wikipedias(known) }))).toContain(AMANDA);
    expect(idsOf(choice({ wave: "1", over: wikipedias(known + 1) }))).not.toContain(AMANDA);
  });

  it("always brings in people who are in the catalogue already", () => {
    expect(idsOf(choice({ wave: "1", over: { always: { [AMANDA]: "Amanda Bynes" } } }))).toEqual([SONG, AMANDA].sort());
  });

  it("leaves out anyone who may be under 18, even if they are in the catalogue already", () => {
    const born = (date: string, precision: number) => (tables: Lines) => {
      tables.bios = tables.bios.filter((line) => !(line.startsWith(entity(SONG)) && line.includes('"born"')));
      tables.bios.push(`${entity(SONG)}\t"born"\t${date}T00:00:00Z\t""\t${precision}\t\t`);
    };
    const over = { always: { [SONG]: "Song Kang-ho" } };
    const { people, setAside } = choice({ over, change: born("2008-12-26", 11) });
    expect(idsOf({ people })).not.toContain(SONG);
    expect(setAside).toContainEqual({ reason: "may be under 18", id: SONG, name: "Song Kang-ho" });
    expect(idsOf(choice({ over, change: born("2008-12-25", 11) }))).toContain(SONG);
    // Only the year is known, so their birthday may still be to come.
    expect(idsOf(choice({ over, change: born("2008-01-01", 9) }))).not.toContain(SONG);
  });

  it("holds a listed person until someone says yes", () => {
    const change = (tables: Lines) => tables.adult.push(entity(AMANDA));
    const waiting = choice({ change });
    expect(idsOf(waiting)).not.toContain(AMANDA);
    expect(waiting.setAside).toContainEqual(expect.objectContaining({ id: AMANDA, reason: expect.stringContaining("waiting for a person to decide") }));
    expect(idsOf(choice({ change, over: { held: { [AMANDA]: "no" } } }))).not.toContain(AMANDA);
  });

  it("gives a listed person only the films that somebody else brings", () => {
    const yes = { held: { [AMANDA]: "yes" as const } };
    const own = choice().people.find((p) => p.id === AMANDA)!.credits.map((c) => c.film.id);
    const [shared] = own;
    // Alone in all of their films, there is nothing to show.
    const alone = choice({ change: (tables) => tables.adult.push(entity(AMANDA)), over: yes });
    expect(idsOf(alone)).not.toContain(AMANDA);
    expect(alone.setAside).toContainEqual(expect.objectContaining({ id: AMANDA, reason: expect.stringContaining("only in films that nobody else brings") }));
    const change = (tables: Lines) => {
      tables.adult.push(entity(AMANDA));
      tables.credits.push(`${entity(shared!)}\t${entity(SONG)}`);
    };
    const made = build(choice({ change, over: yes }), answers);
    expect(made.people.find((p) => p.id === AMANDA)!.credits.map((c) => c.filmId)).toEqual([shared]);
    for (const id of own.slice(1)) expect(made.films.map((f) => f.id)).not.toContain(id);
    expect(check(made, { rules: rules(yes), day: DAY, adult: [AMANDA], last: null })).toEqual([]);
  });

  it("never brings in a film that was ruled out, whoever is in it", () => {
    const [ruledOut] = Object.keys(leftOutFilms);
    const film = choice().people.find((p) => p.id === SONG)!.credits[0]!.film.id;
    const change = (tables: Lines) => TABLE_NAMES.forEach((name) => (tables[name] = tables[name].map((line) => line.replaceAll(`${film}>`, `${ruledOut}>`))));
    const made = build(choice({ change }), answers);
    expect(made.people.map((p) => p.id)).toContain(SONG);
    expect(made.films.map((f) => f.id)).not.toContain(ruledOut);
  });

  it("leaves out whoever a person ruled out, even if they are in the catalogue already", () => {
    const { people, setAside } = choice({ over: { always: { [SONG]: "Song Kang-ho" }, leaveOut: { [SONG]: "Song Kang-ho" } } });
    expect(idsOf({ people })).not.toContain(SONG);
    expect(setAside).toContainEqual({ reason: "left out by a person", id: SONG, name: "Song Kang-ho" });
    // Everyone else in the pilot stays the same.
    const pilot = (leaveOut: Record<string, string>) => idsOf(choice({ wave: "pilot", over: { pilot: 2, waves: { "1": [{ films: 1 }], "2": [], "3": [] }, leaveOut } }));
    const [first, ...others] = pilot({});
    expect(pilot({ [first!]: "Someone" })).toEqual(others);
  });

  it("picks the pilot from every cinema, however many one of them has", () => {
    const copies = Array.from({ length: 20 }, (_, i) => `Q9000000${i + 10}`);
    const change = (tables: Lines) => {
      for (const name of ["people", "wikipedias", "credits"] as const) {
        const own = tables[name].filter((line) => line.includes(entity(AMANDA)));
        for (const id of copies) tables[name].push(...own.map((line) => line.replace(entity(AMANDA), entity(id))));
      }
    };
    const pilot = choice({ wave: "pilot", change, over: { pilot: 6, waves: { "1": [{ films: 1 }], "2": [], "3": [] } } });
    expect(idsOf(pilot)).toEqual(expect.arrayContaining([JISHNU, RAINA, ILEANA, SONG]));
    expect(pilot.people).toHaveLength(6);
  });
});

describe("checking a build", () => {
  const good = (): Built => build(choice(), answers);
  const checksThatFail = (change: (built: Built) => void, over: Partial<Parameters<typeof check>[1]> = {}) => {
    const built = good();
    change(built);
    return [...new Set(check(built, { rules: rules(), day: DAY, adult: [], last: null, ...over }).map((p) => p.check))];
  };
  const song = (built: Built) => built.people.find((p) => p.id === SONG)!;

  it("passes a good one", () => {
    expect(checksThatFail(() => {}, { last: countsOf(good()) })).toEqual([]);
  });
  it("fails a row of the wrong shape", () => {
    expect(checksThatFail((b) => (b.films.at(-1)!.title = " "))).toContain("Shape");
    expect(checksThatFail((b) => (b.people.find((p) => p.id === RAINA)!.regions = []))).toEqual(["Shape"]);
  });
  it("fails a film that isn't there", () => {
    expect(checksThatFail((b) => song(b).credits.push({ filmId: "Q1", role: null }))).toEqual(["Links"]);
    expect(checksThatFail((b) => song(b).awards.push({ id: "new", name: "Best Actor", year: 2020, filmId: "Q1" }))).toEqual(["Links"]);
  });
  it("fails anything that is there twice", () => {
    expect(checksThatFail((b) => b.people.push(b.people[0]!))).toEqual(["Duplicates"]);
    expect(checksThatFail((b) => b.films.push(b.films[0]!))).toEqual(["Duplicates"]);
    expect(checksThatFail((b) => song(b).credits.push(song(b).credits[0]!))).toEqual(["Duplicates"]);
  });
  it("fails a wrong fact about a well-known actor", () => {
    const wrong: ((built: Built) => void)[] = [
      (b) => (song(b).name = "Someone Else"),
      (b) => (song(b).regions = ["Hindi"]),
      (b) => (song(b).bio.born!.value = "1997-01-17"),
      (b) => (b.films.find((f) => f.title === "Parasite")!.title = "Another Film"),
      (b) => (b.people = b.people.filter((p) => p.id !== SONG)),
    ];
    for (const change of wrong) expect(checksThatFail(change)).toEqual(["Known answers"]);
  });
  it("fails when more than a twentieth has gone since the last run", () => {
    const { people, films, credits } = countsOf(good());
    expect(checksThatFail(() => {}, { last: { people, films, credits: Math.floor(credits / 0.95) } })).toEqual([]);
    expect(checksThatFail(() => {}, { last: { people, films, credits: Math.ceil(credits / 0.95) + 1 } })).toEqual(["Shrinkage"]);
  });
  it("fails someone who may be under 18, or is held", () => {
    expect(checksThatFail((b) => (b.people.find((p) => p.id === AMANDA)!.bio.born!.value = "2010"))).toEqual(["People"]);
    expect(checksThatFail(() => {}, { adult: [AMANDA] })).toEqual(["People"]);
    // A film that only a listed person is in may be one nobody should find here.
    expect(checksThatFail(() => {}, { adult: [AMANDA], rules: rules({ held: { [AMANDA]: "yes" } }) })).toEqual(["People"]);
  });

  it("fails someone a person left out", () => {
    expect(checksThatFail(() => {}, { rules: rules({ leaveOut: { [AMANDA]: "Amanda" } }) })).toEqual(["People"]);
  });

  it("reports who is new, who changed and who was set aside", () => {
    const last = good();
    last.people = last.people.filter((p) => p.id !== RAINA);
    song(last).name = "Song Kangho";
    const text = report({ built: good(), last, setAside: [{ reason: "may be under 18", id: "Q5", name: "A Child" }], problems: [], hash: "abc", title: "Wave 3" });
    expect(text).toContain("Passed.");
    expect(text).toMatch(/## New: 1\n\n- \[M\. K\. Raina\]/);
    expect(text).toMatch(/## Changed: 1\n\n- \[Song Kang-ho\]/);
    expect(text).toMatch(/### may be under 18: 1\n\n- \[A Child\]/);
  });
});

describe("deciding what may be loaded", () => {
  it("refuses files that failed, weren't checked, or aren't the ones that were", () => {
    const hash = hashOf("films", "people");
    expect(whyNotLoad({ passed: true, hash }, hash)).toBeNull();
    expect(whyNotLoad({ passed: false, hash }, hash)).toContain("failed");
    expect(whyNotLoad({ passed: true, hash }, hashOf("films", "people, edited"))).toContain("changed");
    expect(whyNotLoad(null, hash)).toContain("haven't been checked");
  });

  it("keeps the last three days that passed, and everything since", () => {
    const day = (n: number, passed = true) => ({ day: `2027-0${n}-01`, passed });
    expect(outdated([day(5), day(4), day(1), day(2)])).toEqual(["2027-01-01"]);
    expect(outdated([day(1), day(2, false), day(3), day(4), day(5, false), day(6)])).toEqual(["2027-01-01", "2027-02-01"]);
    expect(outdated([day(1), day(2), day(3, false), day(4, false)])).toEqual([]);
  });
});

describe("downloading", () => {
  let folder: string;
  beforeEach(async () => {
    folder = await mkdtemp(path.join(tmpdir(), "ingest-"));
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await rm(folder, { recursive: true, force: true });
  });
  const quiet = () => {};
  /** Wikidata, with 1,000 rows in every table. `rows` is how many it sends of the nth table asked for, from 1. */
  const wikidata = (rows: (table: number) => number) => {
    let tables = 0;
    const answer = vi.fn(async (_url: string, { body }: { body: URLSearchParams }) => {
      if (body.get("query")!.startsWith("SELECT (COUNT(*)")) return Response.json({ results: { bindings: [{ rows: { value: "1000" } }] } });
      return new Response(`?film\n${"<x>\n".repeat(rows(++tables))}`);
    });
    vi.stubGlobal("fetch", answer);
    return answer;
  };
  const client = () => createWikidata({ contact: "https://example.com", retryDelay: 0, attempts: 5 });

  it("saves every table, and asks for none of them twice in a day", async () => {
    const answer = wikidata(() => 1000);
    await downloadTables(folder, client(), quiet);
    expect((await readdir(folder)).sort()).toEqual(TABLE_NAMES.map((name) => `${name}.tsv`).sort());
    const asked = answer.mock.calls.length;
    await downloadTables(folder, client(), quiet);
    expect(answer.mock.calls.length).toBe(asked);
  });

  it("throws away a table that was cut short, and stops after five tries", async () => {
    wikidata((table) => (table === 1 ? 996 : 994));
    await expect(downloadTables(folder, client(), quiet)).rejects.toThrow(`"${TABLE_NAMES[1]}" was cut short: 994 of 1000 rows`);
    // What was complete is kept, so the next run carries on from there.
    expect(await readdir(folder)).toEqual([`${TABLE_NAMES[0]}.tsv`]);
  });

  it("throws away a table whose last line is unfinished", async () => {
    vi.stubGlobal("fetch", async (_url: string, { body }: { body: URLSearchParams }) =>
      body.get("query")!.startsWith("SELECT (COUNT(*)") ? Response.json({ results: { bindings: [{ rows: { value: "2" } }] } }) : new Response("?film\n<x>\n<y>\n<z"),
    );
    await expect(downloadTables(folder, client(), quiet)).rejects.toThrow("cut short");
    expect(await readdir(folder)).toEqual([]);
  });

  it("asks about a photo or article again only after 90 days", async () => {
    const file = path.join(folder, "summaries.json");
    const day = 24 * 60 * 60 * 1000;
    const ask = vi.fn(async (batch: string[]) => new Map(batch.filter((key) => key !== "none").map((key) => [key, `About ${key}`])));
    const update = (wanted: string[], now: number) => updateAnswers(file, { schema: summaryAnswers, wanted, atOnce: 2, ask, now, log: quiet });
    await update(["a", "b", "none"], 0);
    expect(ask.mock.calls).toEqual([[["a", "b"]], [["none"]]]);
    expect(await readAnswers(file, summaryAnswers)).toMatchObject({ a: { value: "About a" }, none: { value: null } });
    await update(["a", "c"], 89 * day);
    expect(ask.mock.calls.at(-1)).toEqual([["c"]]);
    await update(["a", "c"], 91 * day);
    expect(ask.mock.calls.at(-1)).toEqual([["a"]]);
    expect(await readFile(file, "utf8")).not.toContain("About b");
  });
});

it("has rules it can read, and knows the well-known actors are in every wave", () => {
  const { known, always } = rulesSchema.parse(rulesJson);
  expect(known).toHaveLength(20);
  expect(known.filter((k) => !always[k.id])).toEqual([]);
});
