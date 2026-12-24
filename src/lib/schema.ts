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
  /** A photo in `public` ("/portraits/abc.webp"), on Wikimedia Commons ("/commons/Abc.jpg"), or a TMDB `profile_path` ("/abc.jpg"). */
  portraitPath: z.string().startsWith("/").nullable().default(null),
  /** The viewer deleted them. Only for actors from the seed or the catalogue: a person's own are really removed. */
  hidden: z.literal(true).optional(),
  /** Who in the catalogue an actor someone added is. Their biography, films and awards come from there. */
  personSlug: z.string().min(1).max(100).optional(),
});
export const actorSchema = z.preprocess(upgradeActor, currentActorSchema);
export type Actor = z.infer<typeof actorSchema>;

/** The shape the person says a video has. It decides which screens it fills. */
export const FORMATS = ["vertical", "horizontal"] as const;
export type Format = (typeof FORMATS)[number];

const secureUrl = z.url({ protocol: /^https$/ }).max(4000);

/** Another site's own player, and the page it was found on when the player alone doesn't say. */
export const linkedPlayerSchema = z.object({ url: secureUrl, page: secureUrl.optional() });

/** A scene's video or picture, when it isn't a YouTube clip. */
export const mediaSchema = z.discriminatedUnion("kind", [
  /** Another site's own player, shown in a frame. */
  linkedPlayerSchema.extend({ kind: z.literal("embed") }),
  /** A video file on another site. */
  z.object({ kind: z.literal("video"), url: secureUrl }),
  /** A file the viewer uploaded. */
  z.object({ kind: z.literal("upload"), type: z.enum(["video", "picture"]), fileId: z.string().min(1).max(100) }),
]);
export type Media = z.infer<typeof mediaSchema>;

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
  format: z.enum(FORMATS).default("horizontal"),
  /** Set only when `youtubeId` is null. */
  media: mediaSchema.nullable().default(null),
  /** An uploaded picture to show for the scene on its actor's profile, instead of the video's own. */
  thumbnailId: z.string().min(1).max(100).nullable().default(null),
  /** On a scene with a seed scene's id: the viewer removed it. */
  hidden: z.boolean().default(false),
});
export type Scene = z.infer<typeof sceneSchema>;

/** What a scene plays. Replacing its content swaps all of these at once. */
export type Content = Pick<Scene, "youtubeId" | "startSeconds" | "media" | "format">;

/** The uploaded files a scene needs. Any other file can be deleted. */
export const filesUsedBy = ({ media, thumbnailId }: Pick<Scene, "media" | "thumbnailId">): string[] => [
  ...(media?.kind === "upload" ? [media.fileId] : []),
  ...(thumbnailId ? [thumbnailId] : []),
];

/** The body of `POST /api/video-link`. */
export const linkedVideoSchema = sceneSchema.pick({ youtubeId: true, startSeconds: true, media: true });
export type LinkedVideo = z.infer<typeof linkedVideoSchema>;

/** What a player needs. A `Scene` with a `youtubeId` is one too. */
export const clipSchema = sceneSchema
  .pick({ startSeconds: true })
  .extend({ youtubeId: sceneSchema.shape.youtubeId.unwrap() });
export type Clip = z.infer<typeof clipSchema>;

/** A clip the app found for an actor by itself. */
export const foundClipSchema = sceneSchema
  .pick({ film: true, year: true, format: true })
  .extend({ youtubeId: sceneSchema.shape.youtubeId.unwrap() });
export type FoundClip = z.infer<typeof foundClipSchema>;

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

/** The scenes someone likes, or the actors they follow: each one's id, and when they did it. */
export const marksSchema = z.record(z.string(), z.number());
export type Marks = Readonly<Partial<Record<string, number>>>;
