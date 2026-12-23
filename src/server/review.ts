import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { type Person, summaryOf, toActor } from "@/lib/catalogue";
import { type Actor, actorSchema, FORMATS, type Scene, sceneSchema } from "@/lib/schema";
import { type Candidate, candidateSchema } from "./clip-finder";

/**
 * Turning found clips into scenes. `scripts/find-scenes.ts` fills a queue in `.data/review`, a
 * person judges it at `/review` during `npm run dev`, and what they approve goes into `data/`.
 */

/** YouTube lets us keep its titles for 30 days. */
const KEEP_FOR = 30 * 24 * 60 * 60 * 1000;

const root = () => /* turbopackIgnore: true */ process.cwd();
const queueFolder = () => path.join(/* turbopackIgnore: true */ root(), ".data", "review");
const inQueue = (name: string) => path.join(/* turbopackIgnore: true */ queueFolder(), `${name}.json`);
const inData = (name: string) => path.join(/* turbopackIgnore: true */ root(), "data", `${name}.json`);

async function readJson<T>(file: string, schema: z.ZodType<T>, missing?: T): Promise<T> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (missing !== undefined && (error as NodeJS.ErrnoException).code === "ENOENT") return missing;
    throw error;
  }
  return schema.parse(JSON.parse(text));
}
const writeJson = (file: string, value: unknown) => writeFile(file, `${JSON.stringify(value, null, 2)}\n`);

const queueSchema = z.object({ slug: z.string(), name: z.string(), foundAt: z.number(), candidates: z.array(candidateSchema) });
export type Queue = z.infer<typeof queueSchema>;

export async function saveQueue(queue: Queue): Promise<void> {
  await mkdir(queueFolder(), { recursive: true });
  await writeJson(inQueue(`actor-${queue.slug}`), queue);
}

/** The list of channel uploads, which `scripts/find-scenes.ts` keeps between runs. */
export const uploadsFile = () => inQueue("uploads");

/** Everything waiting for review. Deletes what is too old to keep. */
export async function loadQueues(now = Date.now()): Promise<Queue[]> {
  const uploads = await stat(uploadsFile()).catch(() => null);
  if (uploads && now - uploads.mtimeMs > KEEP_FOR) await rm(uploadsFile());
  const files = await readdir(queueFolder()).catch(() => []);
  const queues: Queue[] = [];
  for (const file of files.filter((f) => f.startsWith("actor-"))) {
    const queue = await readJson(inQueue(file.replace(/\.json$/, "")), queueSchema);
    if (now - queue.foundAt > KEEP_FOR) await rm(inQueue(file.replace(/\.json$/, "")));
    else queues.push(queue);
  }
  return queues;
}

/** Takes a judged clip out of every queue. */
export async function dropFromQueues(youtubeId: string): Promise<void> {
  for (const queue of await loadQueues()) {
    const candidates = queue.candidates.filter((c) => c.youtubeId !== youtubeId);
    if (candidates.length < queue.candidates.length) await saveQueue({ ...queue, candidates });
  }
}

const idsSchema = z.array(z.string());
export const loadSkipped = () => readJson(inQueue("skipped"), idsSchema, []);
export async function skip(youtubeId: string): Promise<void> {
  const skipped = await loadSkipped();
  if (!skipped.includes(youtubeId)) await writeJson(inQueue("skipped"), [...skipped, youtubeId]);
}

const creditSchema = z.object({
  author: z.string(),
  license: z.string(),
  licenseUrl: z.string().nullable(),
  source: z.string(),
});

/** Items before their defaults are filled in. */
type WrittenActor = Partial<Actor> & Pick<Actor, "id">;
type WrittenScene = Partial<Scene> & Pick<Scene, "id" | "actorId" | "film" | "year" | "title">;

/** The files in `data/`, as written: defaults stay unwritten so that a new scene changes only its own lines. */
export type SharedFiles = {
  actors: WrittenActor[];
  scenes: WrittenScene[];
  "scene-films": Record<string, string>;
  "seed-people": Record<string, string>;
  "portrait-credits": Record<string, z.infer<typeof creditSchema>>;
};

/** Checks each item and gives back what was in the file. */
const asWritten = <W>(schema: z.ZodType) =>
  z.custom<W>((value) => schema.safeParse(value).success, "The file in data/ has a mistake in it.");

export async function loadShared(): Promise<SharedFiles> {
  return {
    actors: await readJson(inData("actors"), z.array(asWritten<WrittenActor>(actorSchema))),
    scenes: await readJson(inData("scenes"), z.array(asWritten<WrittenScene>(sceneSchema))),
    "scene-films": await readJson(inData("scene-films"), z.record(z.string(), z.string())),
    "seed-people": await readJson(inData("seed-people"), z.record(z.string(), z.string())),
    "portrait-credits": await readJson(inData("portrait-credits"), z.record(z.string(), creditSchema)),
  };
}

/** Writes the files that changed. Scenes go last, so none can point at an actor who isn't there yet. */
export async function saveShared(before: SharedFiles, after: SharedFiles): Promise<void> {
  for (const name of ["seed-people", "portrait-credits", "actors", "scene-films", "scenes"] as const) {
    if (after[name] !== before[name]) await writeJson(inData(name), after[name]);
  }
}

export const approvalSchema = z.object({
  youtubeId: candidateSchema.shape.youtubeId,
  /** The scene's lead, who may not be the actor it was found for. */
  actorSlug: z.string().min(1).max(100),
  /** A scene that has no clip yet, or null to add a new one. */
  sceneId: z.string().max(100).nullable(),
  title: z.string().trim().max(80),
  why: z.string().trim().max(400),
  /** Needed only for someone new to the collection. */
  tagline: z.string().trim().max(240),
  startSeconds: z.number().int().min(0).nullable(),
  format: z.enum(FORMATS),
});
export type Approval = z.infer<typeof approvalSchema>;

/** Something the reviewer can put right. */
export class CannotApprove extends Error {}

/** The collection with an approved clip in it. Approving the same clip again changes nothing. */
export function approveClip(files: SharedFiles, candidate: Candidate, lead: Person, approval: Approval): SharedFiles {
  if (files.scenes.some((s) => s.youtubeId === candidate.youtubeId)) return files;
  const clip = {
    youtubeId: candidate.youtubeId,
    ...(approval.startSeconds ? { startSeconds: approval.startSeconds } : {}),
    ...(approval.format === "vertical" ? { format: approval.format } : {}),
  };

  if (approval.sceneId) {
    const scene = files.scenes.find((s) => s.id === approval.sceneId);
    if (!scene || scene.youtubeId) throw new CannotApprove("That scene already has a clip, or is gone.");
    if (files["scene-films"][scene.id] !== candidate.filmId) throw new CannotApprove("That scene is from a different film.");
    return { ...files, scenes: files.scenes.map((s) => (s === scene ? { ...s, ...clip } : s)) };
  }

  if (!approval.title) throw new CannotApprove("Give the scene a title.");
  const next = { ...files };
  if (!files.actors.some((a) => a.id === lead.slug)) {
    if (!approval.tagline) throw new CannotApprove(`Write a tagline for ${lead.name}, who is new to the collection.`);
    next.actors = [...files.actors, { ...toActor(summaryOf(lead)), tagline: approval.tagline }];
    next["seed-people"] = { ...files["seed-people"], [lead.slug]: lead.id };
    if (lead.photo) {
      const { author, license, licenseUrl, source } = lead.photo;
      next["portrait-credits"] = {
        ...files["portrait-credits"],
        [lead.slug]: { author, license, licenseUrl, source },
      };
    }
  }
  const last = Math.max(-1, ...files.scenes.map((s) => Number(s.id.match(/^s(\d+)$/)?.[1] ?? -1)));
  const id = `s${last + 1}`;
  const { film, year, filmId } = candidate;
  next.scenes = [...files.scenes, { id, actorId: lead.slug, film, year, title: approval.title, why: approval.why, ...clip }];
  next["scene-films"] = { ...files["scene-films"], [id]: filmId };
  return next;
}
