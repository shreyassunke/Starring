"use client";

import { useEffect, useRef, useState } from "react";
import type { Picture } from "@/lib/catalogue";

/** How long each picture stays before the next one starts to load. */
const HOLD = 6500;
/** Longer than a picture is ever shown, so it never comes to a stop. */
const DRIFT = 14_000;

/** What a slow camera does with each picture in turn. */
const MOVES = [
  ["scale(1.02)", "scale(1.16) translateY(-2%)"],
  ["scale(1.16) translateX(-3%)", "scale(1.1) translateX(3%)"],
  ["scale(1.18) translateY(-3%)", "scale(1.02)"],
  ["scale(1.1) translateX(3%)", "scale(1.16) translateX(-3%)"],
];

/**
 * An actor's pictures behind their name, dissolving into each other like a slow film. Each comes into focus over the last,
 * and only once it has loaded. It waits while nobody can see it. With reduced motion on, pictures dissolve without moving.
 */
export function ProfileBackdrop({ pictures }: { pictures: Picture[] }) {
  const current = useRef<HTMLImageElement>(null);
  const [turn, setTurn] = useState(0);
  const [failed, setFailed] = useState<readonly string[]>([]);
  const usable = pictures.filter((p) => !failed.includes(p.large));
  const at = (n: number) => usable[n % usable.length];
  const picture = at(turn);
  const src = picture?.large;
  const several = usable.length > 1;

  useEffect(() => {
    const img = current.current;
    if (!img || !src) return;
    let timer: number | undefined;
    let cancelled = false;
    img.decode().then(
      () => {
        if (cancelled) return;
        const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
        img.animate(
          { opacity: [0, 1], filter: ["grayscale(1) brightness(0.5) blur(14px)", "grayscale(1) brightness(1) blur(0)"] },
          { duration: 1800, easing: "cubic-bezier(0.22, 0.61, 0.36, 1)", fill: "forwards" },
        );
        if (!calm) img.animate({ transform: MOVES[turn % MOVES.length] ?? [] }, { duration: DRIFT, easing: "linear", fill: "forwards" });
        if (!several) return;
        timer = window.setInterval(() => {
          if (!document.hidden && img.getBoundingClientRect().bottom > 0) setTurn(turn + 1);
        }, HOLD);
      },
      () => !cancelled && setFailed((all) => [...all, src]),
    );
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [src, turn, several]);

  if (!picture) return null;
  const last = turn > 0 && several ? at(turn - 1) : undefined;
  const { credit, source } = picture;
  const link = "underline underline-offset-4 hover:text-ink";

  return (
    <>
      <div aria-hidden="true" className="profile-backdrop">
        <div>
          <div>
            {[
              // The one before stays underneath until it is covered.
              ...(last ? [{ n: turn - 1, large: last.large }] : []),
              { n: turn, large: picture.large },
            ].map(({ n, large }) => (
              // eslint-disable-next-line @next/next/no-img-element -- both sources already give it at the right size
              <img key={`${n} ${large}`} ref={n === turn ? current : undefined} src={large} alt="" />
            ))}
          </div>
        </div>
      </div>
      {/* Stays when a picture needs no credit, so the page doesn't jump. */}
      {usable.some((p) => p.credit) && (
        <p className="profile-backdrop-credit">
          {credit && (
            <>
              <a href={source} className={link}>
                Background photo
              </a>{" "}
              by {credit.author},{" "}
              {credit.licenseUrl ? (
                <a href={credit.licenseUrl} className={link}>
                  {credit.license}
                </a>
              ) : (
                credit.license
              )}
            </>
          )}
        </p>
      )}
    </>
  );
}
