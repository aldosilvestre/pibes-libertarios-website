/**
 * Lightweight entry point of the 3D runtime. It is part of the normal page bundle,
 * so it must never import `three`: it only decides *whether* and *when* to load it.
 * The heavy part (renderer, loop, disposal) lives in `./stage`, loaded on demand.
 *
 *   mount3D(host, () => import('./hero-scene'), 'hero');
 *
 * Without WebGL (or JS) nothing happens and the static art inside `host` stays.
 */
import type { SceneFactory } from './stage';

export type Tier = 'high' | 'low';

export interface SceneModule {
  createScene: SceneFactory;
}

/** True when a WebGL context can be created (probed on a throwaway canvas). */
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

/** Resolves when `el` is within `margin` of the viewport (immediately without IntersectionObserver). */
function whenNearViewport(el: Element, margin = '400px'): Promise<void> {
  if (!('IntersectionObserver' in window)) return Promise.resolve();
  return new Promise((resolve) => {
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        resolve();
      },
      { rootMargin: `${margin} 0px` },
    );
    io.observe(el);
  });
}

/** Waits for browser idle time so the three.js download never competes with the first paint. */
function whenIdle(): Promise<void> {
  return new Promise((resolve) => {
    const go = () => ('requestIdleCallback' in window ? requestIdleCallback(() => resolve(), { timeout: 1500 }) : setTimeout(resolve, 200));
    if (document.readyState === 'complete') go();
    else addEventListener('load', go, { once: true });
  });
}

export async function mount3D(host: HTMLElement, loadScene: () => Promise<SceneModule>, name: string): Promise<void> {
  if (!hasWebGL()) return;
  await whenNearViewport(host);
  await whenIdle();
  try {
    const [{ Stage }, scene] = await Promise.all([import('./stage'), loadScene()]);
    await new Stage(host, scene.createScene, { name, tier: pickTier() }).start();
  } catch (error) {
    // The static art is still in place; just note why 3D is off.
    console.warn(`[3d:${name}] disabled, using static fallback`, error);
  }
}
