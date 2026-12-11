/**
 * The Salta flight: terrain, physical sky, fog and light, plus the stops the page flies to (the serpent coiled in the
 * Plaza 9 de Julio among the painted city, PL emblem at the manifesto, fireflies and a constellation at the posts, lion
 * carved in the rock, campfire of the community). Everything is procedural except the plaza's painted layers, which
 * reuse the static hero's images (`./city`). On the way the land changes place by place (S12): the city, the green valles
 * with their fields, poplars and river (`./valley`), the red quebrada with its eroded towers (`./quebrada`), the camp.
 *
 * Build order matters for the first impression: the heavy generators are awaited one by one with a yield
 * in between, so the main thread keeps painting (the load curtain and its progress bar) while the world is assembled;
 * each step reports its share of the load to `./loading`.
 *
 * Per frame: the flight places the camera, then one shared input (pointer / tilt / scroll speed, `./moments/input`)
 * and one set of shared light uniforms (`./moments/shared`) feed every stop. Nothing here allocates per frame.
 * `animating()` tells the stage's last quality rung (which only draws while the camera moves) that a reaction to the
 * pointer, the tilt or the scroll is still easing, so it keeps drawing until the scene is at rest.
 */
import { DirectionalLight, FogExp2, HemisphereLight, MathUtils, PerspectiveCamera, Scene, Vector3 } from 'three';
import { SUN_HORIZONTAL } from './atmosphere';
import { createCity } from './city';
import { PLAZA } from './field';
import { createCampStop } from './community-scene';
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
import type { SceneFactory, SceneHandle } from './stage';
import { createTerrain } from './terrain';
import { createValley } from './valley';

const FOV = 36;
const SHADOW_HALF = 26; // half-size of the sun shadow window around the focus (world units)
const SHADOW_MAP = 2048;

/**
 * Share of the whole load (see `./loading`) done after each build step, by the time each took on a 4× throttled
 * phone profile (the lion's relief is the longest); the runtime reports the steps before (up to 0.22: page load and
 * the two code chunks) and the stage the shader compile after (0.9 → 0.98).
 */
const LOAD = { sky: 0.25, terrain: 0.32, city: 0.46, moments: 0.5, valley: 0.52, quebrada: 0.54, lion: 0.8, camp: 0.85, scatter: 0.87, lights: 0.89 } as const;

/** Reports a finished build step and lets the browser paint (the load curtain's bar too) before the next one. */
const step = (progress: number) => {
  worldProgress(progress);
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
};
/** After the last reaction settles, the on-demand rung keeps drawing this long (ms) for the slower followers. */
const SETTLE_TAIL = 600;

export const createWorld: SceneFactory = async (ctx): Promise<SceneHandle> => {
  const high = ctx.tier === 'high';
  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 1, 0.5, 1500);
  scene.fog = new FogExp2(0xffffff, 0.007);
  const anisotropy = ctx.renderer.capabilities.getMaxAnisotropy();
  // Reflections for the glossy things (serpent scales, eyes, the PL emblem): a tiny golden-hour sky, high tier only.
  const environment = high ? skyEnvironment() : null;

  const sky = createSky(ctx.tier);
  scene.add(sky.group);
  await step(LOAD.sky);

  const terrain = await createTerrain(ctx.tier);
  scene.add(terrain);
  await step(LOAD.terrain);

  // Stop 1: the Plaza 9 de Julio, the painted city round the serpent on its stone base.
  const city = await createCity(ctx.tier, ctx.renderer, stopView(0));
  scene.add(city.group);
  const serpent = createSerpentStop(ctx.tier, environment, anisotropy);
  serpent.group.name = 'pl-serpent'; // names: debugging / layout checks find the stop subjects by them
  serpent.group.position.set(PLAZA.x, PLAZA.height + PLINTH_HEIGHT, PLAZA.z);
  scene.add(serpent.group);
  await step(LOAD.city);

  // Manifesto and posts: the PL emblem with its motes, the fireflies and the constellation.
  const logo = await createLogoMoment(ctx.tier, environment);
  const posts = await createPostsMoment(ctx.tier);
  logo.group.name = 'pl-emblem';
  posts.group.name = 'pl-posts';
  scene.add(logo.group, posts.group);
  await step(LOAD.moments);

  // The valles (poplars, the river) and the quebrada (eroded towers) along the way.
  scene.add(createValley(ctx.tier));
  await step(LOAD.valley);
  scene.add(createQuebrada(ctx.tier));
  await step(LOAD.quebrada);

  // Stop 4: the lion carved in the quebrada's cliff.
  const lion = await createLionStop(ctx.tier, Math.min(high ? 8 : 2, anisotropy));
  lion.mesh.name = 'pl-lion';
  scene.add(lion.mesh);
  await step(LOAD.lion);

  // Stop 3: the community campfire (with its light: the light stays in the scene, only its intensity changes).
  const camp = await createCampStop(ctx.tier, anisotropy);
  camp.group.name = 'pl-camp';
  scene.add(camp.group);
  await step(LOAD.camp);

  scene.add(createScatter(ctx.tier));
  await step(LOAD.scatter);

  // Lights: the sun (shadows on the high tier), a hemisphere fill that tints the shade with the sky.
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
  }
  const hemi = new HemisphereLight(0xffffff, 0x222222, 1);
  scene.add(sun, sun.target, hemi);

  const flight = createFlight(camera, {
    reduced: () => ctx.reduced,
    pointer: high && matchMedia('(pointer: fine)').matches,
    fov: FOV,
  });

  const input = new SceneInput(ctx.renderer.domElement);
  const frame: MomentFrame = { time: 0, dt: 0, reduced: false, camera, input };
  const lightDirection = new Vector3();
  const sunRight = new Vector3();
  const sunUp = new Vector3();
  const focus = new Vector3();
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
      if (!flight.update(t, dt)) return false;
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
      logo.update(frame);
      posts.update(frame);
      lion.update(frame);
      // the fire always burns: it comes into view with the camera, never fades in (S14); from afar the evening air
      // (the fog's own law) dims its glow like everything else that far away
      const away = a.fogDensity * camera.position.distanceTo(camp.group.position);
      camp.setFire(1, t, Math.exp(-away * away));
      camp.update(frame);
      sky.update(camera, a, t);
      city.update(camera, a, ctx.reduced);

      if (shadowsOn) {
        sun.castShadow = a.sunIntensity > 0.8;
        placeSun();
      } else {
        // relative to the target, wherever `placeSun` left it before the shadows were dropped
        sun.position.copy(sun.target.position).addScaledVector(lightDirection, 150);
      }
      return true;
    },
    resize(width, height, pixelRatio) {
      flight.resize(width, height);
      sky.setPixelRatio(pixelRatio);
      input.measure();
      logo.layout(camera, pixelRatio);
      posts.layout(camera, pixelRatio);
    },
    bloom: () => flight.state.atmosphere.bloom,
    animating: () => !ctx.reduced && (input.active || performance.now() - busyAt < SETTLE_TAIL),
    flight, // exposed for debugging through `window.__pl3d.world.handle().flight.holds`
    degrade(level) {
      if (level >= 2) {
        shadowsOn = false;
        sun.castShadow = false;
        ctx.renderer.shadowMap.enabled = false;
      }
    },
    dispose() {
      flight.dispose();
      input.dispose();
      serpent.dispose();
      city.dispose();
      lion.dispose();
      environment?.dispose();
    },
  };
  worldProgress(LOAD.lights);
  return handle;
};
