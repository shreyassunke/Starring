/** An open ring for the C, with a play triangle inside. `src/app/icon.svg` uses the same paths. */
export const LOGO_RING = "M18.36 5.64A9 9 0 1 0 18.36 18.36";
export const LOGO_PLAY = "M9.6 7.8L16.8 12 9.6 16.2z";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d={LOGO_RING} fill="none" stroke="currentColor" strokeWidth={1.75} />
      <path d={LOGO_PLAY} className="fill-acc" />
    </svg>
  );
}
