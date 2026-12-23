import { accountStore } from "./account-store";
import { type Content, type Format, linkedVideoSchema } from "./schema";
import type { Upload } from "./upload";
import { parseYouTubeUrl } from "./youtube";

/** What a person has chosen for a scene, before it is saved. */
export type Draft = {
  source: "link" | "file";
  link: string;
  file: Upload | null;
  /** Null until they say, because only they know how they want it shown. */
  format: Format | null;
};

export const EMPTY_DRAFT: Draft = { source: "link", link: "", file: null, format: null };

export const isChosen = (d: Draft) => (d.source === "link" ? !!d.link.trim() : !!d.file);
/** Links are always videos. Pictures are fitted by their own shape. */
export const needsFormat = (d: Draft) => isChosen(d) && (d.source === "link" || d.file?.type === "video");

/** What is still missing, in words for the person. */
export function draftProblem(d: Draft): string | null {
  if (!isChosen(d)) return d.source === "link" ? "Paste a link." : "Choose a file.";
  return needsFormat(d) && !d.format ? "Choose vertical or horizontal." : null;
}

async function findLinked(link: string) {
  const url = /^https?:\/\//i.test(link) ? link : `https://${link}`;
  const youtube = parseYouTubeUrl(url.replace(/^http:/i, "https:"));
  if (youtube) return { ...youtube, media: null };
  const res = await fetch("/api/video-link", { method: "POST", body: JSON.stringify({ url }) }).catch(() => {
    throw new Error("The link couldn’t be checked. Check your connection and try again.");
  });
  const body: unknown = await res.json().catch(() => null);
  if (res.ok) return linkedVideoSchema.parse(body);
  const message = typeof body === "object" && body && "error" in body ? String(body.error) : "";
  throw new Error(message || "The link couldn’t be checked. Try again.");
}

/** Checks the link or stores the file. Nothing on show changes until this has worked. */
export async function saveDraft(draft: Draft, onProgress: (fraction: number) => void): Promise<Content> {
  const problem = draftProblem(draft);
  if (problem) throw new Error(problem);
  if (draft.source === "link") {
    return { ...(await findLinked(draft.link.trim())), format: draft.format ?? "horizontal" };
  }
  const { file } = draft;
  if (!file) throw new Error("Choose a file.");
  const fileId = await accountStore.saveFile(file.blob, onProgress);
  const shape: Format = file.height > file.width ? "vertical" : "horizontal";
  return {
    youtubeId: null,
    startSeconds: null,
    media: { kind: "upload", type: file.type, fileId },
    format: file.type === "video" ? (draft.format ?? shape) : shape,
  };
}
