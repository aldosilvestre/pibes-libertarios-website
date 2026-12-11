/**
 * The one persistent 3D stage of the page: a single fixed, full-viewport canvas behind every section,
 * one WebGL context, one scene. Loaded lazily by `./runtime`; `./world` only builds the scene objects.
 *
 *  - the canvas is added first thing in <body> and the page gets `.has-3d` after the first frame
 *    (CSS turns the section backgrounds into panels so the landscape shows through; ScrollTrigger is refreshed then);
 *    the build reports its progress and the mount / the fallback to `./loading` (the load curtain shows it)
 *  - the context-loss fallback is registered before the scene is built, so a loss while it loads is handled too
 *  - the loop runs on the GSAP ticker, after GSAP has updated the scroll scrub of the same frame, and only while the
 *    tab is visible and the canvas is not fully covered by opaque sections
 *  - `prefers-reduced-motion`: no loop; static frames, redrawn only when the scene reports a new view
 *  - quality tier → pixel ratio (with a pixel budget), frame cap, post-processing (bloom, MSAA) and shadows; then the
 *    measured interval between rendered frames walks a quality ladder down (and, with hysteresis, back up): pixel
 *    ratio, bloom, shadows, and last an even lower frame cap that draws only while the camera moves or the scene
 *    reports a reaction still easing (`SceneHandle.animating`), so idle loops rest but the scene still answers input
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
import { gsap, ScrollTrigger } from '../motion/gsap';
import { setWorldPhase, worldProgress } from './loading';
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
   * Advance the scene. With `ctx.reduced` it is called with `dt = 0` on scroll, resize and layout refresh; returning
   * `false` then means "same view as before", so the stage skips the redraw.
   */
  update(time: number, dt: number): boolean | void;
  /** Canvas CSS size changed (the stage already resized the renderer). */
  resize(width: number, height: number, pixelRatio: number): void;
  /** Debug aid: the scene's flight controller (stop intervals, scrubbed stop coordinate, timeline labels). */
  flight?: {
    holds: ReadonlyArray<readonly [number, number]>;
    cursor?: { readonly s: number };
    intro?: { readonly lift: number };
    /** Narrow layout: lens shift of the picture following the page (moves the view like the camera does). */
    lens?: { readonly shift: number };
    labels?(): Record<string, number>;
  };
  /** Bloom strength for the frame about to be drawn (high tier only). */
  bloom?(): number;
  /**
   * True while a reaction (to the pointer, the tilt or the scroll) is still easing or new input is waiting. The
   * on-demand rung draws for it; idle loops (flicker, drift, twinkle) do not count, so a scene at rest costs nothing.
   */
  animating?(): boolean;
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

/**
 * One rung of the quality ladder: pixel-ratio cap, post level (0 full, 1 no post-processing, 2 also no shadows) and
 * frame cap (0 = display rate; negative = on demand: at most |fps|, and only while the camera moves).
 */
type Step = readonly [dpr: number, level: number, fps: number];

/**
 * Per tier: pixel budget for the canvas (device pixels) and the quality ladder, best first. Phones start at a 1.25
 * pixel-ratio cap and 30 fps and can go down to 0.7, then to an even 20 fps (steadier than an irregular 24-30);
 * desktops drop pixel ratio first, then bloom, then shadows, then cap at 30 fps. The last rung of both draws only
 * while the scroll flight or the intro moves the camera, or while the scene still eases a reaction to input, so a
 * device that cannot keep up at all keeps the page itself responsive (the idle animation rests, like the
 * reduced-motion view, but the serpent still turns to the cursor).
 */
const TIERS: Record<Tier, { pixels: number; steps: readonly Step[] }> = {
  high: {
    pixels: 3.6e6,
    steps: [[1.5, 0, 0], [1.25, 0, 0], [1, 0, 0], [1, 1, 0], [1, 2, 0], [0.85, 2, 0], [0.85, 2, 30], [0.85, 2, -30]],
  },
  low: { pixels: 1.2e6, steps: [[1.25, 0, 30], [1, 0, 30], [0.85, 0, 30], [0.7, 0, 30], [0.7, 0, 20], [0.7, 0, -20]] },
};

/** Adaptive quality, all times in seconds of rendered frames. */
const ADAPT = {
  /**
   * After a start, resume, resize or quality change (shader compiles, reallocations) the next `settle` rendered frames
   * are ignored, or the next `settleTime` seconds, whichever ends first (a very slow device must not wait 24 frames).
   */
  settle: 24,
  settleTime: 0.75,
  /** Longest frame interval a sample counts for (a GC pause or a stall is one slow frame, not seconds of them). */
  maxSample: 0.5,
  /** Weight of a new frame interval in the moving average. */
  smoothing: 0.08,
  /** Average interval above target × slow counts as slow, below target × fast as headroom. */
  slow: 1.3,
  fast: 1.12,
  /** Sustained slow time before a step down, sustained headroom before a step back up. */
  degradeAfter: 1.5,
  upgradeAfter: 8,
  /** A step down this soon after a step up locks the ladder (no oscillation between two rungs). */
  relapse: 12,
} as const;

/** Fixed time used for the static (reduced motion) frame. */
export const STATIC_TIME = 1.2;

/** Share of the whole load done once the scene is built and once its shaders are compiled (see `./loading`). */
const LOAD_STEPS = { built: 0.9, compiled: 0.98 } as const;

interface Quality {
  step: number;
  pixelRatio: number;
  level: number;
  /** Frame cap of the current rung (0 = display rate, negative = on demand). */
  fps: number;
  /** Moving average of the interval between rendered frames (ms); 0 while settling. */
  frameMs: number;
  locked: boolean;
}

type Debug = Record<
  string,
  {
    renderer: WebGLRenderer;
    tier: Tier;
    isLooping(): boolean;
    frames(): number;
    handle(): SceneHandle | undefined;
    renderNow(): void;
    quality(): Quality;
    /** Debugging / verification: jump to a rung of the quality ladder (it may still adapt from there). */
    setStep(step: number): void;
  }
>;
const debugRegistry = () => ((window as unknown as { __pl3d?: Debug }).__pl3d ??= {});

export class Stage {
  private readonly ctx: StageContext;
  private readonly canvas = document.createElement('canvas');
  private readonly timer = new Timer();
  private readonly motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly cleanups: Array<() => void> = [];
  private readonly ladder: readonly Step[];
  /** Frame cap of the current rung (0 = display rate, negative = on demand) and the seconds per frame it aims for. */
  private fps: number;
  private target: number;
  private handle?: SceneHandle;
  private composer?: EffectComposer;
  private bloomPass?: UnrealBloomPass;
  private covered = false;
  private looping = false;
  private disposed = false;
  private sinceRender = 0;
  private frames = 0;
  private width = 0;
  private height = 0;
  private pixelRatio = 1;
  private scrollQueued = false;
  // adaptive quality
  private step = 0;
  private level = 0;
  /** Highest post level ever applied: shadows (2) cannot come back once dropped. */
  private floorLevel = 0;
  private dprCap: number;
  private settle: number = ADAPT.settle;
  private settleUntil = 0;
  private average = 0;
  private slowFor = 0;
  private fastFor = 0;
  private upgradedAt = -Infinity;
  private locked = false;
  /** On-demand rung: camera state of the last drawn frame, and whether the last tick drew nothing. */
  private drawnView = NaN;
  private idle = false;

  private readonly onTick = (): void => this.tick();
  private readonly onRefresh = (): void => this.onScroll();

  constructor(private readonly opts: StageOptions) {
    this.ladder = TIERS[opts.tier].steps;
    this.dprCap = this.ladder[0][0];
    this.fps = this.ladder[0][2];
    this.target = 1 / (Math.abs(this.fps) || 60);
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
    // After a ScrollTrigger refresh the stops may have moved: re-check the cover and redraw the static view.
    ScrollTrigger.addEventListener('refresh', this.onRefresh);
    this.cleanups.push(() => ScrollTrigger.removeEventListener('refresh', this.onRefresh));
    this.onScroll(false);

    // Build the shader programs now so the first frames of the flight do not hitch (async where the driver can compile in parallel).
    worldProgress(LOAD_STEPS.built);
    if (ctx.renderer.extensions.has('KHR_parallel_shader_compile')) await ctx.renderer.compileAsync(this.handle.scene, this.handle.camera);
    else ctx.renderer.compile(this.handle.scene, this.handle.camera);
    if (this.disposed) return;
    worldProgress(LOAD_STEPS.compiled);
    this.renderFrame(0, STATIC_TIME);
    document.documentElement.classList.add('has-3d');
    // Mounted: before anything computes styles, so the load curtain can take the hero's wipe away while it covers it.
    setWorldPhase('ready');
    ScrollTrigger.refresh(); // the panels change the layout: every ScrollTrigger (the flight's stops too) re-measures
    debugRegistry()[this.opts.name] = {
      renderer: ctx.renderer,
      tier: ctx.tier,
      isLooping: () => this.looping,
      frames: () => this.frames,
      handle: () => this.handle,
      renderNow: () => this.renderFrame(0, this.timer.getElapsed() || STATIC_TIME, true),
      quality: () => ({
        step: this.step,
        pixelRatio: this.pixelRatio,
        level: this.level,
        fps: this.fps,
        frameMs: Math.round(this.average * 10000) / 10,
        locked: this.locked,
      }),
      setStep: (step) => this.setStep(Math.max(0, Math.min(this.ladder.length - 1, Math.round(step)))),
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
      this.sinceRender = 0;
      this.resetAdapt();
      // On the GSAP ticker (after the core update): the scrubbed flight timeline is already at this frame's value.
      gsap.ticker.add(this.onTick);
    } else if (!run && this.looping) {
      this.looping = false;
      gsap.ticker.remove(this.onTick);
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
    this.sinceRender += this.timer.getDelta();
    const cap = Math.abs(this.fps);
    if (cap && this.sinceRender < 1 / cap - 0.004) return;
    // On demand: when neither the camera nor a reaction moves, the last frame stays.
    const moved = this.fps >= 0 || this.viewMoved();
    if (!moved && !this.handle?.animating?.()) {
      this.idle = true;
      return;
    }
    const interval = this.sinceRender;
    this.sinceRender = 0;
    const resumed = this.idle;
    this.idle = false;
    // The first frame after an idle pause advances the scene by one frame, not by the whole pause (no jump)…
    this.renderFrame(resumed ? Math.min(interval, 1 / cap) : interval, this.timer.getElapsed());
    // … and it measures the pause, not the device.
    if (!resumed && (this.fps >= 0 || interval <= ADAPT.maxSample)) this.adapt(interval);
  }

  /** True when the scroll flight, the intro descent or the narrow lens shift moved the view since the last on-demand frame. */
  private viewMoved(): boolean {
    const flight = this.handle?.flight;
    const view = (flight?.cursor?.s ?? 0) + 10 * (flight?.intro?.lift ?? 0) + 100 * (flight?.lens?.shift ?? 0);
    if (view === this.drawnView) return false;
    this.drawnView = view;
    return true;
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

  private resetAdapt(): void {
    this.settle = ADAPT.settle;
    this.settleUntil = this.timer.getElapsed() + ADAPT.settleTime;
    this.average = 0;
    this.slowFor = 0;
    this.fastFor = 0;
  }

  /**
   * Adaptive quality from the measured interval between rendered frames: a moving average above the tier's target
   * for `degradeAfter` seconds steps the ladder down (pixel ratio, then bloom, shadows, frame cap); steady headroom for
   * `upgradeAfter` seconds steps it back up one rung, unless that already led straight back down once.
   */
  private adapt(interval: number): void {
    const now = this.timer.getElapsed();
    if (this.settle > 0 && now < this.settleUntil) {
      this.settle--;
      return;
    }
    this.settle = 0;
    const sample = Math.min(interval, ADAPT.maxSample);
    this.average = this.average ? this.average + (sample - this.average) * ADAPT.smoothing : sample;
    if (this.average > this.target * ADAPT.slow) {
      this.slowFor += sample;
      this.fastFor = 0;
    } else {
      this.slowFor = Math.max(0, this.slowFor - sample);
      this.fastFor = this.average < this.target * ADAPT.fast ? this.fastFor + sample : 0;
    }
    if (this.slowFor > ADAPT.degradeAfter && this.step < this.ladder.length - 1) {
      if (now - this.upgradedAt < ADAPT.relapse) this.locked = true;
      this.setStep(this.nextStep(1));
    } else if (!this.locked && this.fastFor > ADAPT.upgradeAfter && this.step > 0) {
      const up = this.nextStep(-1);
      if (this.ladder[up][1] >= this.floorLevel) {
        this.upgradedAt = now;
        this.setStep(up);
      } else {
        this.fastFor = 0; // shadows cannot come back: no better rung to try
      }
    }
  }

  /** Next rung down (1) or up (-1) that actually changes something on this screen (a 1.5 cap is 1 on a 1x display). */
  private nextStep(dir: 1 | -1): number {
    const device = devicePixelRatio || 1;
    const [dpr, level, fps] = this.ladder[this.step];
    let i = this.step + dir;
    while (i > 0 && i < this.ladder.length - 1) {
      const [d, l, f] = this.ladder[i];
      if (l !== level || f !== fps || Math.min(d, device) !== Math.min(dpr, device)) break;
      i += dir;
    }
    return i;
  }

  private setStep(step: number): void {
    const [dpr, level, fps] = this.ladder[step];
    this.step = step;
    this.fps = fps;
    this.target = 1 / (Math.abs(fps) || 60);
    this.drawnView = NaN;
    this.idle = false;
    if (level > this.level && level > this.floorLevel) this.handle?.degrade?.(level);
    this.level = level;
    if (level >= 2) this.floorLevel = 2;
    this.resetAdapt();
    if (dpr !== this.dprCap) {
      this.dprCap = dpr;
      this.resize();
    }
  }

  private measure(): void {
    this.width = Math.max(1, Math.round(this.canvas.clientWidth));
    this.height = Math.max(1, Math.round(this.canvas.clientHeight));
    // Pixel budget: big screens get a lower ratio before the ladder has to step in, never below its last rung.
    const budget = Math.sqrt(TIERS[this.opts.tier].pixels / (this.width * this.height));
    const floor = this.ladder[this.ladder.length - 1][0];
    this.pixelRatio = Math.min(devicePixelRatio || 1, this.dprCap, Math.max(budget, floor));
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
    this.settle = ADAPT.settle; // reallocated targets: the next frames are not representative
    this.settleUntil = this.timer.getElapsed() + ADAPT.settleTime;
    if (!this.covered) this.renderFrame(0, this.timer.getElapsed() || STATIC_TIME); // no blank frame while resizing
  }

  /** `contextLost`: the GPU context is already gone, so there is nothing left to force-release. */
  dispose(contextLost = false): void {
    if (this.disposed) return;
    this.disposed = true;
    this.looping = false;
    gsap.ticker.remove(this.onTick);
    this.cleanups.forEach((off) => off());
    this.timer.dispose();
    this.releaseScene();
    this.composer?.dispose();
    this.ctx.renderer.dispose();
    if (!contextLost) this.ctx.renderer.forceContextLoss();
    this.canvas.remove();
    setWorldPhase('off'); // while `.has-3d` is still on: the painted plaza then wipes back in as it goes
    const had3d = document.documentElement.classList.contains('has-3d');
    document.documentElement.classList.remove('has-3d');
    delete debugRegistry()[this.opts.name];
    if (had3d) ScrollTrigger.refresh(); // back to the static layout: the other ScrollTriggers re-measure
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
