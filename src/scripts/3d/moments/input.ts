/**
 * Reactive input for the 3D scene, owned by `world.ts` and read once per frame by the stops and moments.
 *
 *  - pointer: mouse / pen only. A touch drag is a scroll, so it never steers the scene
 *  - tilt: `deviceorientation`, where the browser sends it without a permission prompt (Android). iOS only sends it
 *    after a permission gesture, which this decorative effect never asks for, so tilt simply stays at rest there
 *  - scroll: measured from `scrollY` once per frame, so it follows whatever drives the page (native scroll, GSAP)
 *
 * Every listener is passive and `update` allocates nothing. With reduced motion all outputs rest at 0.
 * `active` is true while new input waits for the next `update` or a smoothed output is still moving: the stage's
 * on-demand quality rung keeps drawing for it.
 */

/** A 2D value in canvas NDC (−1..1, +y up). */
export interface Ndc {
  x: number;
  y: number;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const ease = (dt: number, rate: number) => 1 - Math.exp(-dt * rate);

export class SceneInput {
  /** Latest cursor position (fine pointers), unsmoothed. */
  readonly pointer: Ndc = { x: 0, y: 0 };
  /** Smoothed steering direction: the cursor on fine pointers, the device tilt on touch screens. */
  readonly look: Ndc = { x: 0, y: 0 };
  /** 0..1, eased: how much `look` should steer (a cursor over the page, or tilt events arriving). */
  steer = 0;
  /** 0..1, eased: a fine pointer is over the page (pointer-only effects, such as the serpent's tongue flick). */
  presence = 0;
  /** Signed scroll speed in viewport heights per second, smoothed (+ = scrolling down the page). */
  scroll = 0;
  /** 0..1 envelope of the scroll speed: fast attack, slow release. */
  energy = 0;
  /** Scroll distance travelled since the scene started, in viewport heights (a phase for scroll-driven drifts). */
  travel = 0;

  private hasPointer = false;
  private tiltActive = false;
  /** Pointer / tilt events arrived since the last `update`. */
  private fresh = false;
  /** Some smoothed output was still moving at the last `update`. */
  private easing = false;
  private readonly tilt: Ndc = { x: 0, y: 0 };
  private tiltBase: { beta: number; gamma: number } | null = null;
  private lastY: number | null = null;
  private rect = { left: 0, top: 0, width: 1, height: 1 };
  private readonly cleanups: Array<() => void> = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.listen(window, 'pointermove', this.onPointer);
    this.listen(window, 'pointerdown', this.onPointer);
    this.listen(document.documentElement, 'mouseleave', this.onLeave);
    this.listen(window, 'blur', this.onLeave);
    if (matchMedia('(pointer: coarse)').matches) this.listen(window, 'deviceorientation', this.onTilt);
    this.measure();
  }

  private listen(target: EventTarget, type: string, fn: (event: never) => void): void {
    const listener = fn as unknown as EventListener;
    target.addEventListener(type, listener, { passive: true });
    this.cleanups.push(() => target.removeEventListener(type, listener));
  }

  /** New input is waiting, or the smoothed outputs have not come to rest yet. */
  get active(): boolean {
    return this.fresh || this.easing;
  }

  /** The canvas box (it is fixed, so this only changes on resize). */
  measure(): void {
    const r = this.canvas.getBoundingClientRect();
    this.rect = { left: r.left, top: r.top, width: Math.max(1, r.width), height: Math.max(1, r.height) };
  }

  private onPointer = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') return;
    this.hasPointer = true;
    this.fresh = true;
    this.pointer.x = clamp(((event.clientX - this.rect.left) / this.rect.width) * 2 - 1, -1, 1);
    this.pointer.y = clamp(1 - ((event.clientY - this.rect.top) / this.rect.height) * 2, -1, 1);
  };

  private onLeave = (): void => {
    this.hasPointer = false;
    this.fresh = true;
  };

  /** Tilt relative to a slowly adapting neutral pose, so it works however the phone is held. */
  private onTilt = (event: DeviceOrientationEvent): void => {
    if (event.beta === null || event.gamma === null) return;
    if (!this.tiltBase) this.tiltBase = { beta: event.beta, gamma: event.gamma };
    const base = this.tiltBase;
    base.beta += (event.beta - base.beta) * 0.01;
    base.gamma += (event.gamma - base.gamma) * 0.01;
    const x = clamp((event.gamma - base.gamma) / 18, -1, 1);
    const y = clamp(-(event.beta - base.beta) / 18, -1, 1);
    // a phone at rest still streams orientation events: only a real turn counts as new input
    if (!this.tiltActive || Math.abs(x - this.tilt.x) + Math.abs(y - this.tilt.y) > 0.01) this.fresh = true;
    this.tilt.x = x;
    this.tilt.y = y;
    this.tiltActive = true;
  };

  /** Advances the smoothing. Reduced motion keeps every output at rest; `dt = 0` (a forced redraw) changes nothing. */
  update(dt: number, reduced: boolean): void {
    const y = window.scrollY;
    const moved = this.lastY === null ? 0 : (y - this.lastY) / Math.max(1, window.innerHeight);
    this.lastY = y;
    if (reduced) {
      this.look.x = this.look.y = 0;
      this.steer = this.presence = this.scroll = this.energy = 0;
      this.fresh = this.easing = false;
      return;
    }
    if (dt <= 0) return;
    this.fresh = false;
    this.travel += moved;
    const speed = clamp(moved / Math.max(dt, 1 / 240), -8, 8);
    this.scroll += (speed - this.scroll) * ease(dt, 10);
    const target = Math.min(1, Math.abs(this.scroll) / 1.6);
    this.energy += (target - this.energy) * ease(dt, target > this.energy ? 9 : 1.6);

    const source = this.hasPointer ? this.pointer : this.tiltActive ? this.tilt : null;
    const k = ease(dt, 5);
    const lookX = source ? source.x : 0;
    const lookY = source ? source.y : 0;
    this.look.x += (lookX - this.look.x) * k;
    this.look.y += (lookY - this.look.y) * k;
    this.steer += ((source ? 1 : 0) - this.steer) * ease(dt, 2.5);
    this.presence += ((this.hasPointer ? 1 : 0) - this.presence) * ease(dt, 3);
    this.easing =
      Math.abs(lookX - this.look.x) + Math.abs(lookY - this.look.y) > 2e-3 ||
      Math.abs((source ? 1 : 0) - this.steer) > 2e-3 ||
      Math.abs((this.hasPointer ? 1 : 0) - this.presence) > 2e-3 ||
      this.energy > 2e-3 ||
      Math.abs(this.scroll) > 2e-3;
  }

  dispose(): void {
    this.cleanups.forEach((off) => off());
    this.cleanups.length = 0;
  }
}
