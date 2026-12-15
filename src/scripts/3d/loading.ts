/**
 * Loading state of the 3D world (odd/tasks/mobile-polish.md S1, S1b), shared by the runtime that builds it
 * (`./runtime`, `./stage`, `./world`) and the page that shows it: the hero's loading state (src/components/Hero.astro)
 * and the load curtain (src/scripts/motion/intro.ts), which no longer waits for it (odd/tasks/load-time.md S2) but
 * uncovers a world that mounts under it at once. Part of the normal page bundle: it never imports three.js.
 *
 *  - phase: 'idle' (not decided yet), 'loading' (WebGL is there and the world is on its way), 'ready' (mounted, the
 *    page has `.has-3d`), 'off' (no WebGL, a failure, a lost context or a stalled build: the static page)
 *  - progress 0..1: the real build steps (runtime, stage and world); it only ever grows
 *  - `<html>` has `.world-on` while the world is loading or mounted: the hero then shows its loading state instead of
 *    the painted plaza (src/styles/world.css), so the page never shows a picture that the 3D one replaces moments later.
 *    The inline script in BaseLayout sets it before the first paint when the browser has WebGL 2 at all, and drops it
 *    again at DOMContentLoaded (the page's module scripts have all run by then) or after 3 s (a module script still on
 *    its way holds DOMContentLoaded back), unless the runtime claimed it (`__plIntro.world`) by then: a page whose
 *    scripts never run (or never arrive) keeps the painted plaza; a runtime that arrives later takes it over again
 *  - `pageFonts`: the page's own font families, which the curtain waits for and the world's downloads let go first
 */
export type WorldPhase = 'idle' | 'loading' | 'ready' | 'off';

export interface WorldStatus {
  readonly phase: WorldPhase;
  readonly progress: number;
}

/** Shared with the inline script in BaseLayout (which creates it) and src/scripts/motion/intro.ts. */
export interface BootState {
  /** `performance.now()` when the inline script ran (the curtain, when shown, appeared then). */
  t0: number;
  /** Set once the intro module drives the curtain; the inline fail-safe then leaves the curtain alone. */
  owned: boolean;
  /** Set once the runtime has decided about the world; the inline fail-safe then leaves `.world-on` alone. */
  world: boolean;
}

/** The page's font families (src/styles/fonts.css), both used on the first screen (hero headline and copy). */
const PAGE_FONTS = ['700 1em Montserrat', '400 1em "Montserrat Text"'];

/**
 * Resolves once the page's own fonts are loaded (or failed), `cap` ms from now at the latest. Asks for them by name, so
 * it does not depend on a layout having requested them yet (`document.fonts.ready` alone could resolve too early).
 */
export function pageFonts(cap: number): Promise<void> {
  const fonts = document.fonts
    ? Promise.all(PAGE_FONTS.map((font) => document.fonts.load(font).catch(() => undefined)))
    : Promise.resolve();
  return Promise.race([fonts.then(() => undefined), new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, cap)))]);
}

declare global {
  interface Window {
    __plIntro?: BootState;
  }
}

const status: { phase: WorldPhase; progress: number } = { phase: 'idle', progress: 0 };
const listeners = new Set<(status: WorldStatus) => void>();

const emit = () => {
  for (const listener of [...listeners]) listener(status);
};

export const worldStatus = (): WorldStatus => status;

/** Calls `listener` on every change of phase or progress; returns the unsubscribe function. */
export function onWorldStatus(listener: (status: WorldStatus) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** One more build step is done: `value` is the share of the whole load done so far (0..1). */
export function worldProgress(value: number): void {
  if (status.phase !== 'loading') return;
  const progress = Math.min(1, Math.max(status.progress, value));
  if (progress === status.progress) return;
  status.progress = progress;
  emit();
}

/**
 * Applies a change of the hero's look at once, without the wipe transitions of world.css (behind the curtain, or the
 * swap back to the painted plaza after a failure while loading). Must run in the same task as the class change it
 * covers, before the browser computes styles.
 */
export function withoutHeroWipe(change: () => void): void {
  const html = document.documentElement;
  html.classList.add('world-cut');
  change();
  const plaza = document.querySelector('.hero-plaza');
  if (plaza) void getComputedStyle(plaza).clipPath; // computes the new state with the transitions off
  const load = document.querySelector('.hero-load');
  if (load) void getComputedStyle(load).clipPath;
  html.classList.remove('world-cut');
}

export function setWorldPhase(phase: Exclude<WorldPhase, 'idle'>): void {
  if (phase === status.phase) return;
  const html = document.documentElement;
  if (phase === 'off') {
    // Mounted (a lost context): the painted plaza wipes back in as `.has-3d` goes (world.css). Still loading: the
    // loading state swaps for the plaza at once.
    if (html.classList.contains('has-3d')) html.classList.remove('world-on');
    else withoutHeroWipe(() => html.classList.remove('world-on'));
  } else {
    html.classList.add('world-on');
  }
  if (window.__plIntro) window.__plIntro.world = true;
  if (phase === 'ready') status.progress = 1;
  status.phase = phase;
  emit();
}
