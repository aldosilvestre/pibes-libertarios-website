/**
 * Lightweight entry point of the 3D runtime. It is part of the normal page bundle, so it must never import
 * `three`: it only decides *whether* and *when* to load it. The heavy part (renderer, loop, post-processing,
 * disposal) lives in `./stage` and the scene in `./world`, both loaded on demand.
 *
 * Without WebGL (or JS) nothing happens and the page stays exactly as the static design.
 */
export type Tier = 'high' | 'low';

/** True when a WebGL 2 context can be created (probed on a throwaway canvas). */
export function hasWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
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

/**
 * Resolves once the load intro (src/scripts/motion/intro.ts) has played, so the heavy scene build never janks its
 * animation. Never waits long: the intro is capped, and without its script the curtain is gone by itself.
 */
function afterIntro(): Promise<void> {
  return new Promise((resolve) => {
    if (!document.querySelector('.intro-curtain:not([hidden])')) return resolve();
    document.addEventListener('pl:intro-done', () => resolve(), { once: true });
    setTimeout(resolve, 2500);
  });
}

/** Mounts the persistent landscape behind the page. Safe to call once per page. */
export async function mountWorld(): Promise<void> {
  if (!hasWebGL()) return;
  await afterIntro();
  await whenIdle();
  try {
    const [{ Stage }, { createWorld }] = await Promise.all([import('./stage'), import('./world')]);
    await new Stage({ name: 'world', tier: pickTier(), coverSelector: '.support' }).start(createWorld);
  } catch (error) {
    // The static page is still in place; just note why 3D is off.
    console.warn('[3d] disabled, using the static page', error);
  }
}
