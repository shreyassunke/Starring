"use client";

import { useEffect, useId, useState } from "react";
import { type Draft, needsFormat } from "@/lib/content";
import type { Format } from "@/lib/schema";
import { UPLOAD_TYPES, prepareUpload } from "@/lib/upload";
import { Field } from "./actor-fields";

const choice =
  "pill relative cursor-pointer px-4 text-[15px] has-checked:border-ink has-checked:bg-ink has-checked:text-bg has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-acc";

const FORMAT_LABELS: Record<Format, [string, string]> = {
  vertical: ["Vertical", "Fills a phone screen"],
  horizontal: ["Horizontal", "Fills a computer screen"],
};

/** Chooses a scene's video or picture: a link to any site, or a file. Videos must be tagged with a format. */
export function ContentPicker({ draft, onChange, disabled }: { draft: Draft; onChange: (draft: Draft) => void; disabled?: boolean }) {
  const group = useId();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");

  async function choose(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setOpening(true);
    setError("");
    try {
      onChange({ ...draft, file: await prepareUpload(file), format: null });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "That file couldn’t be used.");
    } finally {
      input.value = "";
      setOpening(false);
    }
  }

  return (
    <fieldset disabled={disabled || opening} className="min-w-0">
      <div role="radiogroup" aria-label="Where the video or picture comes from" className="mt-2 flex flex-wrap gap-2">
        {(["link", "file"] as const).map((source) => (
          <label key={source} className={choice}>
            <input
              type="radio"
              name={`${group}-source`}
              checked={draft.source === source}
              // A different video needs its own format.
              onChange={() => onChange({ ...draft, source, format: null })}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
            {source === "link" ? "Paste a link" : "Upload a file"}
          </label>
        ))}
      </div>

      {draft.source === "link" ? (
        <Field label="Link to a page with a video, on any website">
          {(id) => (
            <input
              id={id}
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={2000}
              value={draft.link}
              onChange={(e) => onChange({ ...draft, link: e.target.value })}
              placeholder="https://"
              className="field"
            />
          )}
        </Field>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-4">
          {draft.file && <Preview blob={draft.file.blob} type={draft.file.type} />}
          <div>
            <label className={`${choice} inline-flex`}>
              <input
                type="file"
                accept={UPLOAD_TYPES}
                onChange={choose}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
              {opening ? "Opening…" : draft.file ? "Choose another" : "Choose a video or picture"}
            </label>
            <p role="status" className={`mt-2 text-[14px] ${error ? "text-acc" : "text-mute"}`}>
              {error || "Up to 50 MB. Only you can see it."}
            </p>
          </div>
        </div>
      )}

      {needsFormat(draft) && (
        <FormatChoice
          legend="Video format (choose one)"
          format={draft.format}
          onChange={(format) => onChange({ ...draft, format })}
        />
      )}
    </fieldset>
  );
}

export function FormatChoice({
  legend,
  format: chosen,
  onChange,
  disabled,
}: {
  legend: string;
  format: Format | null;
  onChange: (format: Format) => void;
  disabled?: boolean;
}) {
  const group = useId();
  return (
    <fieldset disabled={disabled} className="mt-4 min-w-0">
      <legend className="text-[14px] text-mute">{legend}</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {(["vertical", "horizontal"] as const).map((format) => (
          <label key={format} className={`${choice} gap-2.5 py-2`}>
            <input
              type="radio"
              name={`${group}-format`}
              checked={chosen === format}
              onChange={() => onChange(format)}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
            <span
              aria-hidden="true"
              className={`rounded-[2px] border border-current ${format === "vertical" ? "h-[18px] w-[10px]" : "h-[10px] w-[18px]"}`}
            />
            <span className="leading-tight">
              {FORMAT_LABELS[format][0]}
              <span className="block text-[13px] opacity-70">{FORMAT_LABELS[format][1]}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Preview({ blob, type }: { blob: Blob; type: "video" | "picture" }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const made = URL.createObjectURL(blob);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the URL must be revoked, so it can't be made while rendering
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  const look = "h-24 max-w-40 rounded-sm border border-line object-contain";
  if (!url) return <div className={`${look} w-20`} />;
  return type === "video" ? (
    <video src={url} muted playsInline autoPlay loop aria-label="Chosen video" className={look} />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element -- a local file has nothing to optimize
    <img src={url} alt="Chosen picture" className={look} />
  );
}
