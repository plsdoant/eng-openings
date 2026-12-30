/* Everything that moves. Down means new jobs arriving, up means a gap closing,
   right means passed. Nothing here delays the next action. */

import { calm } from "../hooks";

const EASE = "cubic-bezier(.2, .7, .3, 1)";
const REACH = 900; // how far outside the window rows still count as near

export interface Snapshot {
  tops: Map<string, number>;
  /** Topmost visible row, kept still if the page changes above it. */
  hold: { id: string; top: number; group: string | undefined } | null;
}

const flips = (root: HTMLElement) => root.querySelectorAll<HTMLElement>("[data-flip]");

export const groupOf = (el: HTMLElement) => el.closest<HTMLElement>("[data-segment]")?.dataset.segment;

/** Ends whatever is still sliding, so places are measured and not movement.
    Without this, quick clicks drift a few pixels each. */
export function finish(root: HTMLElement) {
  for (const a of root.getAnimations({ subtree: true })) if (a.id === "settle" || a.id === "run") a.finish();
}

/** Where everything near the window is right now. */
export function snapshot(root: HTMLElement): Snapshot {
  finish(root);
  const tops = new Map<string, number>();
  let hold: Snapshot["hold"] = null;
  flips(root).forEach((el) => {
    const box = el.getBoundingClientRect();
    if (box.bottom < -200 || box.top > window.innerHeight + REACH) return;
    tops.set(el.dataset.flip!, box.top);
    if (!hold && el.dataset.job && box.top >= 40) hold = { id: el.dataset.job, top: box.top, group: groupOf(el) };
  });
  return { tops, hold };
}

/** Slides everything from where it was to where it now is. */
export function settle(root: HTMLElement, tops: Snapshot["tops"], ms = 180) {
  if (calm()) return;
  const moves: [HTMLElement, number][] = [];
  flips(root).forEach((el) => {
    const was = tops.get(el.dataset.flip!);
    if (was === undefined) return;
    const by = was - el.getBoundingClientRect().top;
    if (Math.abs(by) > 1 && Math.abs(by) < 1400) moves.push([el, by]);
  });
  // The buttons belong to the frame and don't slide with the packages, so
  // another click in the same spot always finds the next one.
  // A day off the window skips its drawing, which also cuts off packages that
  // are still on their way into it.
  for (const list of new Set(moves.map(([el]) => el.closest("ol"))))
    list?.animate({ contentVisibility: ["visible", "visible"] }, { id: "settle", duration: ms });
  for (const [el, by] of moves)
    for (const part of el.dataset.job ? [...el.children].filter((c) => !c.matches(".pusher, .acts, [data-cross]")) : [el])
      part.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], {
        id: "settle",
        duration: ms,
        easing: EASE,
      });
}

let lastPass = -Infinity;

/** The pusher shoves a copy of the package off the belt, over everything. Call
    it before the row goes, and what it returns once the row has gone. A quick
    run of passes is work, not a show: nothing after the first. */
export function shove(row: HTMLElement | null, root: HTMLElement | null): (() => void) | null {
  const quick = performance.now() - lastPass < 500;
  lastPass = performance.now();
  const machine = root?.querySelector<HTMLElement>(".machine");
  const fly = root?.querySelector<HTMLElement>(".fly");
  if (calm() || quick || !row || !machine || !fly) return null;
  const from = row.getBoundingClientRect();
  const copy = document.createElement("div");
  copy.className = "job flying";
  copy.innerHTML = row.innerHTML;
  copy.querySelector(".slip")?.remove();
  return () => {
    const now = machine.getBoundingClientRect();
    copy.style.cssText = `top:${from.top - now.top}px;left:${from.left - now.left}px;width:${from.width}px`;
    fly.append(copy);
    const go = fly.clientWidth;
    const reach = go * 0.4;
    const push = "cubic-bezier(.5, 0, .8, .6)";
    const time = { duration: 460 };
    const part = (name: string) => copy.querySelector<HTMLElement>(name);
    part(".pkg")?.animate(
      [
        { transform: "none", easing: push },
        { transform: `translateX(${reach}px)`, offset: 0.45 },
        { transform: `translateX(${go}px)`, offset: 0.85 },
        { transform: `translateX(${go}px)` },
      ],
      time
    );
    const back = (there: string) => [
      { transform: "none", easing: push },
      { transform: there, offset: 0.45, easing: "ease-in-out" },
      { transform: "none" },
    ];
    part(".pusher i")?.animate(back(`scaleX(${(16 + reach) / 16})`), time);
    part(".pusher b")?.animate(back(`translateX(${reach}px)`), time);
    setTimeout(() => copy.remove(), 455);
  };
}

/** New jobs run in from the chute: the one time the belt itself moves. The
    ribs, the packages and the joints go together, the machine stays still. */
export function run(root: HTMLElement, tops: Snapshot["tops"]): boolean {
  if (calm()) return false;
  const old = [...flips(root)].find((el) => el.dataset.job && tops.has(el.dataset.flip!));
  const belt = root.querySelector<HTMLElement>(".belt");
  const by = old ? old.getBoundingClientRect().top - tops.get(old.dataset.flip!)! : 0;
  if (!belt || by < 8) return false;
  const how = { id: "run", duration: 900, easing: "cubic-bezier(.3, 0, .25, 1)" };
  const frame = belt.parentElement!;
  frame.classList.add("running");
  const ribs = belt.animate([{ backgroundPositionY: `${-by}px` }, { backgroundPositionY: "0px" }], how);
  const done = () => frame.classList.remove("running");
  ribs.finished.then(done, done);
  belt.querySelectorAll<HTMLElement>(".pkg, section:not(.first) .day-bar, .mix").forEach((el) => {
    if (el.getBoundingClientRect().top < window.innerHeight + by)
      el.animate([{ transform: `translateY(${-by}px)` }, { transform: "none" }], how);
  });
  return true;
}
