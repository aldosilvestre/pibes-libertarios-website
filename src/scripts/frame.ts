/**
 * Shared scroll-driven animation loop. Every section registers a callback with
 * `onFrame`; all of them run in a single requestAnimationFrame loop, reading the
 * scroll position once per frame (as the original artboard script did).
 */
export const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Same breakpoint as the CSS dropdown menu / compact layout. */
export const compact = matchMedia('(max-width: 900px)');

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));

/** 0 when `el` reaches the top of the viewport, 1 when its bottom reaches the viewport bottom. */
export const sectionProgress = (el: Element) => {
  const r = el.getBoundingClientRect();
  return clamp(-r.top / (r.height - innerHeight));
};

export interface Frame {
  /** Current scroll position. */
  y: number;
  /** Viewport height. */
  vh: number;
  /** Smoothed scroll velocity (px per frame). */
  vel: number;
}

type FrameCallback = (frame: Frame) => void;

const callbacks: FrameCallback[] = [];
let running = false;
let lastY = 0;
let vel = 0;

function tick() {
  const y = scrollY;
  vel += (y - lastY - vel) * 0.15;
  lastY = y;
  const frame: Frame = { y, vh: innerHeight, vel };
  for (const cb of callbacks) cb(frame);
  requestAnimationFrame(tick);
}

/**
 * Runs `cb` on every animation frame. Motion callbacks are skipped entirely when
 * the user prefers reduced motion, unless `always` is set (e.g. the progress bar).
 */
export function onFrame(cb: FrameCallback, { always = false } = {}) {
  if (reduceMotion && !always) return;
  callbacks.push(cb);
  if (!running) {
    running = true;
    lastY = scrollY;
    requestAnimationFrame(tick);
  }
}
