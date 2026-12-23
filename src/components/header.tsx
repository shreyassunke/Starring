"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount } from "@/lib/hooks";
import { Icon } from "./icons";
import { LogoMark } from "./logo";

const LINKS = [
  { href: "/", label: "Reels" },
  { href: "/actors", label: "Actors" },
  { href: "/logbook", label: "Logbook" },
  { href: "/add", label: "Add" },
];

export function Header() {
  const path = usePathname();
  const { account, problem } = useAccount();
  const guest = account.status === "guest";
  const onAccount = ["/account", "/login", "/signup"].includes(path);
  const accountLabel = guest ? "Log in" : problem ? "Account, changes not saved" : "Account";
  return (
    <header className="site-header">
      <div className="site-header-row">
        <Link href="/" aria-label="Starring" className="mr-auto flex items-center gap-2 font-display text-[23px] italic sm:text-[27px]">
          <LogoMark className="size-6 sm:size-7" />
          <span className="max-[560px]:hidden">Starring</span>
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
          <Link
            href={guest ? "/login" : "/account"}
            aria-label={accountLabel}
            title={accountLabel}
            aria-current={onAccount ? "page" : undefined}
            className={`relative flex min-h-11 min-w-11 items-center justify-center border-b text-[15px] sm:px-3 ${
              onAccount ? "border-acc text-ink" : "border-transparent text-mute hover:text-ink"
            }`}
          >
            {/* Kept in place while loading so the links don't jump. */}
            <span className={account.status === "loading" ? "invisible" : "contents"}>
              <span className="sm:hidden">
                <Icon name="person" />
              </span>
              <span className="max-sm:hidden">{guest ? "Log in" : "Account"}</span>
            </span>
            {problem && <span className="absolute top-2 right-1.5 size-2 rounded-full bg-acc" />}
          </Link>
        </nav>
      </div>
    </header>
  );
}
