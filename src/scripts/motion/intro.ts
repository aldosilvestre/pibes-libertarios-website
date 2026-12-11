/**
 * Cinematic load intro (odd/tasks/threejs-gsap.md S5, S14): the PL logo on an ink curtain, the curtain lifts and the
 * hero copy comes in staggered; when the 3D world mounts later (lazily, after load + idle) the camera cranes down into
 * the Plaza 9 de Julio onto the serpent (`prepareDescent`, called by src/scripts/3d/flight.ts).
 *
 *  - only moves and wipes, no fades (S14): the logo is wiped in if it is still decoding and rides up and out with the
 *    curtain; the hero copy rises out of a clip wipe; the descent is one continuous camera move with soft ends
 *  - the curtain is in the HTML with `hidden` (BaseLayout). A tiny inline script shows it before the first paint only
 *    when JS runs and motion is allowed, and removes it again after `HARD_CAP` ms unless this module took over in time.
 *    Without JS or with reduced motion there is no intro and the hero is visible at once
 *  - every "from" state (clipped copy, logo scale) is applied here by GSAP, never by CSS
 *  - the hero copy is fully visible within `HARD_CAP` ms of the curtain appearing, whatever the network or the 3D do
 *  - any wheel / touch / key / pointer press / scroll finishes the intro (DOM part and camera) right away
 *  - the DOM part never waits for WebGL; `document` gets a `pl:intro-done` event when it ends, so the 3D runtime can
 *    start its heavy build after the animation instead of during it
 */
import { gsap, motionOK } from './gsap';

interface IntroState {
  /** `performance.now()` when the inline script showed the curtain. */
  t0: number;
  /** Set once this module drives the curtain; the inline fail-safe then leaves it alone. */
  owned: boolean;
}

declare global {
  interface Window {
    __plIntro?: IntroState;
  }
}

/** The hero copy is fully visible this long (ms) after the curtain appeared, at the latest. */
export const HARD_CAP = 1200;
/** The camera descent only plays if the world is ready this soon (ms since navigation) and the user has not acted. */
const DESCENT_WINDOW = 15000;
const SKIP_EVENTS = ['wheel', 'touchstart', 'keydown', 'pointerdown', 'scroll'] as const;
const LISTEN = { passive: true, capture: true } as const;

let done = false;
let skipped = false;
let armed = false;
/** Finishers of the intro parts still running. */
const running = new Set<() => void>();

function skip(): void {
  skipped = true;
  disarm();
  for (const finish of [...running]) finish();
  running.clear();
}

/** Any user input from now on ends the intro, until the camera descent is over or can no longer start. */
function arm(): void {
  if (armed || skipped) return;
  armed = true;
  for (const type of SKIP_EVENTS) addEventListener(type, skip, LISTEN);
  setTimeout(() => {
    if (!running.size) disarm(); // a part still running disarms when it ends
  }, Math.max(0, DESCENT_WINDOW - performance.now()));
}

function disarm(): void {
  if (!armed) return;
  armed = false;
  for (const type of SKIP_EVENTS) removeEventListener(type, skip, LISTEN);
}

function announceDone(): void {
  if (done) return;
  done = true;
  document.dispatchEvent(new Event('pl:intro-done'));
}

/** DOM part of the intro: logo, curtain, staggered hero copy. Safe without WebGL; a no-op without the curtain. */
export function playIntro(): void {
  const curtain = document.querySelector<HTMLElement>('.intro-curtain');
  const state = window.__plIntro;
  const copy = gsap.utils.toArray<HTMLElement>('.hero-copy > *');
  const elapsed = state ? performance.now() - state.t0 : Infinity;

  // No curtain shown (no intro wanted), or too late to stagger the copy inside the hard cap: show the page as it is.
  if (!curtain || curtain.hidden || !state || !motionOK() || scrollY > 0 || elapsed > HARD_CAP - 350) {
    curtain?.remove();
    announceDone();
    return;
  }
  state.owned = true;
  arm();

  const logo = curtain.querySelector('img');
  const bar = curtain.querySelector('.intro-bar');
  const logoShown = !logo || (logo.complete && logo.naturalWidth > 0);
  const HIDDEN = 'inset(0% 0% 100% 0%)';
  const SHOWN = 'inset(0% 0% 0% 0%)';
  if (logo && !logoShown) gsap.set(logo, { clipPath: HIDDEN });
  // The bar fills like a loader while the logo decodes.
  if (bar) gsap.fromTo(bar, { scaleX: 0 }, { scaleX: 1, duration: 0.45, ease: 'power2.inOut' });

  let tl: ReturnType<typeof gsap.timeline> | undefined;
  const play = (): ReturnType<typeof gsap.timeline> => {
    if (tl) return tl;
    tl = gsap.timeline({
      defaults: { ease: 'power3.out' },
      onComplete: () => {
        running.delete(finish);
        curtain.remove();
        gsap.set(copy, { clearProps: 'clipPath,transform' });
        announceDone();
      },
    });
    if (logo) {
      // wiped in from the top if it was still decoding, then it rides up and out with the curtain
      tl.fromTo(logo, { clipPath: logoShown ? SHOWN : HIDDEN, scale: 0.9 }, { clipPath: SHOWN, scale: 1, duration: 0.45, ease: 'power2.out' }, 0);
      tl.to(logo, { yPercent: -30, duration: 0.32, ease: 'power2.in' }, 0.4);
    }
    if (bar) tl.to(bar, { scaleX: 0, transformOrigin: '100% 50%', duration: 0.3, ease: 'power2.in' }, 0.4);
    tl.to(curtain, { yPercent: -100, duration: 0.55, ease: 'power4.inOut' }, 0.42);
    // each line of the copy rises out of a slot (a clip wipe that opens downwards while it moves up): no fade (S14)
    tl.fromTo(
      copy,
      { clipPath: 'inset(0% -8% 100% -8%)', y: 28 },
      { clipPath: 'inset(-12% -8% -12% -8%)', y: 0, duration: 0.5, stagger: 0.08 },
      0.5,
    );
    // Whatever time is left until the hard cap, the sequence fits in it (it only ever speeds up).
    const left = (HARD_CAP - (performance.now() - state.t0)) / 1000;
    tl.timeScale(Math.max(1, tl.duration() / Math.max(0.3, left)));
    return tl;
  };
  const finish = () => play().progress(1);
  running.add(finish);

  // The logo is the first beat: give it a short, bounded moment to decode, so the copy still lands inside the cap.
  const wait = logoShown || !logo ? 0 : Math.max(0, Math.min(400, HARD_CAP - elapsed - 850));
  if (!wait) play();
  else void Promise.race([logo!.decode().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, wait))]).then(play);
}

/**
 * Camera part of the intro, for the 3D flight. When the descent should play (motion allowed, page still at its top,
 * no user input yet, world ready inside the window) it sets `target.lift = 1` and returns the function that starts
 * the descent; otherwise it returns null and the camera starts on the stop pose.
 */
export function prepareDescent(target: { lift: number }): (() => void) | null {
  if (!motionOK() || skipped || scrollY > 2 || location.hash || performance.now() > DESCENT_WINDOW) return null;
  target.lift = 1;
  arm(); // input while the world compiles its shaders also cancels the descent
  return () => {
    if (skipped || scrollY > 2) {
      target.lift = 0;
      return;
    }
    const tween = gsap.to(target, {
      lift: 0,
      duration: 3.4,
      delay: 0.15,
      ease: 'sine.inOut', // an even glide with soft ends
      onComplete: () => {
        running.delete(finish);
        if (!running.size) disarm();
      },
    });
    // Skipped: glide down quickly instead of cutting, the scroll flight takes over from there.
    const finish = () => {
      tween.kill();
      gsap.to(target, { lift: 0, duration: 0.6, ease: 'power2.out', overwrite: true });
    };
    running.add(finish);
  };
}
