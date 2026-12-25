"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount } from "@/lib/hooks";
import { HeaderSearch } from "./header-search";
import { Icon } from "./icons";
import { LogoMark } from "./logo";

const PLACES = [
  { href: "/", label: "Reels", icon: "reels" },
  { href: "/actors", label: "Actors", icon: "people" },
  { href: "/logbook", label: "Logbook", icon: "bookmark" },
] as const;
/** Phones have no search box in sight, and the feed's top row leads to Add. */
const TABS = [...PLACES, { href: "/search", label: "Search", icon: "search" }] as const;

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
        <Link href="/" aria-label="Starring" className="site-logo">
          <LogoMark className="size-7" />
          <span>Starring</span>
        </Link>
        <nav aria-label="Main" className="site-places">
          {PLACES.map(({ href, label, icon }) => (
            <Link
              key={href}
              href={href}
              title={label}
              aria-label={label}
              aria-current={isCurrent(href) ? "page" : undefined}
              className="site-link"
            >
              <Icon name={icon} size={20} filled={isCurrent(href)} />
              <span className="site-link-label">{label}</span>
            </Link>
          ))}
        </nav>
        <HeaderSearch />
        <div className="site-actions">
          <Link
            href="/add"
            title="Add an actor or a scene"
            aria-label="Add an actor or a scene"
            aria-current={isCurrent("/add") ? "page" : undefined}
            className="site-link"
          >
            <Icon name="add" />
          </Link>
          <Link
            href={accountHref}
            title={accountLabel}
            aria-label={accountLabel}
            aria-current={onAccount ? "page" : undefined}
            className="site-link"
          >
            {guest ? "Log in" : <Icon name="person" filled={onAccount} />}
            {problem && <span className="absolute top-2 right-2 size-2 rounded-full bg-acc" />}
          </Link>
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
