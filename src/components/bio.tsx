import { type Bio, type Fact, ageOf, dateInWords } from "@/lib/catalogue";
import { revealOnScroll } from "@/lib/reveal";

const link = "underline underline-offset-4 hover:text-ink";

function inFeet(centimetres: number): string {
  const inches = Math.round(centimetres / 2.54);
  return `${Math.floor(inches / 12)} ft ${inches % 12} in`;
}

/** Who someone is. Facts nobody has recorded are left out. */
export function Biography({ bio, today, checkedOn }: { bio: Bio; today: string; checkedOn: string }) {
  const { born, died, birthplace, summary, height, weight, measurements } = bio;
  const age = ageOf(bio, today);
  const rows = [
    ["Born", born && dateInWords(born.value)],
    ["Died", died && dateInWords(died.value)],
    [died ? "Age at death" : "Age", age],
    ["Place of origin", birthplace?.value],
    ["Height", height && `${height.value} cm (${inFeet(height.value)})`],
    ["Weight", weight && `${weight.value} kg (${Math.round(weight.value * 2.2046)} lb)`],
    ["Measurements", measurements?.value],
  ].filter(([, value]) => value !== null && value !== undefined);
  if (!rows.length && !summary) return null;
  const sources = sourcesOf([born, died, birthplace, height, weight, measurements]);
  return (
    <section ref={revealOnScroll} className="mt-[34px] max-w-[760px]">
      <h2 className="text-[30px]">Biography</h2>
      {summary && <p className="mt-4 max-w-[62ch]">{summary.value}</p>}
      <dl className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(min(45%,170px),1fr))] gap-x-6 gap-y-5">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-[14px] text-mute">{label}</dt>
            <dd className="[overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-6 text-[13px] text-mute">
        {sources.length > 0 && "Facts from "}
        {sources.map(({ name, source }, i) => (
          <span key={name}>
            {i > 0 && ", "}
            <a href={source} className={link}>
              {name}
            </a>
          </span>
        ))}
        {sources.length > 0 && ". "}
        {summary && (
          <>
            Summary shortened from{" "}
            <a href={summary.source} className={link}>
              Wikipedia
            </a>
            ,{" "}
            <a href="https://creativecommons.org/licenses/by-sa/4.0/" className={link}>
              CC BY-SA 4.0
            </a>
            .{" "}
          </>
        )}
        Checked {dateInWords(checkedOn)}.
      </p>
    </section>
  );
}

/** Each site once. Nearly every fact is from the same Wikidata page. */
function sourcesOf(facts: (Fact<unknown> | null)[]): { name: string; source: string }[] {
  const byName = new Map<string, string>();
  for (const fact of facts) {
    if (!fact) continue;
    const host = new URL(fact.source).hostname.replace(/^www\./, "");
    const name = host === "wikidata.org" ? "Wikidata" : host;
    if (!byName.has(name)) byName.set(name, fact.source);
  }
  return [...byName].map(([name, source]) => ({ name, source }));
}
