"use client";

import { useState } from "react";
import { type Film, type FilmPerson, scenesInFilm } from "@/lib/catalogue";
import { plural, seed } from "@/lib/collection";
import { filmScenes } from "@/lib/found";
import { useCollection, useKept, useLogbook } from "@/lib/hooks";
import { ConfirmButton } from "./confirm-button";
import { SceneCard } from "./scene-card";
import { SceneEditor } from "./scene-editor";

/** Every scene from a film, the viewer's own included. Only here can a scene be edited. `known` are the people in it whom the catalogue has. */
export function FilmScenes({ film, known }: { film: Pick<Film, "id" | "title" | "year">; known: FilmPerson[] }) {
  const { log } = useLogbook();
  const kept = useKept();
  const { collection, additions, restoreScenes } = useCollection();
  const [editingId, setEditingId] = useState<string>();
  const [message, setMessage] = useState("");
  const { scenes, actors } = filmScenes(collection, additions, film, known, kept);
  const actorOf = new Map(actors.map((a) => [a.id, a]));
  const edited = scenes.find((s) => s.id === editingId);
  const editedActor = edited && actorOf.get(edited.actorId);
  const changed = new Set(additions.scenes.map((s) => s.id));
  const originals = scenesInFilm(seed.scenes, film).map((s) => s.id);
  const canRestore = originals.some((id) => changed.has(id));
  if (!scenes.length && !canRestore && !message) return null;

  return (
    <section className="mt-12">
      <h2 className="text-[30px]">Scenes</h2>
      <p className="mt-1.5 mb-5 text-[15px] text-mute">
        {scenes.length ? plural(scenes.length, "scene") : "None left"}
        {scenes.some((s) => s.youtubeId) && " · Clips from YouTube"}
      </p>
      <p role="status" className="mb-4 text-[14px] text-acc empty:hidden">
        {message}
      </p>
      <ul className="scene-grid">
        {scenes.map((scene) => {
          const actor = actorOf.get(scene.actorId);
          return (
            actor && (
              <SceneCard
                key={scene.id}
                scene={scene}
                actor={actor}
                logged={!!log[scene.id]}
                onEdit={() => {
                  setMessage("");
                  setEditingId(scene.id);
                }}
              />
            )
          );
        })}
      </ul>
      {canRestore && (
        <ConfirmButton
          armedLabel="Press again to restore. Your changes to them are lost."
          onConfirm={() => {
            restoreScenes(originals);
            setMessage("The original scenes are back.");
          }}
          className="mt-4 min-h-11 text-[14px] text-mute underline underline-offset-4 hover:text-ink"
        >
          Restore the original scenes
        </ConfirmButton>
      )}
      {edited && editedActor && (
        <SceneEditor
          key={edited.id}
          scene={edited}
          actor={editedActor}
          canRestore={originals.includes(edited.id)}
          onClose={(done) => {
            setEditingId(undefined);
            setMessage(done ?? "");
          }}
        />
      )}
    </section>
  );
}
