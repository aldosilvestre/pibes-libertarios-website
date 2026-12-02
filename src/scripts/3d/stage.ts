/**
 * Shared 3D stage: one WebGL renderer per host element plus everything the pages
 * need around it. Loaded lazily by `./runtime`; scenes only build their own objects.
 *
 *  - canvas is added inside `host` and `host` gets `.is-3d` after the first frame
 *    (CSS uses it to hide the static fallback)
 *  - render loop runs only while the host is on screen and the tab is visible
 *  - `prefers-reduced-motion` → one static frame, redrawn on resize
 *  - quality tier → pixel ratio, antialiasing and frame cap (scenes also read `tier`)
 *  - resize via ResizeObserver, context loss → back to the static fallback
 *  - `dispose()` frees every geometry, material and texture of the scene and the context
 */
import { Timer, WebGLRenderer, type Object3D, type PerspectiveCamera, type Scene } from 'three';
import type { Tier } from './runtime';

export interface StageContext {
  host: HTMLElement;
  tier: Tier;
  /** Live value: follows the OS setting while the page is open. */
  reduced: boolean;
  renderer: WebGLRenderer;
}

export interface SceneHandle {
  scene: Scene;
  camera: PerspectiveCamera;
  /** Advance animation. With `ctx.reduced` it is called once, with `dt = 0`. */
  update(time: number, dt: number): void;
  /** Canvas CSS size changed (the stage already resized the renderer). */
  resize(width: number, height: number): void;
  /** Release what the scene registered outside the scene graph (listeners, URLs). */
  dispose?(): void;
}

export type SceneFactory = (ctx: StageContext) => Promise<SceneHandle> | SceneHandle;

interface StageOptions {
  name: string;
  tier: Tier;
}

/** Pixel-ratio ceiling and frame cap per quality tier. */
const TIERS = {
  high: { maxDpr: 2, fps: 0 },
  low: { maxDpr: 1.25, fps: 30 },
} as const;

/** Fixed time used for the static (reduced motion) frame. */
export const STATIC_TIME = 1.2;

export class Stage {
  private readonly ctx: StageContext;
  private readonly canvas = document.createElement('canvas');
  private readonly timer = new Timer();
  private readonly motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly observers: Array<() => void> = [];
  private handle?: SceneHandle;
  private onScreen = true;
  private looping = false;
  private disposed = false;
  private dprCap: number;
  private slowFrames = 0;
  private sinceRender = 0;
  private width = 0;
  private height = 0;

  constructor(
    private readonly host: HTMLElement,
    private readonly factory: SceneFactory,
    private readonly opts: StageOptions,
  ) {
    this.dprCap = TIERS[opts.tier].maxDpr;
    this.canvas.className = 'stage-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    const renderer = new WebGLRenderer({
      canvas: this.canvas,
      antialias: opts.tier === 'high',
      alpha: true,
      powerPreference: opts.tier === 'high' ? 'high-performance' : 'default',
    });
    renderer.setClearColor(0x000000, 0);
    this.ctx = { host, tier: opts.tier, reduced: this.motionQuery.matches, renderer };
  }

  /** Builds the scene and shows the canvas; on any failure everything is released and the error rethrown. */
  async start(): Promise<void> {
    try {
      await this.init();
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  private async init(): Promise<void> {
    const { host, canvas, ctx } = this;
    this.timer.connect(document); // freezes the delta while the tab is hidden
    host.prepend(canvas);
    this.measure();

    this.handle = await this.factory(ctx);
    if (this.disposed) return this.releaseScene();
    this.handle.resize(this.width, this.height);

    const listen = (target: EventTarget, type: string, fn: EventListener) => {
      target.addEventListener(type, fn);
      this.observers.push(() => target.removeEventListener(type, fn));
    };
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(host);
    this.observers.push(() => ro.disconnect());
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(([entry]) => {
        this.onScreen = entry.isIntersecting;
        this.sync();
      });
      io.observe(host);
      this.observers.push(() => io.disconnect());
    }
    listen(document, 'visibilitychange', () => this.sync());
    listen(this.motionQuery, 'change', () => {
      ctx.reduced = this.motionQuery.matches;
      this.sync();
    });
    listen(canvas, 'webglcontextlost', (e) => {
      e.preventDefault();
      this.dispose(true); // fall back to the static art
    });

    this.renderFrame(0, 0); // first frame before revealing the canvas: no flash of empty art
    host.classList.add('is-3d');
    host.dataset.stage = 'on';
    ((window as unknown as { __pl3d?: Record<string, unknown> }).__pl3d ??= {})[this.opts.name] = {
      renderer: ctx.renderer,
      tier: ctx.tier,
      isLooping: () => this.looping,
    };
    this.sync();
  }

  /** Starts or stops the loop depending on visibility and reduced motion. */
  private sync(): void {
    if (this.disposed) return;
    const run = this.onScreen && !document.hidden && !this.ctx.reduced;
    if (run && !this.looping) {
      this.looping = true;
      this.timer.update(); // restart the delta so the time spent paused is not replayed
      this.ctx.renderer.setAnimationLoop(() => this.tick());
    } else if (!run && this.looping) {
      this.looping = false;
      this.ctx.renderer.setAnimationLoop(null);
    }
    if (!this.looping && this.onScreen && this.ctx.reduced) this.renderFrame(0); // static frame
  }

  private tick(): void {
    this.timer.update();
    const dt = this.timer.getDelta();
    const fps = TIERS[this.opts.tier].fps;
    this.sinceRender += dt;
    if (fps && this.sinceRender < 1 / fps - 0.004) return;
    this.renderFrame(this.sinceRender, this.timer.getElapsed());
    this.sinceRender = 0;
    this.adapt(dt);
  }

  private renderFrame(dt: number, time = STATIC_TIME): void {
    const { handle, ctx } = this;
    if (!handle || this.disposed) return;
    handle.update(ctx.reduced ? STATIC_TIME : time, ctx.reduced ? 0 : dt);
    ctx.renderer.render(handle.scene, handle.camera);
  }

  /** Sustained slow frames (> 34 ms for ~2 s) lower the pixel ratio one step, down to 1. */
  private adapt(dt: number): void {
    this.slowFrames = dt > 0.034 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 2);
    if (this.slowFrames > 60 && this.dprCap > 1) {
      this.slowFrames = 0;
      this.dprCap = Math.max(1, this.dprCap - 0.5);
      this.resize();
    }
  }

  private measure(): void {
    this.width = Math.max(1, Math.round(this.host.clientWidth));
    this.height = Math.max(1, Math.round(this.host.clientHeight));
    this.ctx.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, this.dprCap));
    this.ctx.renderer.setSize(this.width, this.height, false);
  }

  private resize(): void {
    if (this.disposed || !this.handle) return;
    this.measure();
    this.handle.resize(this.width, this.height);
    this.renderFrame(0, this.timer.getElapsed() || STATIC_TIME); // no blank frame while resizing
  }

  /** `contextLost`: the GPU context is already gone, so there is nothing left to force-release. */
  dispose(contextLost = false): void {
    if (this.disposed) return;
    this.disposed = true;
    this.looping = false;
    this.ctx.renderer.setAnimationLoop(null);
    this.observers.forEach((off) => off());
    this.timer.dispose();
    this.releaseScene();
    this.ctx.renderer.dispose();
    if (!contextLost) this.ctx.renderer.forceContextLoss();
    this.canvas.remove();
    this.host.classList.remove('is-3d');
    delete this.host.dataset.stage;
    delete (window as unknown as { __pl3d?: Record<string, unknown> }).__pl3d?.[this.opts.name];
  }

  private releaseScene(): void {
    this.handle?.dispose?.();
    this.handle?.scene.traverse(disposeObject);
    this.handle = undefined;
  }
}

/** Frees the GPU resources owned by one object (geometry, material and its textures). */
export function disposeObject(object: Object3D): void {
  const mesh = object as Object3D & { geometry?: { dispose(): void }; material?: unknown };
  mesh.geometry?.dispose();
  const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
  for (const material of materials as Array<Record<string, unknown> & { dispose(): void }>) {
    for (const value of Object.values(material)) {
      if (value && (value as { isTexture?: boolean }).isTexture) (value as { dispose(): void }).dispose();
    }
    if (material.uniforms) {
      for (const u of Object.values(material.uniforms as Record<string, { value?: { isTexture?: boolean; dispose?: () => void } }>)) {
        if (u.value?.isTexture) u.value.dispose?.();
      }
    }
    material.dispose();
  }
}
