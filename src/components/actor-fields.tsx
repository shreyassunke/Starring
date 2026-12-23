"use client";

import { useId } from "react";
import type { ActorInput } from "@/lib/collection";
import { REGIONS } from "@/lib/schema";

/** The fields shared by adding and editing an actor. Read them back with `readActorFields`. */
export function ActorFields({ actor, autoFocus }: { actor?: ActorInput; autoFocus?: boolean }) {
  return (
    <>
      <Field label="Name">
        {(id) => (
          <input
            id={id}
            name="name"
            defaultValue={actor?.name}
            autoFocus={autoFocus}
            required
            maxLength={60}
            autoComplete="off"
            className="field"
          />
        )}
      </Field>
      <fieldset className="mt-4">
        <legend className="text-[14px] text-mute">Cinemas (choose all that apply)</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {REGIONS.map((r) => (
            <label
              key={r}
              className="pill relative cursor-pointer px-4 text-[15px] has-checked:border-ink has-checked:bg-ink has-checked:text-bg has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-acc"
            >
              <input
                type="checkbox"
                name="regions"
                value={r}
                defaultChecked={actor?.regions.includes(r)}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
              {r}
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="What makes them great (optional)">
        {(id) => (
          <textarea
            id={id}
            name="tagline"
            defaultValue={actor?.tagline}
            maxLength={240}
            className="field min-h-20 resize-y"
          />
        )}
      </Field>
    </>
  );
}

/** What was entered, or a message saying what is missing. */
export function readActorFields(form: HTMLFormElement): ActorInput | string {
  const data = new FormData(form);
  const chosen = data.getAll("regions");
  const input = {
    name: String(data.get("name") ?? "").trim(),
    regions: REGIONS.filter((r) => chosen.includes(r)),
    tagline: String(data.get("tagline") ?? "").trim(),
  };
  if (!input.name) return "Enter a name.";
  if (!input.regions.length) return "Choose at least one cinema.";
  return input;
}

export function Field({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className="mt-4">
      <label htmlFor={id} className="text-[14px] text-mute">
        {label}
      </label>
      {children(id)}
    </div>
  );
}
