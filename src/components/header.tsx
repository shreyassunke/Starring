"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogoMark } from "./logo";

const LINKS = [
  { href: "/", label: "Reels" },
  { href: "/actors", label: "Actors" },
  { href: "/logbook", label: "Logbook" },
  { href: "/add", label: "Add" },
];

export function Header() {
  const path = usePathname();
  return (
    <header className="sticky top-0 z-10 h-(--header) border-b border-line bg-bg">
      <div className="mx-auto flex h-full max-w-[1240px] items-center gap-3 px-5">
        <Link href="/" className="mr-auto flex items-center gap-2 font-display text-[23px] italic sm:text-[27px]">
          <LogoMark className="size-6 sm:size-7" />
          Cinemax
        </Link>
        <nav aria-label="Main" className="flex sm:gap-0.5">
          {LINKS.map(({ href, label }) => {
            const current = href === "/" ? path === "/" : path.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={current ? "page" : undefined}
                className={`flex min-h-11 items-center border-b px-1.5 text-[15px] sm:px-3 ${
                  current ? "border-acc text-ink" : "border-transparent text-mute hover:text-ink"
                }`}
              >
                {label}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
