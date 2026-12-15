/**
 * Cinematic load intro (odd/tasks/threejs-gsap.md S5, S14): the PL logo on an ink curtain over a yellow bar. The
 * curtain lifts as soon as the page under it is ready, the hero copy comes in staggered and, once the 3D world is
 * drawn, the camera cranes down into the Plaza 9 de Julio onto the serpent (`prepareDescent`, called by
 * src/scripts/3d/flight.ts).
 *
 *  - the curtain never waits for the 3D world (odd/tasks/load-time.md S2): it leaves once the static page is ready (the
 *    document parsed, both font families loaded, the logo decoded) or `READY_CAP` ms after it appeared, and the hero
 *    copy is fully in `HARD_CAP` ms after it appeared at the latest (the sequence speeds up to fit). The bar fills
 *    while it waits
 *  - a 3D world still loading then shows its loading state in the hero's picture area (PL logo + real progress,
 *    src/components/Hero.astro) and comes in with the hero's wipe once it is drawn (src/styles/world.css). A world that
 *    mounts while the curtain still covers the page is uncovered at once (its wipe happens out of sight)
 *  - camera descent: it plays when the 3D world appears (or as the curtain lifts, if the world was there first) as long
 *    as motion is allowed, the page is still at its top and the reader has not acted yet: any wheel / touch / key /
 *    pointer press / scroll from the first paint on cancels it, until `DESCENT_WINDOW`. The camera then starts on the
 *    hero pose. The same input while the curtain is up ends the curtain at once
 *  - only moves and wipes, no fades (S14): the logo is wiped in if it is still decoding and rides up and out with the
 *    curtain; the bar wipes out; the hero copy rises out of a clip wipe; the descent is one continuous camera move
 *  - the curtain is in the HTML with `hidden` (BaseLayout). A tiny inline script shows it before the first paint only
 *    when JS runs and motion is allowed. It slides away by itself `AUTO_LEAVE` ms after it appeared (a CSS animation,
 *    hero.css, run by the compositor even while late page scripts keep the main thread busy) unless this module takes
 *    it over before that (a module that runs too late leaves it to the CSS). Without JS or with reduced motion there
 *    is no intro and the hero is visible at once
 *  - every "from" state (clipped copy, logo scale) is applied here by GSAP, never by CSS
 *  - `document` gets a `pl:intro-done` event when the curtain is gone (or left to its own CSS exit)
 */
import { onWorldStatus, pageFonts, withoutHeroWipe } from '../3d/loading';
import { gsap, motionOK } from './gsap';

/** The curtain starts to leave this long (ms) after it appeared at the latest, the page ready or not. */
export const READY_CAP = 1200;
/** The curtain's own CSS exit starts this long (ms) after it appeared (hero.css `.intro-curtain`: keep both in step). */
const AUTO_LEAVE = 1200;
/** The hero copy is fully visible this long (ms) after the curtain appeared, at the latest. */
export const HARD_CAP = 2200;
/** The camera descent only plays if the world is ready this soon (ms since navigation) and the user has not acted. */
const DESCENT_WINDOW = 20000;
const SKIP_EVENTS = ['wheel', 'touchstart', 'keydown', 'pointerdown', 'scroll'] as const;
const LISTEN = { passive: true, capture: true } as const;

let done = false;
let skipped = false;
let armed = false;
/** Finishers of the intro parts still running. */
const running = new Set<() => void>();
/** Closed while the curtain covers the page: the camera descent waits for it to lift. */
let gateOpen = true;
const atGate: Array<() => void> = [];

function openGate(): void {
  gateOpen = true;
  for (const go of atGate.splice(0)) go();
}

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

/** The static page under the curtain is ready: its fonts loaded and the logo decoded (failures count as done). */
function pageReady(logo: HTMLImageElement | null, cap: number): Promise<unknown> {
  const decoded = logo && !(logo.complete && logo.naturalWidth > 0) ? logo.decode().catch(() => undefined) : undefined;
  const capped = new Promise((resolve) => setTimeout(resolve, Math.max(0, cap)));
  return Promise.race([Promise.all([pageFonts(cap), decoded]), capped]);
}

/** DOM part of the intro: logo, curtain, staggered hero copy. A no-op without the curtain. */
export function playIntro(): void {
  const curtain = document.querySelector<HTMLElement>('.intro-curtain');
  const state = window.__plIntro;
  const copy = gsap.utils.toArray<HTMLElement>('.hero-copy > *');
  const elapsed = state ? performance.now() - state.t0 : Infinity;
  // From the first paint on, any input cancels the camera descent (and ends the curtain, if this module drives it).
  if (motionOK() && scrollY === 0 && !location.hash) arm();

  // No curtain shown (no intro wanted), or too late to take it over: its own CSS exit is (nearly) under way.
  if (!curtain || curtain.hidden || !state || elapsed > AUTO_LEAVE - 250) {
    announceDone();
    return;
  }
  if (!motionOK() || scrollY > 0) {
    curtain.remove();
    announceDone();
    return;
  }
  state.owned = true;
  curtain.style.animation = 'none'; // the exit is this module's from now on
  gateOpen = false;

  const logo = curtain.querySelector('img');
  const bar = curtain.querySelector<HTMLElement>('.intro-bar');
  const fill = curtain.querySelector<HTMLElement>('.intro-fill');
  const logoShown = !logo || (logo.complete && logo.naturalWidth > 0);
  const HIDDEN = 'inset(0% 0% 100% 0%)';
  const SHOWN = 'inset(0% 0% 0% 0%)';
  if (logo && !logoShown) gsap.set(logo, { clipPath: HIDDEN });

  // A 3D world drawn while the curtain still covers the page: the hero's wipe to it happens out of sight, so the
  // curtain uncovers the 3D plaza at once (and the descent starts as it lifts).
  let offWorld: (() => void) | null = onWorldStatus(({ phase }) => {
    if (phase === 'ready') withoutHeroWipe(() => {});
  });
  const stopWatchingWorld = () => {
    offWorld?.();
    offWorld = null;
  };

  let tl: ReturnType<typeof gsap.timeline> | undefined;
  const play = (): ReturnType<typeof gsap.timeline> => {
    if (tl) return tl;
    tl = gsap.timeline({
      defaults: { ease: 'power3.out' },
      onComplete: () => {
        running.delete(finish);
        stopWatchingWorld();
        curtain.remove();
        gsap.set(copy, { clearProps: 'clipPath,transform' });
        openGate();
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
    tl.call(stopWatchingWorld, [], 0.42); // from here on the hero is in sight: a world drawn now comes in with its wipe
    tl.call(openGate, [], 0.42); // the camera starts down as the curtain starts up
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

  // The bar is the page under the curtain loading: it eases towards full while the fonts and the logo come in, fills
  // when they are there, and the curtain leaves.
  const wait = READY_CAP - elapsed;
  if (fill) gsap.fromTo(fill, { scaleX: 0 }, { scaleX: 0.85, duration: Math.max(0.3, wait / 1000), ease: 'power2.out' });
  void pageReady(logo, wait).then(() => {
    if (tl) return;
    if (fill) gsap.to(fill, { scaleX: 1, duration: 0.2, ease: 'power2.out', overwrite: true });
    play();
  });
}

/**
 * Camera part of the intro, for the 3D flight. When the descent should play (motion allowed, page still at its top,
 * no user input yet, world ready inside the window) it sets `target.lift = 1` and returns the function that starts
 * the descent (at once, or as soon as the load curtain starts to lift if it is still up); otherwise it returns null
 * and the camera starts on the stop pose.
 */
export function prepareDescent(target: { lift: number }): (() => void) | null {
  if (!motionOK() || skipped || scrollY > 2 || location.hash || performance.now() > DESCENT_WINDOW) return null;
  target.lift = 1;
  arm(); // input while the world compiles its shaders also cancels the descent
  const start = (delay: number) => {
    if (skipped || scrollY > 2) {
      target.lift = 0;
      return;
    }
    const tween = gsap.to(target, {
      lift: 0,
      duration: 3.4,
      delay,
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
  return () => {
    if (gateOpen) start(0.15);
    else atGate.push(() => start(0));
  };
}
