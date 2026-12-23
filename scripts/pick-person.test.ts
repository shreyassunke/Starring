import { expect, it } from "vitest";
import { pickPerson } from "./pick-person";

const person = (tmdbId: number, ...credits: string[]) => ({ tmdbId, portraitPath: null, credits });

it("prefers the person with the most matching films over search order", () => {
  const picked = pickPerson([person(1, "Doubt"), person(2, "Doubt", "Sophie’s Choice")], ["Doubt", "Sophie's Choice"]);
  expect(picked?.tmdbId).toBe(2);
});
it("ignores accents and punctuation in titles", () => {
  expect(pickPerson([person(1, "TAR")], ["Tár"])?.tmdbId).toBe(1);
});
it("refuses to guess when nobody matches or two people tie", () => {
  expect(pickPerson([person(1, "Other")], ["Heat"])).toBeNull();
  expect(pickPerson([person(1, "Heat"), person(2, "Heat")], ["Heat"])).toBeNull();
});
