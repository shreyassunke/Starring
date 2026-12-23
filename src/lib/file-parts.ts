/** Limits on uploaded files, shared by the browser and the server. */
const MB = 1024 * 1024;

export const MAX_FILE = 50 * MB;
/** Vercel refuses requests and answers over 4.5 MB. */
export const PART_SIZE = 3 * MB;

export const partCount = (size: number) => Math.ceil(size / PART_SIZE);
/** How many bytes a part must hold. Only the last one may be short. */
export const partLength = (size: number, part: number) => Math.min(PART_SIZE, size - part * PART_SIZE);

/** The bytes to answer a `Range` header with, kept within one part. Null when it can't be met. */
export function rangeWithinPart(header: string, size: number): { start: number; end: number } | null {
  const m = header.match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const asked = m[1] && m[2] ? Number(m[2]) : size - 1;
  if (start >= size || asked < start) return null;
  const partEnd = (Math.floor(start / PART_SIZE) + 1) * PART_SIZE - 1;
  return { start, end: Math.min(asked, size - 1, partEnd) };
}
