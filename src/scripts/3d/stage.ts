/**
 * The one persistent 3D stage of the page: a single fixed, full-viewport canvas behind every section,
 * one WebGL context, one scene. Loaded lazily by `./runtime`; `./world` only builds the scene objects.
 *
 *  - the canvas is added first thing in <body> and the page gets `.has-3d` after the first frame
 *    (CSS turns the section backgrounds into panels so the landscape shows through)
 *  - the context-loss fallback is registered before the scene is built, so a loss while it loads is handled too
 *  - the loop runs only while the tab is visible and the canvas is not fully covered by opaque sections
 *  - `prefers-reduced-motion`: no loop; static frames, redrawn only when the scene reports a new view
 *  - quality tier → pixel ratio, frame cap, post-processing (bloom, MSAA) and shadows
 *  - resize via ResizeObserver on the canvas, `dispose()` frees geometries, materials, textures and the context
 */
import {
  ACESFilmicToneMapping,
  HalfFloatType,
  Timer,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget,
  type Object3D,
  type PerspectiveCamera,
  type Scene,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { Tier } from './runtime';

export interface StageContext {
  tier: Tier;
  /** Live value: follows the OS setting while the page is open. */
  reduced: boolean;
  renderer: WebGLRenderer;
}

export interface SceneHandle {
  scene: Scene;
  camera: PerspectiveCamera;
  /**
   * Advance the scene. With `ctx.reduced` it is called with `dt = 0` on scroll and resize; returning `false`
   * then means "same view as before", so the stage skips the redraw.
   */
  update(time: number, dt: number): boolean | void;
  /** Canvas CSS size changed (the stage already resized the renderer). */
  resize(width: number, height: number, pixelRatio: number): void;
  /** Debug aid: the scene's flight controller (stop intervals, current state). */
  flight?: { holds: ReadonlyArray<readonly [number, number]> };
  /** Bloom strength for the frame about to be drawn (high tier only). */
  bloom?(): number;
  /** The stage lowered the quality (1: no post-processing, 2: also no shadows). */
  degrade?(level: number): void;
  /** Release what the scene registered outside the scene graph (listeners, URLs). */
  dispose?(): void;
}

export type SceneFactory = (ctx: StageContext) => Promise<SceneHandle> | SceneHandle;

interface StageOptions {
  name: string;
  tier: Tier;
  /** Selector of the opaque section that, once it reaches the top of the viewport, hides the canvas for good. */
  coverSelector?: string;
}

/** Pixel-ratio ceiling and frame cap per quality tier. */
const TIERS = {
  high: { maxDpr: 1.5, fps: 0 },
  low: { maxDpr: 1.25, fps: 30 },
} as const;

/** Fixed time used for the static (reduced motion) frame. */
export const STATIC_TIME = 1.2;

type Debug = Record<
  string,
  { renderer: WebGLRenderer; tier: Tier; isLooping(): boolean; frames(): number; handle(): SceneHandle | undefined; renderNow(): void }
>;
const debugRegistry = () => ((window as unknown as { __pl3d?: Debug }).__pl3d ??= {});

export class Stage {
  private readonly ctx: StageContext;
  private readonly canvas = document.createElement('canvas');
  private readonly timer = new Timer();
  private readonly motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly cleanups: Array<() => void> = [];
  private handle?: SceneHandle;
  private composer?: EffectComposer;
  private bloomPass?: UnrealBloomPass;
  private covered = false;
  private looping = false;
  private disposed = false;
  private level = 0;
  private dprCap: number;
  private slowFrames = 0;
  private sinceRender = 0;
  private frames = 0;
  private width = 0;
  private height = 0;
  private pixelRatio = 1;
  private scrollQueued = false;

  constructor(private readonly opts: StageOptions) {
    this.dprCap = TIERS[opts.tier].maxDpr;
    this.canvas.className = 'stage-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    // The context is created here, opaque (`alpha: false`): three always asks for an alpha context otherwise, and a
    // full-screen canvas that is never see-through composites faster (and avoids a compositing glitch seen in
    // headless Chromium with an alpha canvas under a sticky header). No MSAA on the canvas: the high tier
    // antialiases inside the composer's render target, the low tier trades it for fill rate.
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: true,
      stencil: false,
      powerPreference: opts.tier === 'high' ? 'high-performance' : 'default',
    });
    if (!gl) throw new Error('WebGL 2 context unavailable');
    const renderer = new WebGLRenderer({ canvas: this.canvas, context: gl });
    renderer.toneMapping = ACESFilmicToneMapping;
    this.ctx = { tier: opts.tier, reduced: this.motionQuery.matches, renderer };
  }

  /** Builds the scene and shows the canvas; on any failure everything is released and the error rethrown. */
  async start(factory: SceneFactory): Promise<void> {
    try {
      await this.init(factory);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  private listen(target: EventTarget, type: string, fn: EventListener, options?: AddEventListenerOptions): void {
    target.addEventListener(type, fn, options);
    this.cleanups.push(() => target.removeEventListener(type, fn));
  }

  private async init(factory: SceneFactory): Promise<void> {
    const { canvas, ctx } = this;
    this.timer.connect(document); // freezes the delta while the tab is hidden
    document.body.prepend(canvas);

    // Registered before the (async) scene build: a context lost while the world is still loading must not leave a
    // half-built stage behind. `start()` sees `disposed` once the factory resolves and releases what it returned.
    this.listen(canvas, 'webglcontextlost', (event) => {
      event.preventDefault();
      this.dispose(true); // back to the static page
    });

    this.measure();
    this.handle = await factory(ctx);
    if (this.disposed) return this.releaseScene();
    this.setupComposer();
    this.handle.resize(this.width, this.height, this.pixelRatio);

    const resizeObserver = new ResizeObserver(() => this.resize());
    resizeObserver.observe(canvas);
    this.cleanups.push(() => resizeObserver.disconnect());
    this.listen(document, 'visibilitychange', () => this.sync());
    this.listen(this.motionQuery, 'change', () => {
      ctx.reduced = this.motionQuery.matches;
      this.sync();
    });
    this.listen(window, 'scroll', () => this.onScroll(), { passive: true });
    this.onScroll(false);

    // Build the shader programs now so the first frames of the flight do not hitch (async where the driver can compile in parallel).
    if (ctx.renderer.extensions.has('KHR_parallel_shader_compile')) await ctx.renderer.compileAsync(this.handle.scene, this.handle.camera);
    else ctx.renderer.compile(this.handle.scene, this.handle.camera);
    if (this.disposed) return;
    this.renderFrame(0, STATIC_TIME);
    document.documentElement.classList.add('has-3d');
    debugRegistry()[this.opts.name] = {
      renderer: ctx.renderer,
      tier: ctx.tier,
      isLooping: () => this.looping,
      frames: () => this.frames,
      handle: () => this.handle,
      renderNow: () => this.renderFrame(0, this.timer.getElapsed() || STATIC_TIME, true),
    };
    this.sync();
  }

  /** High tier: HDR render target with MSAA → bloom → tone mapping. Low tier renders straight to the canvas. */
  private setupComposer(): void {
    const { handle, ctx } = this;
    if (!handle || ctx.tier !== 'high') return;
    const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 });
    const composer = new EffectComposer(ctx.renderer, target);
    composer.addPass(new RenderPass(handle.scene, handle.camera));
    this.bloomPass = new UnrealBloomPass(new Vector2(256, 256), 0.4, 0.6, 1);
    composer.addPass(this.bloomPass);
    composer.addPass(new OutputPass());
    this.composer = composer;
    this.applySize();
  }

  /** The loop runs while the tab is visible and the canvas is not hidden by opaque sections; never with reduced motion. */
  private sync(): void {
    if (this.disposed) return;
    const run = !document.hidden && !this.covered && !this.ctx.reduced;
    if (run && !this.looping) {
      this.looping = true;
      this.timer.update(); // restart the delta so the time spent paused is not replayed
      this.ctx.renderer.setAnimationLoop(() => this.tick());
    } else if (!run && this.looping) {
      this.looping = false;
      this.ctx.renderer.setAnimationLoop(null);
    }
    if (!this.looping && !this.covered && this.ctx.reduced) this.renderFrame(0);
  }

  private onScroll(sync = true): void {
    const cover = this.opts.coverSelector ? document.querySelector(this.opts.coverSelector) : null;
    const covered = !!cover && cover.getBoundingClientRect().top <= 0;
    if (covered !== this.covered) {
      this.covered = covered;
      if (sync) this.sync();
    }
    if (sync && this.ctx.reduced && !this.looping && !this.scrollQueued) {
      this.scrollQueued = true;
      requestAnimationFrame(() => {
        this.scrollQueued = false;
        if (!this.covered) this.renderFrame(0);
      });
    }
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

  private renderFrame(dt: number, time = STATIC_TIME, force = false): void {
    const { handle, ctx } = this;
    if (!handle || this.disposed) return;
    const changed = handle.update(ctx.reduced ? STATIC_TIME : time, ctx.reduced ? 0 : dt);
    if (ctx.reduced && changed === false && !force) return;
    if (this.composer && this.level < 1) {
      if (this.bloomPass) this.bloomPass.strength = handle.bloom?.() ?? 0.4;
      this.composer.render(dt);
    } else {
      ctx.renderer.render(handle.scene, handle.camera);
    }
    this.frames++;
  }

  /** Sustained slow frames (> 34 ms for ~2 s) lower the pixel ratio one step, then drop post-processing and shadows. */
  private adapt(dt: number): void {
    this.slowFrames = dt > 0.034 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 2);
    if (this.slowFrames <= 60) return;
    this.slowFrames = 0;
    if (this.dprCap > 1) {
      this.dprCap = Math.max(1, this.dprCap - 0.5);
      this.resize();
    } else if (this.level < 2) {
      this.level++;
      this.handle?.degrade?.(this.level);
    }
  }

  private measure(): void {
    this.width = Math.max(1, Math.round(this.canvas.clientWidth));
    this.height = Math.max(1, Math.round(this.canvas.clientHeight));
    this.pixelRatio = Math.min(devicePixelRatio || 1, this.dprCap);
    this.applySize();
  }

  private applySize(): void {
    this.ctx.renderer.setPixelRatio(this.pixelRatio);
    this.ctx.renderer.setSize(this.width, this.height, false);
    if (this.composer) {
      this.composer.setPixelRatio(this.pixelRatio);
      this.composer.setSize(this.width, this.height);
    }
  }

  private resize(): void {
    if (this.disposed || !this.handle) return;
    this.measure();
    this.handle.resize(this.width, this.height, this.pixelRatio);
    if (!this.covered) this.renderFrame(0, this.timer.getElapsed() || STATIC_TIME); // no blank frame while resizing
  }

  /** `contextLost`: the GPU context is already gone, so there is nothing left to force-release. */
  dispose(contextLost = false): void {
    if (this.disposed) return;
    this.disposed = true;
    this.looping = false;
    this.ctx.renderer.setAnimationLoop(null);
    this.cleanups.forEach((off) => off());
    this.timer.dispose();
    this.releaseScene();
    this.composer?.dispose();
    this.ctx.renderer.dispose();
    if (!contextLost) this.ctx.renderer.forceContextLoss();
    this.canvas.remove();
    document.documentElement.classList.remove('has-3d');
    delete debugRegistry()[this.opts.name];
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
  (object as unknown as { dispose?: () => void }).dispose?.(); // InstancedMesh frees its instance buffers
}
