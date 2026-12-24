import type { Metadata } from "next";
import { OwnFilm } from "@/components/own-film";
import { Page } from "@/components/page";

export const metadata: Metadata = { title: "Film" };

export default async function OwnFilmPage({ searchParams }: PageProps<"/films/mine">) {
  const { scene } = await searchParams;
  const sceneId = typeof scene === "string" ? scene : "";
  return (
    <Page>
      <OwnFilm key={sceneId} sceneId={sceneId} />
    </Page>
  );
}
