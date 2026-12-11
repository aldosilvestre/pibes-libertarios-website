/**
 * Lightweight entry point of the 3D runtime. It is part of the normal page bundle, so it must never import
 * `three`: it only decides *whether* and *when* to load it. The heavy part (renderer, loop, post-processing,
 * disposal) lives in `./stage` and the scene in `./world`, both loaded on demand.
 *
 * Without WebGL (or JS) nothing happens and the page stays exactly as the static design.
 *
 * The build starts as soon as the page has loaded and the browser is idle, also while the load curtain is up: the
 * curtain is the world's loading screen (odd/tasks/mobile-polish.md S1b) and shows its real progress, reported here,
 * by `./stage` and by `./world` through `./loading`. A build that makes no progress for `STALL` ms is given up on
 * (phase 'off': the curtain leaves and the painted plaza shows); if it still mounts later, the 3D plaza takes over.
 */
import { onWorldStatus, setWorldPhase, worldProgress } from './loading';

export type Tier = 'high' | 'low';

/** Share of the whole load done after each step of the runtime (the stage and the world report the rest). */
const LOAD_STEPS = {
  /** WebGL is there: waiting for the page's own load and an idle moment. */
  start: 0.03,
  idle: 0.08,
  /** three.js and the scene code downloaded and parsed: the first of the two chunks, then both. */
  chunk: 0.15,
  chunks: 0.22,
} as const;
/** A build that makes no progress for this long (ms) is given up on: the static page stays. */
const STALL = 20000;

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

/** Waits for browser idle time after the load event so the three.js download never competes with the first paint. */
function whenIdle(): Promise<void> {
  return new Promise((resolve) => {
    const go = () => ('requestIdleCallback' in window ? requestIdleCallback(() => resolve(), { timeout: 1500 }) : setTimeout(resolve, 200));
    if (document.readyState === 'complete') go();
    else addEventListener('load', go, { once: true });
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
  await whenIdle();
  worldProgress(LOAD_STEPS.idle);
  try {
    const arrived = <T>(module: T): T => (worldProgress(LOAD_STEPS.chunk), module);
    const [{ Stage }, { createWorld }] = await Promise.all([import('./stage').then(arrived), import('./world').then(arrived)]);
    worldProgress(LOAD_STEPS.chunks);
    await new Stage({ name: 'world', tier: pickTier(), coverSelector: '.support' }).start(createWorld);
  } catch (error) {
    // The static page is still in place; just note why 3D is off.
    setWorldPhase('off');
    console.warn('[3d] disabled, using the static page', error);
  } finally {
    stopWatch();
  }
}
