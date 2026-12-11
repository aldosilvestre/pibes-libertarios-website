/**
 * Cinematic load intro (odd/tasks/threejs-gsap.md S5, S14), which is also the loading screen of the 3D world
 * (odd/tasks/mobile-polish.md S1, S1b): the PL logo on an ink curtain over a yellow bar. The curtain lifts, the hero
 * copy comes in staggered and the camera cranes down into the Plaza 9 de Julio onto the serpent (`prepareDescent`,
 * called by src/scripts/3d/flight.ts).
 *
 *  - with WebGL the curtain stays up while the 3D world loads: the bar is the world's real progress (the runtime,
 *    stage and world build steps, src/scripts/3d/loading.ts) and a short "Cargando…" line counts it. Once the world
 *    has mounted the curtain leaves with its move/wipe and the descent starts as it lifts, so the first thing seen
 *    under it is the 3D plaza (never the painted one that the 3D replaces)
 *  - escapes: the curtain waits at most `CURTAIN_CAP` ms, it leaves at once when the world is off (no WebGL after all,
 *    an error, a lost context or a stalled build: the painted plaza shows) and any wheel / touch / key / pointer press
 *    / scroll lifts it right away. A world still loading then shows the loading state in the hero's picture area
 *    instead (src/components/Hero.astro), so the hero is never blank
 *  - without WebGL it is the short intro it always was: the hero copy is fully visible within `HARD_CAP` ms
 *  - only moves and wipes, no fades (S14): the logo is wiped in if it is still decoding and rides up and out with the
 *    curtain; the bar wipes out; the hero copy rises out of a clip wipe; the descent is one continuous camera move
 *  - the curtain is in the HTML with `hidden` (BaseLayout). A tiny inline script shows it before the first paint only
 *    when JS runs and motion is allowed, and removes it again after a grace time unless this module took over.
 *    Without JS or with reduced motion there is no intro and the hero is visible at once
 *  - every "from" state (clipped copy, logo scale) is applied here by GSAP, never by CSS
 *  - `document` gets a `pl:intro-done` event when the curtain is gone
 */
import { onWorldStatus, withoutHeroWipe, worldStatus, type WorldStatus } from '../3d/loading';
import { hasWebGL } from '../3d/runtime';
import { gsap, motionOK } from './gsap';

/** Without WebGL: the hero copy is fully visible this long (ms) after the curtain appeared, at the latest. */
export const HARD_CAP = 1200;
/** With WebGL: the curtain waits for the 3D world this long (ms since it appeared), at the most. */
export const CURTAIN_CAP = 10000;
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

/** DOM part of the intro: logo, curtain (with the world's progress), staggered hero copy. A no-op without the curtain. */
export function playIntro(): void {
  const curtain = document.querySelector<HTMLElement>('.intro-curtain');
  const state = window.__plIntro;
  const copy = gsap.utils.toArray<HTMLElement>('.hero-copy > *');
  const elapsed = state ? performance.now() - state.t0 : Infinity;
  // The 3D world is on its way (or already there): the curtain is its loading screen.
  const waiting = hasWebGL() && worldStatus().phase !== 'off';

  // No curtain shown (no intro wanted), or too late for it: show the page as it is.
  const late = waiting ? elapsed > CURTAIN_CAP - 500 : elapsed > HARD_CAP - 350;
  if (!curtain || curtain.hidden || !state || !motionOK() || scrollY > 0 || late) {
    curtain?.remove();
    announceDone();
    return;
  }
  state.owned = true;
  gateOpen = false;
  arm();

  const logo = curtain.querySelector('img');
  const bar = curtain.querySelector<HTMLElement>('.intro-bar');
  const fill = curtain.querySelector<HTMLElement>('.intro-fill');
  const status = curtain.querySelector<HTMLElement>('.intro-status');
  const percent = curtain.querySelector<HTMLElement>('.intro-pct');
  const logoShown = !logo || (logo.complete && logo.naturalWidth > 0);
  const HIDDEN = 'inset(0% 0% 100% 0%)';
  const SHOWN = 'inset(0% 0% 0% 0%)';
  if (logo && !logoShown) gsap.set(logo, { clipPath: HIDDEN });

  let unsubscribe = () => {};
  let capTimer = 0;
  let tl: ReturnType<typeof gsap.timeline> | undefined;
  const play = (): ReturnType<typeof gsap.timeline> => {
    if (tl) return tl;
    unsubscribe();
    clearTimeout(capTimer);
    tl = gsap.timeline({
      defaults: { ease: 'power3.out' },
      onComplete: () => {
        running.delete(finish);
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
    if (status) tl.to(status, { clipPath: 'inset(0% 0% 0% 100%)', x: 16, duration: 0.3, ease: 'power2.in' }, 0.34);
    if (bar) tl.to(bar, { scaleX: 0, transformOrigin: '100% 50%', duration: 0.3, ease: 'power2.in' }, 0.4);
    tl.to(curtain, { yPercent: -100, duration: 0.55, ease: 'power4.inOut' }, 0.42);
    tl.call(openGate, [], 0.42); // the camera starts down as the curtain starts up
    // each line of the copy rises out of a slot (a clip wipe that opens downwards while it moves up): no fade (S14)
    tl.fromTo(
      copy,
      { clipPath: 'inset(0% -8% 100% -8%)', y: 28 },
      { clipPath: 'inset(-12% -8% -12% -8%)', y: 0, duration: 0.5, stagger: 0.08 },
      0.5,
    );
    if (!waiting) {
      // Whatever time is left until the hard cap, the sequence fits in it (it only ever speeds up).
      const left = (HARD_CAP - (performance.now() - state.t0)) / 1000;
      tl.timeScale(Math.max(1, tl.duration() / Math.max(0.3, left)));
    }
    return tl;
  };
  const finish = () => play().progress(1);
  running.add(finish);

  if (!waiting) {
    // No 3D to wait for: the bar fills like a loader while the logo decodes, then the curtain lifts.
    if (fill) gsap.fromTo(fill, { scaleX: 0 }, { scaleX: 1, duration: 0.45, ease: 'power2.inOut' });
    // The logo is the first beat: give it a short, bounded moment to decode, so the copy still lands inside the cap.
    const wait = logoShown || !logo ? 0 : Math.max(0, Math.min(400, HARD_CAP - elapsed - 850));
    if (!wait) play();
    else void Promise.race([logo!.decode().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, wait))]).then(play);
    return;
  }

  // Loading screen of the 3D world: the bar and the count follow its real progress until it is ready or off.
  if (status) status.hidden = false;
  if (logo && !logoShown) {
    void logo
      .decode()
      .catch(() => undefined)
      .then(() => {
        if (!tl) gsap.to(logo, { clipPath: SHOWN, duration: 0.45, ease: 'power2.out' });
      });
  }
  const fillTo = fill ? gsap.quickTo(fill, 'scaleX', { duration: 0.6, ease: 'power2.out' }) : () => {};
  if (fill) gsap.set(fill, { scaleX: worldStatus().progress });
  const show = ({ phase, progress }: WorldStatus) => {
    fillTo(progress);
    if (percent) percent.textContent = `${Math.round(progress * 100)}%`;
    if (phase === 'ready') {
      // the hero's wipe to the 3D plaza happens out of sight, under the curtain: the curtain uncovers the 3D at once
      withoutHeroWipe(() => {});
      if (fill) gsap.to(fill, { scaleX: 1, duration: 0.25, ease: 'power2.out', overwrite: true });
      play().delay(0.25);
    } else if (phase === 'off') {
      play();
    }
  };
  unsubscribe = onWorldStatus(show);
  show(worldStatus());
  capTimer = window.setTimeout(play, Math.max(0, CURTAIN_CAP - elapsed));
}

/**
 * Camera part of the intro, for the 3D flight. When the descent should play (motion allowed, page still at its top,
 * no user input yet, world ready inside the window) it sets `target.lift = 1` and returns the function that starts
 * the descent (as soon as the load curtain starts to lift, if it is still up); otherwise it returns null and the camera
 * starts on the stop pose.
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
