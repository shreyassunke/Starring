import { MAX_FILE } from "./file-parts";
import { PHOTO_TYPES, isAnimated, redraw } from "./photo";

const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
export const UPLOAD_TYPES = [PHOTO_TYPES, ...VIDEO_TYPES].join(",");

const MB = 1024 * 1024;
const MAX_STILL = 30 * MB;
/** The longest side a picture is kept at. */
const MAX_SIDE = 2160;

/** A checked file, ready to save. */
export type Upload = { blob: Blob; type: "video" | "picture"; width: number; height: number };

/** What is wrong with a chosen file, in words for the person who chose it. */
export function uploadProblem({ type, size }: { type: string; size: number }): string | null {
  const video = VIDEO_TYPES.includes(type);
  if (!video && !PHOTO_TYPES.split(",").includes(type)) {
    return "Choose an MP4, MOV or WebM video, or a JPG, PNG, WebP, AVIF or GIF picture.";
  }
  const limit = video || isAnimated(type) ? MAX_FILE : MAX_STILL;
  return size > limit ? `That file is too big. The limit is ${limit / MB} MB.` : null;
}

/** Checks that a file opens, and shrinks large stills. Throws an Error worth showing. */
export async function prepareUpload(file: File): Promise<Upload> {
  const problem = uploadProblem(file);
  if (problem) throw new Error(problem);
  if (VIDEO_TYPES.includes(file.type)) {
    // The same format under another name, which some browsers refuse by that name.
    const blob = file.type === "video/quicktime" ? file.slice(0, file.size, "video/mp4") : file;
    return { blob, type: "video", ...(await videoSize(blob)) };
  }
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("That picture couldn’t be opened. Try another one.");
  });
  try {
    const { width, height } = bitmap;
    if (isAnimated(file.type)) return { blob: file, type: "picture", width, height };
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    const size = { width: Math.round(width * scale), height: Math.round(height * scale) };
    return { blob: (await redraw(bitmap, size)) ?? file, type: "picture", ...size };
  } finally {
    bitmap.close();
  }
}

function videoSize(blob: Blob): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const fail = () => reject(new Error("This browser can’t play that video. Save it as an MP4 (H.264) and try again."));
    const timer = setTimeout(fail, 20_000);
    video.onloadeddata = () => {
      clearTimeout(timer);
      if (video.videoWidth) resolve({ width: video.videoWidth, height: video.videoHeight });
      else fail();
    };
    video.onerror = () => {
      clearTimeout(timer);
      fail();
    };
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = url;
    video.load();
  }).finally(() => {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  });
}
