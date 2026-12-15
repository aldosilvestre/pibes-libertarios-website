/**
 * Single GSAP entry point for the whole site. Import `gsap` and `ScrollTrigger` from here, never from `gsap` directly,
 * so the plugins are registered exactly once. SplitText (only the section titles use it, see `./dom/reveal`) is not part
 * of this entry: `loadSplitText()` loads and registers it on first use, so it never weighs on the first paint.
 *
 * Motion rules (see odd/tasks/threejs-gsap.md, S9):
 *  - every "from" state is applied by JS, so without JS nothing stays hidden;
 *  - wrap motion in `gsap.matchMedia()` with the `MOTION_OK` / `REDUCED` queries so reduced motion gets the static page.
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import type { SplitText } from 'gsap/SplitText';

gsap.registerPlugin(ScrollTrigger);

/** Media query under which decorative motion may run. */
export const MOTION_OK = '(prefers-reduced-motion: no-preference)';
/** Media query for users who asked for reduced motion. */
export const REDUCED = '(prefers-reduced-motion: reduce)';
/** Fine pointer (mouse/trackpad): hover and magnetic effects only apply here. */
export const FINE_POINTER = '(hover: hover) and (pointer: fine)';

/** True right now when decorative motion may run (read once; use `gsap.matchMedia()` to react to changes). */
export const motionOK = (): boolean => matchMedia(MOTION_OK).matches;

export type SplitTextPlugin = typeof SplitText;

let splitText: Promise<SplitTextPlugin> | undefined;
let splitTextReady: SplitTextPlugin | undefined;

/** Loads SplitText (its own small chunk) and registers it, once; later calls share the same promise. */
export function loadSplitText(): Promise<SplitTextPlugin> {
  splitText ??= import('gsap/SplitText').then(({ SplitText: plugin }) => {
    gsap.registerPlugin(plugin);
    splitTextReady = plugin;
    return plugin;
  });
  return splitText;
}

/** SplitText when it has arrived already (`loadSplitText`), else undefined. */
export const splitTextLoaded = (): SplitTextPlugin | undefined => splitTextReady;

export { gsap, ScrollTrigger };
