import Link from "next/link";
import { Page } from "@/components/page";

export default function FilmNotFound() {
  return (
    <Page>
      <h1 className="text-[clamp(36px,6vw,56px)]">Film not found</h1>
      <p className="mt-3 text-mute">It may not be in the catalogue yet.</p>
      <Link href="/actors" className="pill mt-6">
        See all actors
      </Link>
    </Page>
  );
}
