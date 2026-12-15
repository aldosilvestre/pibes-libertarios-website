/**
 * The Salta flight: terrain, physical sky, fog and light, plus the stops the page flies to (the serpent coiled in the
 * Plaza 9 de Julio among the painted city, PL emblem at the manifesto, fireflies and a constellation at the posts, lion
 * carved in the rock, campfire of the community). Everything is procedural except the plaza's painted layers, which
 * reuse the static hero's images (`./city`). On the way the land changes place by place (S12): the city, the green valles
 * with their fields, poplars and river (`./valley`), the red quebrada with its eroded towers (`./quebrada`), the camp.
 *
 * Built in stages (odd/tasks/load-time.md S3), so the first view is up as soon as possible:
 *  - the first view: what the hero's picture shows (sky, terrain, the painted city, the serpent on its base, the valles'
 *    poplars and the scattered cardones, all of which show from the plaza or the intro's descent), the lights (the
 *    campfire's light too, off: a light added later would recompile every material) and the flight. The stage then
 *    compiles its programs, draws it and mounts it. A page reloaded further down also gets the parts its view shows
 *  - then, in idle time, the rest, in the order the flight meets it (`LATER`): the PL emblem, the quebrada's towers,
 *    the camp, the posts' fireflies and constellation, the lion. Each part is compiled and uploaded before it joins the
 *    scene (`StageTools.prepare`), so no frame stalls on it; when the reader flies towards a part that is not there yet
 *    it is built at once instead of waiting for idle time
 *  - the heavy CPU work (terrain grid, lion relief, procedural maps, the sky's clouds) runs in the build worker
 *    (`./workers`); the main thread only draws the canvases and wraps the arrays, with a pause between steps
 * Each step of the first view reports its share of the load to `./loading`.
 *
 * Per frame: the flight places the camera, then one shared input (pointer / tilt / scroll speed, `./moments/input`)
 * and one set of shared light uniforms (`./moments/shared`) feed every stop. Nothing here allocates per frame.
 * `animating()` tells the stage that a reaction to the pointer, the tilt or the scroll is still easing (it draws at
 * full rate while it does). The sun's shadow map is redrawn only when it can change: the light moved (the flight, the
 * atmosphere), something new joined the scene, or the serpent (the one moving shadow caster) is in its window. The sun
 * stops casting shadows near the camp, which switches every lit material to programs without them: once the whole
 * world is built those are compiled in idle time too, so the switch on the way to the camp (and back) does not stall.
 */
import { DirectionalLight, FogExp2, HemisphereLight, MathUtils, PerspectiveCamera, Scene, Vector3, type Object3D } from 'three';
import { SUN_HORIZONTAL } from './atmosphere';
import { createCity } from './city';
import { PLAZA } from './field';
import { createCampStop, createFireLight, FIRE_LIGHT, fireFlicker } from './community-scene';
import { createFlight } from './flight';
import { createSerpentStop, PLINTH_HEIGHT } from './hero-scene';
import { createLionStop } from './lion-scene';
import { worldProgress } from './loading';
import { createPostsMoment } from './moments/constellation';
import { SceneInput } from './moments/input';
import { createLogoMoment, type MomentFrame } from './moments/logo';
import { syncSceneUniforms } from './moments/shared';
import { skyEnvironment } from './moments/textures';
import { stopView } from './moments/view';
import { createQuebrada } from './quebrada';
import { createScatter } from './scatter';
import { createSky } from './sky';
import { disposeObject, type SceneFactory, type SceneHandle, type StageTools } from './stage';
import { createTerrain } from './terrain';
import { createValley } from './valley';
import { nextTask, releaseWorkers, workerSlots } from './workers/client';

const FOV = 36;
const SHADOW_HALF = 26; // half-size of the sun shadow window around the focus (world units)
const SHADOW_MAP = 2048;
/** The serpent casts its (moving) shadow while the shadow window's centre is this close to the plaza (world units). */
const SERPENT_SHADOW_REACH = SHADOW_HALF * 1.5 + 12;

/**
 * Share of the whole load (see `./loading`) done after each step of the first view, by the time each took on a 4×
 * throttled phone profile; the runtime reports the steps before (up to 0.22: page load and the two code chunks) and the
 * stage the shader compile after (0.9 → 0.98).
 */
const LOAD = { scatter: 0.3, sky: 0.36, terrain: 0.48, city: 0.66, serpent: 0.8, parts: 0.86, lights: 0.89 } as const;

/** Reports a finished build step and lets the browser paint (the loading state's bar too) before the next one. */
const step = (progress: number) => {
  worldProgress(progress);
  return nextTask();
};
/** After the last reaction settles, the stage keeps drawing at full rate this long (ms) for the slower followers. */
const SETTLE_TAIL = 600;

/**
 * The parts built after the first view, in the order the flight meets them. `from`..`to`: the stretch of the flight
 * (stop coordinate, see `STOPS` in `./flight`) where the part can be in view, measured on desktop and phone with a margin:
 * the camp's fire shows as a spark from the climb out of the plaza (0.5) on, the quebrada's towers from 0.75, the
 * emblem within 50 units of the manifesto's camera, the posts' moment within 34 of its, the lion only round its stop.
 * `at`: the stop it belongs to (when several are needed at once, the one the camera heads for comes first).
 */
const LATER = [
  { name: 'logo', from: 0.35, to: 1.9, at: 1 },
  { name: 'quebrada', from: 0.45, to: 5, at: 3 },
  { name: 'camp', from: 0.35, to: 5, at: 5 },
  { name: 'posts', from: 1.8, to: 4.1, at: 3 },
  { name: 'lion', from: 3.1, to: 4.9, at: 4 },
] as const;
type PartName = (typeof LATER)[number]['name'];
/**
 * A part is needed at once (no waiting for idle time) once the camera is this close to where it shows; with reduced
 * motion the camera cuts from stop to stop, so a whole stop ahead.
 */
const URGENT = 0.25;
const URGENT_CUT = 1;
/** A page reloaded this close to where a part shows gets it with the first view. */
const IN_VIEW = 0.1;

export const createWorld: SceneFactory = async (ctx): Promise<SceneHandle> => {
  const high = ctx.tier === 'high';
  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 1, 0.5, 1500);
  scene.fog = new FogExp2(0xffffff, 0.007);
  const anisotropy = ctx.renderer.capabilities.getMaxAnisotropy();
  const lionAnisotropy = Math.min(high ? 8 : 2, anisotropy);
  // Reflections for the glossy things (serpent scales, eyes, the PL emblem): a tiny golden-hour sky, high tier only.
  const environment = high ? skyEnvironment() : null;
  let disposed = false;

  // --- the first view ------------------------------------------------------------------------------------------
  // Started together: the terrain grid and the sky's clouds are computed in the build worker, the painted city loads
  // its images, the serpent draws its skin, while the main thread puts the rest together.
  const terrainReady = createTerrain(ctx.tier);
  const skyReady = createSky(ctx.tier);
  const cityReady = createCity(ctx.tier, ctx.renderer, stopView(0));
  const serpentReady = createSerpentStop(ctx.tier, environment, anisotropy, nextTask);
  // The lion's panel is the longest job: with a second worker it is computed meanwhile (after the first view's jobs).
  // It is the world's until the lion's builder takes it (then the builder's): `dispose` frees it if it was never taken.
  let lionReady = workerSlots() > 1 ? createLionStop(ctx.tier, lionAnisotropy) : null;
  // the first view's promises are awaited in order below: a failure of one surfaces there, to the caller. Each is also
  // handled now, so one that fails while an earlier one is still awaited (or after an earlier failure ended the build,
  // when it is never awaited) is not reported as unhandled; the lion's is awaited later, if at all
  const started: Array<Promise<unknown> | null> = [terrainReady, skyReady, cityReady, serpentReady, lionReady];
  for (const ready of started) ready?.catch(() => {});

  // The valles' poplars and river and the scattered cardones show from the plaza already (over and between the roofs).
  scene.add(createValley(ctx.tier));
  scene.add(await createScatter(ctx.tier, nextTask));
  await step(LOAD.scatter);

  const sky = await skyReady;
  scene.add(sky.group);
  await step(LOAD.sky);

  scene.add(await terrainReady);
  await step(LOAD.terrain);

  // Stop 1: the Plaza 9 de Julio, the painted city round the serpent on its stone base.
  const city = await cityReady;
  scene.add(city.group);
  await step(LOAD.city);
  const serpent = await serpentReady;
  serpent.group.name = 'pl-serpent'; // names: debugging / layout checks find the stop subjects by them
  serpent.group.position.set(PLAZA.x, PLAZA.height + PLINTH_HEIGHT, PLAZA.z);
  scene.add(serpent.group);
  await step(LOAD.serpent);

  // Lights: the sun (shadows on the high tier), a hemisphere fill that tints the shade with the sky, and the campfire's
  // light at the camp (it flickers from the start, whether the camp is built yet or not).
  const sun = new DirectionalLight(0xffffff, 3);
  sun.castShadow = high;
  if (high) {
    ctx.renderer.shadowMap.enabled = true;
    sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    const cam = sun.shadow.camera;
    cam.left = cam.bottom = -SHADOW_HALF;
    cam.right = cam.top = SHADOW_HALF;
    cam.near = 40;
    cam.far = 260;
    cam.updateProjectionMatrix();
    // the sun is very low, so it grazes the relief: more normal bias keeps the carving free of acne
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.09;
    sun.shadow.radius = 1.5;
    // redrawn on demand (see `update`), not every frame
    sun.shadow.autoUpdate = false;
  }
  const hemi = new HemisphereLight(0xffffff, 0x222222, 1);
  const fireLight = createFireLight();
  scene.add(sun, sun.target, hemi, fireLight);

  const flight = createFlight(camera, {
    reduced: () => ctx.reduced,
    pointer: high && matchMedia('(pointer: fine)').matches,
    fov: FOV,
  });

  // --- the parts built later -------------------------------------------------------------------------------------
  let logo: Awaited<ReturnType<typeof createLogoMoment>> | undefined;
  let posts: Awaited<ReturnType<typeof createPostsMoment>> | undefined;
  let lion: Awaited<ReturnType<typeof createLionStop>> | undefined;
  let camp: Awaited<ReturnType<typeof createCampStop>> | undefined;
  /** Pixel ratio of the last resize (the moments size their points by it when they arrive). */
  let pixelRatio = 1;
  /** Something new joined the scene: the shadow map must be redrawn. */
  let shadowDirty = true;

  const builders: Record<PartName, () => Promise<Object3D>> = {
    logo: async () => {
      const moment = await createLogoMoment(ctx.tier, environment);
      moment.group.name = 'pl-emblem';
      moment.layout(camera, pixelRatio);
      logo = moment;
      return moment.group;
    },
    quebrada: async () => createQuebrada(ctx.tier),
    camp: async () => {
      const stop = await createCampStop(ctx.tier, anisotropy, fireLight);
      stop.group.name = 'pl-camp';
      camp = stop;
      return stop.group;
    },
    posts: async () => {
      const moment = await createPostsMoment(ctx.tier);
      moment.group.name = 'pl-posts';
      moment.layout(camera, pixelRatio);
      posts = moment;
      return moment.group;
    },
    lion: async () => {
      const ready = lionReady ?? createLionStop(ctx.tier, lionAnisotropy);
      lionReady = null; // the builder's now: `build` frees the mesh if the world goes meanwhile, the map is freed here
      const stop = await ready;
      if (disposed) stop.dispose();
      stop.mesh.name = 'pl-lion';
      lion = stop;
      return stop.mesh;
    },
  };
  const parts = LATER.map((part) => ({ ...part, done: false }));

  /** Builds a part and puts it in the scene (prepared first, when the stage can). */
  async function build(part: (typeof parts)[number], tools?: StageTools): Promise<void> {
    const object = await builders[part.name]();
    if (disposed) {
      object.traverse(disposeObject);
      return;
    }
    await tools?.prepare(object);
    if (disposed) {
      object.traverse(disposeObject);
      return;
    }
    scene.add(object);
    part.done = true;
    shadowDirty = true;
    tools?.invalidate();
  }

  /**
   * Where the camera is heading (stop coordinate) for the current scroll position, from the flight's holds: the camera
   * itself catches up with a lag (and starts from the hero after a reload further down). Reduced motion cuts to the
   * nearest stop.
   */
  const position = (): number => {
    const y = scrollY;
    const holds = flight.holds;
    let s = 0;
    for (let i = 0; i < holds.length; i++) {
      const [a, b] = holds[i];
      if (y < a) {
        const end = i ? holds[i - 1][1] : 0;
        s = i - 1 + (y - end) / Math.max(1, a - end);
        break;
      }
      s = i;
      if (y <= b) break;
    }
    return ctx.reduced ? Math.round(s) : s;
  };

  // A page reloaded further down: the parts its view shows come with the first view (no part appears in sight later).
  const start = position();
  for (const part of parts) if (start >= part.from - IN_VIEW && start <= part.to + IN_VIEW) await build(part);
  await step(LOAD.parts);

  /** After the mount: the rest, in idle time, the one the camera heads for first (at once when it is close). */
  async function buildLater(tools: StageTools): Promise<void> {
    try {
      /** The parts the camera heads for now, the closest first. */
      const urgent = () => {
        const s = position();
        const reach = ctx.reduced ? URGENT_CUT : URGENT;
        return parts.filter((part) => !part.done && s >= part.from - reach && s <= part.to + reach).sort((p, q) => Math.abs(s - p.at) - Math.abs(s - q.at));
      };
      while (parts.some((part) => !part.done)) {
        // wait for idle time unless a part is needed now (or becomes needed meanwhile), then take the most pressing one
        if (!urgent().length) await tools.idle(false, () => urgent().length > 0);
        if (disposed) return;
        const part = urgent()[0] ?? parts.find((p) => !p.done)!;
        try {
          await build(part, tools);
        } catch (error) {
          // a part that cannot be built stays out; the rest of the world goes on
          part.done = true;
          console.warn(`[3d] ${part.name} not built`, error);
        }
        if (disposed) return;
      }
      releaseWorkers();
      // the programs for the sun's other shadow state (see the header), so switching to it needs no compile
      if (shadowsOn) {
        await tools.idle(false);
        if (!disposed && shadowsOn) {
          await tools.prepare(scene, () => {
            const was = sun.castShadow;
            sun.castShadow = !was;
            return () => (sun.castShadow = was);
          });
        }
      }
    } catch (error) {
      console.warn('[3d] shadow programs not prepared ahead', error);
    }
  }

  const input = new SceneInput(ctx.renderer.domElement);
  const frame: MomentFrame = { time: 0, dt: 0, reduced: false, camera, input };
  const lightDirection = new Vector3();
  const sunRight = new Vector3();
  const sunUp = new Vector3();
  const focus = new Vector3();
  /** Light and shadow window of the last shadow map drawn. */
  const shadowSun = new Vector3(NaN, NaN, NaN);
  const shadowDirection = new Vector3();
  let shadowsOn = high;
  /** `performance.now()` of the last frame on which a reaction was still easing. */
  let busyAt = -Infinity;

  /** Moves the shadow window with the focus, snapped to whole shadow-map texels so edges do not shimmer. */
  function placeSun(): void {
    focus.copy(flight.state.focus);
    sunRight.set(-lightDirection.z, 0, lightDirection.x).normalize();
    sunUp.crossVectors(lightDirection, sunRight).normalize();
    const texel = (SHADOW_HALF * 2) / SHADOW_MAP;
    const px = focus.dot(sunRight);
    const py = focus.dot(sunUp);
    focus.addScaledVector(sunRight, Math.round(px / texel) * texel - px).addScaledVector(sunUp, Math.round(py / texel) * texel - py);
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(lightDirection, 150);
    sun.target.updateMatrixWorld();
  }

  const handle: SceneHandle = {
    scene,
    camera,
    update(t, dt) {
      // static frames (reduced motion) are redrawn when the view changed or a part joined (its shadows too)
      if (!flight.update(t, dt) && !(shadowDirty && shadowsOn && sun.castShadow)) return false;
      camera.updateMatrixWorld();
      const a = flight.state.atmosphere;

      // Light direction: the real sun while it is up, a low "sky glow" direction once it has set.
      const lit = Math.max(a.sunElevation, 5) * MathUtils.DEG2RAD;
      lightDirection.set(SUN_HORIZONTAL.x * Math.cos(lit), Math.sin(lit), SUN_HORIZONTAL.z * Math.cos(lit));
      sun.color.copy(a.sunColor);
      sun.intensity = a.sunIntensity;
      hemi.color.copy(a.hemiSky);
      hemi.groundColor.copy(a.hemiGround);
      hemi.intensity = a.hemiIntensity;
      (scene.fog as FogExp2).color.copy(a.fogColor);
      (scene.fog as FogExp2).density = a.fogDensity;
      ctx.renderer.toneMappingExposure = a.exposure;
      syncSceneUniforms(camera.matrixWorldInverse, lightDirection, a.sunColor, a.sunIntensity, a.hemiSky, t);

      input.update(dt, ctx.reduced);
      frame.time = t;
      frame.dt = dt;
      frame.reduced = ctx.reduced;
      const coiling = serpent.update(frame);
      if (!ctx.reduced && (coiling || input.active)) busyAt = performance.now();
      logo?.update(frame);
      posts?.update(frame);
      lion?.update(frame);
      if (camp) {
        // the fire always burns: it comes into view with the camera, never fades in (S14); from afar the evening air
        // (the fog's own law) dims its glow like everything else that far away
        const away = a.fogDensity * camera.position.distanceTo(camp.group.position);
        camp.setFire(1, t, Math.exp(-away * away));
        camp.update(frame);
      } else {
        fireLight.intensity = FIRE_LIGHT * fireFlicker(t); // the camp's own `setFire` once it is there
      }
      sky.update(camera, a, t);
      city.update(camera, a, ctx.reduced);

      if (shadowsOn) {
        sun.castShadow = a.sunIntensity > 0.8;
        placeSun();
        // the shadow map only changes with the light, the scene's contents, or the serpent moving in its window
        const serpentInWindow = !ctx.reduced && Math.hypot(focus.x - PLAZA.x, focus.z - PLAZA.z) < SERPENT_SHADOW_REACH;
        if (sun.castShadow && (shadowDirty || serpentInWindow || !sun.position.equals(shadowSun) || !lightDirection.equals(shadowDirection))) {
          sun.shadow.needsUpdate = true;
          shadowSun.copy(sun.position);
          shadowDirection.copy(lightDirection);
          shadowDirty = false;
        }
      } else {
        // relative to the target, wherever `placeSun` left it before the shadows were dropped
        sun.position.copy(sun.target.position).addScaledVector(lightDirection, 150);
      }
      return true;
    },
    resize(width, height, ratio) {
      pixelRatio = ratio;
      flight.resize(width, height);
      sky.setPixelRatio(ratio);
      input.measure();
      logo?.layout(camera, ratio);
      posts?.layout(camera, ratio);
    },
    bloom: () => flight.state.atmosphere.bloom,
    animating: () => !ctx.reduced && (input.active || performance.now() - busyAt < SETTLE_TAIL),
    flight, // exposed for debugging through `window.__pl3d.world.handle().flight.holds`
    mounted(tools) {
      void buildLater(tools);
    },
    pending: () => parts.filter((part) => !part.done).map((part) => part.name),
    degrade(level) {
      if (level >= 2) {
        shadowsOn = false;
        sun.castShadow = false;
        ctx.renderer.shadowMap.enabled = false;
      }
    },
    dispose() {
      disposed = true;
      flight.dispose();
      input.dispose();
      serpent.dispose();
      city.dispose();
      lion?.dispose();
      // the lion computed ahead that its builder never took: freed once it arrives
      void lionReady?.then(
        (stop) => {
          stop.mesh.traverse(disposeObject);
          stop.dispose();
        },
        () => {},
      );
      lionReady = null;
      environment?.dispose();
      releaseWorkers();
    },
  };
  worldProgress(LOAD.lights);
  return handle;
};
