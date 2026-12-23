const STILLS = ["image/jpeg", "image/png", "image/avif"];
/** Kept exactly as chosen, because redrawing them would lose the animation. */
const MAYBE_ANIMATED = ["image/gif", "image/webp"];

export const isAnimated = (type: string) => MAYBE_ANIMATED.includes(type);

export const PHOTO_TYPES = [...STILLS, ...MAYBE_ANIMATED].join(",");

const MB = 1024 * 1024;
const MAX_STILL = 30 * MB;
/** The largest picture an account can hold; Vercel refuses bigger uploads. */
export const MAX_SAVED_PHOTO = 4 * MB;

/** Twice the largest size a portrait is shown at. */
const MAX_WIDTH = 720;
const MAX_HEIGHT = 960;

/** What is wrong with a chosen file, in words for the person who chose it. */
export function photoProblem({ type, size }: { type: string; size: number }): string | null {
  const animated = MAYBE_ANIMATED.includes(type);
  if (!animated && !STILLS.includes(type)) return "Choose a JPG, PNG, WebP, AVIF or GIF.";
  const limit = animated ? MAX_SAVED_PHOTO : MAX_STILL;
  return size > limit ? `That file is too big. The limit is ${limit / MB} MB.` : null;
}

/** The size that still covers a full portrait. Never enlarges. */
export function fitPhoto(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, Math.max(MAX_WIDTH / width, MAX_HEIGHT / height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** The picture at another size, or null when the browser can't. */
export function redraw(bitmap: ImageBitmap, size: { width: number; height: number }): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, size);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.85));
}

/** Checks a chosen file and shrinks stills for storage. Throws an Error worth showing. */
export async function preparePhoto(file: File): Promise<Blob> {
  const problem = photoProblem(file);
  if (problem) throw new Error(problem);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("That picture couldn’t be opened. Try another one.");
  }
  try {
    if (MAYBE_ANIMATED.includes(file.type)) return file;
    return (await redraw(bitmap, fitPhoto(bitmap.width, bitmap.height))) ?? file;
  } finally {
    bitmap.close();
  }
}
