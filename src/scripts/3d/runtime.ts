/**
 * Lightweight entry point of the 3D runtime. It is part of the normal page bundle, so it must never import
 * `three`: it only decides *whether* and *when* to load it. The heavy part (renderer, loop, post-processing,
 * disposal) lives in `./stage` and the scene in `./world`, both loaded on demand.
 *
 * Without WebGL (or JS) nothing happens and the page stays exactly as the static design.
 *
 * Start (odd/tasks/load-time.md S4): not after the `load` event plus idle time any more (`load` also waits for every
 * image of the page), but as soon as the page itself is shown: the document parsed, its fonts in (the first screen
 * needs them, the world's downloads must not compete with them) and a frame painted. Then three.js and the scene code
 * download at once: the dynamic imports below go through Vite's preload helper, which adds a `<link rel=modulepreload>`
 * for every chunk they need (three.js core, stage, world) at that moment, so they all download in parallel. The hero's
 * images, which the city reuses, download alongside. The build's main-thread work waits for the load curtain's short
 * exit (at most `CURTAIN_WAIT`), so its long steps never stall that animation.
 *
 * Its real progress, reported here, by `./stage` and by `./world` through `./loading`, shows in the hero's loading
 * state. A build that makes no progress for `STALL` ms is given up on (phase 'off': the painted plaza shows); if it
 * still mounts later, the 3D plaza takes over.
 */
import { onWorldStatus, pageFonts, setWorldPhase, worldProgress } from './loading';

export type Tier = 'high' | 'low';

/** Share of the whole load done after each step of the runtime (the stage and the world report the rest). */
const LOAD_STEPS = {
  /** WebGL is there: waiting for the page itself to be shown. */
  start: 0.03,
  /** The page is shown: the downloads start. */
  shown: 0.08,
  /** three.js and the scene code downloaded and parsed: the first of the two chunks, then both. */
  chunk: 0.15,
  chunks: 0.22,
} as const;
/** A build that makes no progress for this long (ms) is given up on: the static page stays. */
const STALL = 20000;
/** The page's fonts hold the world's downloads back this long (ms) at most. */
const FONT_WAIT = 1500;
/** The load curtain's exit holds the world's build back this long (ms) at most. */
const CURTAIN_WAIT = 2500;

let webgl: boolean | undefined;

/** True when a WebGL 2 context can be created (probed once, on a throwaway canvas). */
export function hasWebGL(): boolean {
  if (webgl !== undefined) return webgl;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    webgl = !!gl;
  } catch {
    webgl = false;
  }
  return webgl;
}

/** Phones, tablets, touch-first devices and very low-memory machines get the cheaper tier. */
export function pickTier(): Tier {
  const coarse = matchMedia('(pointer: coarse)').matches || matchMedia('(max-width: 900px)').matches;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return coarse || (memory !== undefined && memory <= 2) ? 'low' : 'high';
}

/**
 * Resolves once the page itself is shown: the document parsed (module scripts like this one run after that), its fonts
 * loaded (at most `FONT_WAIT`) and a frame painted after that, so the three.js download never competes with them.
 */
function whenShown(): Promise<void> {
  const parsed =
    document.readyState === 'loading'
      ? new Promise<void>((resolve) => addEventListener('DOMContentLoaded', () => resolve(), { once: true }))
      : Promise.resolve();
  return parsed
    .then(() => pageFonts(FONT_WAIT))
    .then(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => setTimeout(resolve, 0)); // just after the next paint
          setTimeout(resolve, 250); // a hidden tab paints no frames
        }),
    );
}

/**
 * Resolves once the load curtain is gone (or when it was never shown), `CURTAIN_WAIT` ms from now at the latest: its
 * exit animates on the main thread, where the build's long steps would stall it.
 */
function whenCurtainGone(): Promise<void> {
  return new Promise((resolve) => {
    const curtain = document.querySelector<HTMLElement>('.intro-curtain');
    const parent = curtain?.parentNode;
    if (!curtain || !parent || curtain.hidden) return resolve();
    const done = () => {
      observer.disconnect();
      clearTimeout(timer);
      resolve();
    };
    const observer = new MutationObserver(() => {
      if (!curtain.isConnected) done();
    });
    observer.observe(parent, { childList: true });
    const timer = window.setTimeout(done, CURTAIN_WAIT);
  });
}

/** Gives the world up when its build stops making progress (a download or a step that never ends). */
function watchStall(): () => void {
  let timer = 0;
  const arm = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => setWorldPhase('off'), STALL);
  };
  const off = onWorldStatus(({ phase }) => (phase === 'loading' ? arm() : clearTimeout(timer)));
  arm();
  return () => {
    off();
    clearTimeout(timer);
  };
}

/** Mounts the persistent landscape behind the page. Safe to call once per page. */
export async function mountWorld(): Promise<void> {
  if (!hasWebGL()) {
    setWorldPhase('off');
    return;
  }
  setWorldPhase('loading');
  worldProgress(LOAD_STEPS.start);
  const stopWatch = watchStall();
  await whenShown();
  worldProgress(LOAD_STEPS.shown);
  try {
    const arrived = <T>(module: T): T => (worldProgress(LOAD_STEPS.chunk), module);
    const [{ Stage }, { createWorld }] = await Promise.all([import('./stage').then(arrived), import('./world').then(arrived)]);
    worldProgress(LOAD_STEPS.chunks);
    await whenCurtainGone();
    await new Stage({ name: 'world', tier: pickTier(), coverSelector: '.support' }).start(createWorld);
  } catch (error) {
    // The static page is still in place; just note why 3D is off.
    setWorldPhase('off');
    console.warn('[3d] disabled, using the static page', error);
  } finally {
    stopWatch();
  }
}
