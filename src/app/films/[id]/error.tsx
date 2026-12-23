"use client";

import { Page } from "@/components/page";

export default function FilmError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <Page>
      <h1 className="text-[clamp(36px,6vw,56px)]">This film couldn’t be loaded</h1>
      <button type="button" onClick={() => retry()} className="pill mt-6">
        Try again
      </button>
    </Page>
  );
}
