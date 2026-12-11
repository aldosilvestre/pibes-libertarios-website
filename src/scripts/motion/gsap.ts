/**
 * Single GSAP entry point for the whole site. Import `gsap`, `ScrollTrigger` and `SplitText` from here, never from
 * `gsap` directly, so the plugins are registered exactly once.
 *
 * Motion rules (see odd/tasks/threejs-gsap.md, S9):
 *  - every "from" state is applied by JS, so without JS nothing stays hidden;
 *  - wrap motion in `gsap.matchMedia()` with the `MOTION_OK` / `REDUCED` queries so reduced motion gets the static page.
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';

gsap.registerPlugin(ScrollTrigger, SplitText);

/** Media query under which decorative motion may run. */
export const MOTION_OK = '(prefers-reduced-motion: no-preference)';
/** Media query for users who asked for reduced motion. */
export const REDUCED = '(prefers-reduced-motion: reduce)';
/** Fine pointer (mouse/trackpad): hover and magnetic effects only apply here. */
export const FINE_POINTER = '(hover: hover) and (pointer: fine)';

/** True right now when decorative motion may run (read once; use `gsap.matchMedia()` to react to changes). */
export const motionOK = (): boolean => matchMedia(MOTION_OK).matches;

export { gsap, ScrollTrigger, SplitText };
