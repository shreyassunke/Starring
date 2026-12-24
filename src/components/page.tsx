import Link from "next/link";
import { SaveProblem } from "./save-status";

/** The shared frame for every page except the full-screen feed. */
export function Page({ children }: { children: React.ReactNode }) {
  return (
    <>
      <main className="mx-auto min-h-[calc(100dvh-var(--header)-var(--tabs)-90px)] max-w-(--page) px-5 pt-11 pb-[72px]">
        <SaveProblem />
        {children}
      </main>
      <footer className="mx-auto max-w-(--page) px-5 pb-6 text-[14px] text-mute">
        <Link href="/about" className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">
          About and credits
        </Link>
      </footer>
    </>
  );
}
