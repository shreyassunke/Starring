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
/** On phones the feed's top row leads to Add. */
const TABS = [
  { href: "/", label: "Reels", icon: "reels" },
  { href: "/actors", label: "Actors", icon: "people" },
  { href: "/logbook", label: "Logbook", icon: "bookmark" },
  { href: "/search", label: "Search", icon: "search" },
] as const;

/** The way around the app: a bar along the top of wide screens, and floating icons at the foot of a phone. */
export function Header() {
  const path = usePathname();
  const { account, problem } = useAccount();
  const guest = account.status === "guest";
  const accountHref = guest ? "/login" : "/account";
  const accountLabel = guest ? "Log in" : problem ? "Account, changes not saved" : "Account";
  const onAccount = ["/account", "/login", "/signup"].includes(path);
  const isCurrent = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <>
      <header className="site-header">
        <div className="site-header-row">
          <Link href="/" aria-label="Starring" className="mr-auto flex items-center gap-2 font-display text-[27px] italic">
            <LogoMark className="size-7" />
            <span>Starring</span>
          </Link>
          <nav aria-label="Main" className="flex gap-0.5">
            {LINKS.map(({ href, label }) => (
              <Link
                key={href}
                href={href}
                aria-current={isCurrent(href) ? "page" : undefined}
                className={`flex min-h-11 items-center border-b px-3 text-[15px] ${
                  isCurrent(href) ? "border-acc text-ink" : "border-transparent text-mute hover:text-ink"
                }`}
              >
                {label}
              </Link>
            ))}
            <Link
              href={accountHref}
              aria-label={accountLabel}
              title={accountLabel}
              aria-current={onAccount ? "page" : undefined}
              className={`relative flex min-h-11 min-w-11 items-center justify-center border-b px-3 text-[15px] ${
                onAccount ? "border-acc text-ink" : "border-transparent text-mute hover:text-ink"
              }`}
            >
              {/* Kept in place while loading so the links don't jump. */}
              <span className={account.status === "loading" ? "invisible" : "contents"}>
                {guest ? "Log in" : "Account"}
              </span>
              {problem && <span className="absolute top-2 right-1.5 size-2 rounded-full bg-acc" />}
            </Link>
          </nav>
        </div>
      </header>

      <nav aria-label="Main" className="tab-bar">
        {TABS.map(({ href, label, icon }) => (
          <Link key={href} href={href} aria-label={label} aria-current={isCurrent(href) ? "page" : undefined} className="tab">
            <Icon name={icon} size={25} filled={isCurrent(href)} />
          </Link>
        ))}
        <Link href={accountHref} aria-label={accountLabel} aria-current={onAccount ? "page" : undefined} className="tab">
          <Icon name="person" size={25} filled={onAccount} />
          {problem && <span className="absolute top-2 right-[calc(50%-16px)] size-2 rounded-full bg-acc" />}
        </Link>
      </nav>
    </>
  );
}
