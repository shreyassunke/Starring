const RISE = 28;
const STAGGER = 70;

let observer: IntersectionObserver | undefined;

/**
 * Give this to the `ref` of anything below the top of a page, and it fades in when first scrolled to. Things that arrive
 * together follow each other. What is on screen when the page opens stays as it is, and without JavaScript nothing is
 * ever hidden. With reduced motion on, things fade without moving.
 */
export function revealOnScroll(el: HTMLElement | null) {
  if (!el) return;
  // Waits until a little of it is showing, so that the fade is seen.
  const watcher = (observer ??= new IntersectionObserver(onChange, { rootMargin: "0px 0px -60px" }));
  watcher.observe(el);
  return () => watcher.unobserve(el);
}

function onChange(entries: IntersectionObserverEntry[], watcher: IntersectionObserver) {
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let arrived = 0;
  for (const { target, isIntersecting, boundingClientRect } of entries) {
    if (!(target instanceof HTMLElement)) continue;
    if (!isIntersecting) {
      // globals.css hides it until its turn.
      if (boundingClientRect.top >= innerHeight) target.dataset.waiting = "";
      continue;
    }
    watcher.unobserve(target);
    if (target.dataset.waiting === undefined) continue;
    delete target.dataset.waiting;
    target.animate(
      { opacity: [0, 1], ...(!calm && { transform: [`translateY(${RISE}px)`, "none"] }) },
      { duration: 900, delay: Math.min(arrived++, 6) * STAGGER, easing: "cubic-bezier(0.22, 0.61, 0.36, 1)", fill: "backwards" },
    );
  }
}
