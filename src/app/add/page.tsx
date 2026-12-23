import type { Metadata } from "next";
import { AddForms } from "@/components/add-forms";
import { Page } from "@/components/page";
import { WhereSaved } from "@/components/save-status";

export const metadata: Metadata = { title: "Add" };

export default async function AddPage({ searchParams }: PageProps<"/add">) {
  const { actor } = await searchParams;
  return (
    <Page>
      <h1 className="text-[clamp(36px,6vw,56px)]">Grow the collection</h1>
      <p className="mt-3 max-w-[58ch] text-mute">
        Add any actor from any cinema, then pin the scenes that made them. They join your
        reels feed straight away.
      </p>
      <WhereSaved className="mt-1" />
      <AddForms initialActorId={typeof actor === "string" ? actor : undefined} />
    </Page>
  );
}
