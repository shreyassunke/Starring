const PATHS = {
  heart: "M12 20.5c-5-3.9-8.5-7.2-8.5-11.3a4.7 4.7 0 014.7-4.7c1.6 0 3 .8 3.8 2.2.8-1.4 2.2-2.2 3.8-2.2a4.7 4.7 0 014.7 4.7c0 4.1-3.5 7.4-8.5 11.3z",
  filter: "M3.5 8h9.2M18.3 8h2.2M15.5 10.8a2.8 2.8 0 100-5.6 2.8 2.8 0 000 5.6zM3.5 16h2.2M11.3 16h9.2M8.5 18.8a2.8 2.8 0 100-5.6 2.8 2.8 0 000 5.6z",
  reels: "M7.5 3.5h9a4 4 0 014 4v9a4 4 0 01-4 4h-9a4 4 0 01-4-4v-9a4 4 0 014-4zM10 8.6v6.8l5.6-3.4z",
  people: "M9 11.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 19.5c.6-3.4 3.2-5 6.5-5s5.9 1.6 6.5 5M15.5 4.8a3.5 3.5 0 010 6.4M17.8 14.9c2 .6 3.3 2.1 3.7 4.6",
  add: "M12 4.5v15M4.5 12h15",
  search: "M10.8 17.6a6.8 6.8 0 100-13.6 6.8 6.8 0 000 13.6zM15.7 15.7l4.8 4.8",
  person: "M12 12a4 4 0 100-8 4 4 0 000 8zM4.5 20.5c.8-3.8 3.8-5.5 7.5-5.5s6.7 1.7 7.5 5.5",
  bookmark: "M6 3h12v18l-6-4.5L6 21z",
  star: "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z",
  up: "M12 20V4M5 11l7-7 7 7",
  down: "M12 4v16M5 13l7 7 7-7",
  left: "M20 12H4M11 5l-7 7 7 7",
  right: "M4 12h16M13 5l7 7-7 7",
  edit: "M4 20l1-4.5L16.5 4 20 7.5 8.5 19zM14 6.5l3.5 3.5",
  close: "M6 6l12 12M18 6L6 18",
  sound: "M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 010 6M18 6.5a8 8 0 010 11",
  muted: "M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5",
};

/** `filled` marks the current page. A shape inside another is cut out of it. */
export function Icon({ name, size = 22, filled }: { name: keyof typeof PATHS; size?: number; filled?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      // A magnifying glass filled in is a blot, so it only gets heavier.
      fill={filled && name !== "search" ? "currentColor" : "none"}
      fillRule="evenodd"
      stroke="currentColor"
      strokeWidth={filled ? 1.9 : 1.5}
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
