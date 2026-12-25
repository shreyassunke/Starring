"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ComponentProps, Suspense, useEffect, useRef, useState } from "react";
import { searchHref, toQuery } from "@/lib/catalogue";
import { Icon } from "./icons";

export const SEARCH_FIELD = {
  type: "search",
  name: "q",
  enterKeyHint: "search",
  autoComplete: "off",
  autoCorrect: "off",
  spellCheck: false,
  placeholder: "Search actors or films",
  "aria-label": "Search actors or films",
} satisfies ComponentProps<"input">;

/**
 * What a search box holds. The address keeps the search, so the header's box, the phone's box and the results agree, and
 * going back from a film returns to it. On the search page results follow the typing; anywhere else they wait for Enter,
 * so that typing never takes someone off a page.
 */
export function useSearchBox() {
  const router = useRouter();
  const onSearchPage = usePathname() === "/search";
  const asked = useSearchParams().get("q") ?? "";
  const inAddress = onSearchPage ? asked : "";
  const [typed, setTyped] = useState(inAddress);
  // Follows the address when something else changes it, but not when it only catches up with this box.
  const [last, setLast] = useState({ inAddress, sent: inAddress });
  if (last.inAddress !== inAddress) {
    setLast({ inAddress, sent: inAddress });
    if (last.sent !== inAddress) setTyped(inAddress);
  }

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), [onSearchPage]);

  function send(text: string) {
    clearTimeout(timer.current);
    const query = toQuery(text);
    setLast((now) => ({ ...now, sent: query }));
    if (onSearchPage) window.history.replaceState(null, "", searchHref(query));
    else router.push(searchHref(query));
  }

  function type(text: string) {
    setTyped(text);
    clearTimeout(timer.current);
    if (onSearchPage) timer.current = setTimeout(() => send(text), 250);
  }

  return { typed, type, send: () => send(typed) };
}

/** The search box in the bar along the top of wide screens. `/` goes to it from anywhere. */
export function HeaderSearch() {
  return (
    // A page made ahead of time doesn't know its search. Until the browser does, this is a plain form.
    <Suspense
      fallback={
        <form role="search" action="/search" className="site-search">
          <Icon name="search" size={18} />
          <input {...SEARCH_FIELD} />
        </form>
      }
    >
      <SearchBox />
    </Suspense>
  );
}

function SearchBox() {
  const { typed, type, send } = useSearchBox();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, select")) return;
      // Hidden on phones, and while the feed's cinemas stand in its place.
      if (!input.current?.checkVisibility({ visibilityProperty: true })) return;
      e.preventDefault();
      input.current.select();
    }
    addEventListener("keydown", onKeyDown);
    return () => removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <form
      role="search"
      className="site-search"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <Icon name="search" size={18} />
      <input {...SEARCH_FIELD} ref={input} aria-keyshortcuts="/" value={typed} onChange={(e) => type(e.target.value)} />
      {typed ? (
        <button
          type="button"
          aria-label="Clear the search"
          onClick={() => {
            type("");
            input.current?.focus();
          }}
        >
          <Icon name="close" size={16} />
        </button>
      ) : (
        <kbd aria-hidden="true">/</kbd>
      )}
    </form>
  );
}
