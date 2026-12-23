import { z } from "zod";

export const REGIONS = [
  "Hollywood",
  "Hindi",
  "Tamil",
  "Telugu",
  "Malayalam",
  "Korean",
  "Japanese",
  "Other",
] as const;

export const regionSchema = z.enum(REGIONS);
export type Region = z.infer<typeof regionSchema>;

/** Actors saved before they could have several cinemas hold a single `region`. */
function upgradeActor(saved: unknown): unknown {
  if (typeof saved !== "object" || saved === null || !("region" in saved) || "regions" in saved) return saved;
  const { region, ...rest } = saved;
  return { ...rest, regions: [region] };
}

const currentActorSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  /** The cinemas they work in; at least one. */
  regions: z.array(regionSchema).min(1),
  hue: z.number().min(0).max(360),
  tagline: z.string(),
  tmdbId: z.number().int().nullable(),
  /** A photo in `public`, such as "/portraits/abc.webp", or a TMDB `profile_path`, such as "/abc.jpg". */
  portraitPath: z.string().startsWith("/").nullable().default(null),
});
export const actorSchema = z.preprocess(upgradeActor, currentActorSchema);
export type Actor = z.infer<typeof actorSchema>;

export const sceneSchema = z.object({
  id: z.string().min(1),
  actorId: z.string().min(1),
  film: z.string().min(1),
  year: z.number().int(),
  title: z.string().min(1),
  why: z.string(),
  youtubeId: z
    .string()
    .regex(/^[\w-]{11}$/)
    .nullable(),
  startSeconds: z.number().int().min(0).nullable().default(null),
});
export type Scene = z.infer<typeof sceneSchema>;

/** What a player needs. A `Scene` with a `youtubeId` is one too. */
export const clipSchema = sceneSchema
  .pick({ startSeconds: true })
  .extend({ youtubeId: sceneSchema.shape.youtubeId.unwrap() });
export type Clip = z.infer<typeof clipSchema>;

/** The body of `GET /api/clips/[sceneId]`. */
export const clipResponseSchema = z.object({ clip: clipSchema.nullable() });
export type ClipResponse = z.infer<typeof clipResponseSchema>;

export const collectionSchema = z.object({
  actors: z.array(actorSchema),
  scenes: z.array(sceneSchema),
});
export type Collection = z.infer<typeof collectionSchema>;

export const logEntrySchema = z.object({
  seen: z.literal(true),
  at: z.number(),
  rating: z.number().int().min(1).max(5).optional(),
  note: z.string().optional(),
});
export type LogEntry = z.infer<typeof logEntrySchema>;

export const logSchema = z.record(z.string(), logEntrySchema);
export type Log = Readonly<Partial<Record<string, LogEntry>>>;
