/** A star with a play triangle inside. `src/app/icon.svg` uses the same paths. */
export const LOGO_STAR = "M12 2.2L15.35 8.29L22.18 9.59L17.42 14.66L18.29 21.56L12 18.6L5.71 21.56L6.58 14.66L1.82 9.59L8.65 8.29z";
export const LOGO_PLAY = "M10.1 9.7L15.3 12.9 10.1 16.1z";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d={LOGO_STAR} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" />
      <path d={LOGO_PLAY} className="fill-acc" />
    </svg>
  );
}
