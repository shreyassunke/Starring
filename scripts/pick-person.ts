export type Candidate = { tmdbId: number; portraitPath: string | null; credits: string[] };

const normalize = (title: string) =>
  title.normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

/**
 * Picks the person credited in the most of our films, so a namesake can't win on popularity.
 * Returns null when nobody matches any film, or two people tie.
 */
export function pickPerson(candidates: Candidate[], films: string[]): Candidate | null {
  const wanted = new Set(films.map(normalize));
  const ranked = candidates
    .map((c) => ({ c, matches: new Set(c.credits.map(normalize).filter((t) => wanted.has(t))).size }))
    .filter((r) => r.matches > 0)
    .sort((a, b) => b.matches - a.matches);
  const [first, second] = ranked;
  if (!first || first.matches === second?.matches) return null;
  return first.c;
}
