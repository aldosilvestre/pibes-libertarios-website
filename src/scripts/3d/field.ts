/**
 * The Salta landscape as a pure height function plus the authored places the flight stops at.
 * No three.js import: the terrain mesh, the props and the camera clearance all sample `heightAt`,
 * so everything stands on the same ground.
 *
 * World axes: +x east, +y up, -z is "forward" (the flight heads north-west).
 */
import { createNoise, lerp, smoothstep } from './noise';

const n1 = createNoise(11);
const n2 = createNoise(23);
const n3 = createNoise(37);
const n4 = createNoise(51);

/**
 * Plaza 9 de Julio (the hero stop): a level square on the valley floor. The serpent coils on a stone base at its
 * centre, the painted city (`city.ts`) stands round it; `height` is the pavement level.
 */
export const PLAZA = { x: 0, z: 0, height: 7, radius: 66 } as const;
/** Where the hero camera stands (x, z): the hero stop in `flight.ts` and the painted city in `city.ts` use it. */
export const HERO_EYE = { x: -36, z: 17.2 } as const;
const AXIS_LENGTH = Math.hypot(PLAZA.x - HERO_EYE.x, PLAZA.z - HERO_EYE.z);
/** Level direction of the hero view, from the eye to the plaza's centre. */
const AXIS = { x: (PLAZA.x - HERO_EYE.x) / AXIS_LENGTH, z: (PLAZA.z - HERO_EYE.z) / AXIS_LENGTH } as const;

/** Carved lion: a steep rock wall facing west. `slope` is rise per unit run towards +x. */
export const CLIFF = { x: -112, z: -168, base: 8, slope: 1.9, top: 58, radius: 30 } as const;

/** Community campfire: a flat clearing in a wide valley. */
export const CAMP = { x: -168, z: -236, height: 7, radius: 15 } as const;

/** Ridged multifractal: sharp crests, with fine detail only where the slope is already steep. */
function ridged(x: number, z: number): number {
  let sum = 0;
  let amp = 1;
  let freq = 1 / 240;
  let weight = 1;
  for (let i = 0; i < 5; i++) {
    let r = 1 - Math.abs(n1(x * freq + i * 17.3, z * freq - i * 9.1));
    r *= r;
    sum += r * amp * weight;
    weight = Math.min(1, Math.max(0, r * 1.6));
    amp *= 0.46;
    freq *= 2.1;
  }
  return sum;
}

/** Valley floor: gentle, a little rough. */
function floor(x: number, z: number): number {
  return 6 + 3 * n4(x / 90, z / 90) + 1.4 * n4(x / 24, z / 24);
}

/**
 * Ground track of the flight (x, z): the valley the camera follows. Land within ~45 units of it is kept low and open;
 * the ranges rise on either side (see `natural`). Keep it in step with the positions in `flight.ts`.
 */
export const SPINE: ReadonlyArray<readonly [number, number]> = [
  [-36, 17], [-44, 0], [-62, -48], [-92, -74], [-122, -94], [-152, -96], [-176, -128], [-176, -166], [-172, -198], [-160, -224],
];

/** Distance from (x, z) to the flight's ground track. */
function spineDistance(x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < SPINE.length - 1; i++) {
    const [ax, az] = SPINE[i];
    const [bx, bz] = SPINE[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
  }
  return best;
}

/** Direction the hero camera looks along (east-north-east, towards the cerro San Bernardo); the land opens up that way. */
export const VISTA = { x: 0.9, z: -0.43 } as const;

/** Terrain height without the authored features. */
function natural(x: number, z: number): number {
  const wx = x + 40 * n2(x / 140, z / 140);
  const wz = z + 40 * n2(x / 140 + 8.3, z / 140 - 4.1);
  const range = smoothstep(-0.4, 0.15, n3(wx / 360 + 3.1, wz / 360 - 1.7));
  const valley = floor(wx, wz);
  let h = lerp(valley, 6 + 86 * ridged(wx, wz), range);
  // The flight's valley: low and open along the track, ranges rising on both sides.
  h = lerp(h, valley + 0.22 * (h - valley), 1 - smoothstep(48, 125, spineDistance(x, z)));
  // Vista corridor behind the plaza: the ranges flatten into low mesas, leaving open sky behind the painted city.
  const along = (x - PLAZA.x) * VISTA.x + (z - PLAZA.z) * VISTA.z;
  const across = Math.abs(-(x - PLAZA.x) * VISTA.z + (z - PLAZA.z) * VISTA.x);
  const vista = (1 - smoothstep(70, 150, across)) * smoothstep(0, 30, along) * (1 - smoothstep(170, 300, along));
  return lerp(h, floor(wx, wz) + 0.22 * (h - floor(wx, wz)), vista);
}

/** Plane of the carved wall (see CLIFF): rises towards +x and levels off. */
export function cliffPlane(x: number): number {
  return Math.max(CLIFF.base, Math.min(CLIFF.base + CLIFF.slope * (x - CLIFF.x), CLIFF.top));
}

/**
 * 0..1: how far (x, z) lies inside the hero camera's view, a wedge from the eye along its axis: up to `halfTan` (the
 * tangent of the half-angle) to either side and `far` units ahead, with soft edges.
 */
function heroView(x: number, z: number, halfTan: number, far: number): number {
  const dx = x - HERO_EYE.x;
  const dz = z - HERO_EYE.z;
  const along = dx * AXIS.x + dz * AXIS.z;
  const across = Math.abs(-dx * AXIS.z + dz * AXIS.x);
  return smoothstep(-20, 10, along) * (1 - smoothstep(halfTan, halfTan + 0.35, across / Math.max(along, 8))) * (1 - smoothstep(far, far + 60, along));
}

/** 0..1: how much (x, z) belongs to the level pad: the square round `PLAZA` and the painted city the hero looks at. */
export function cityWeight(x: number, z: number): number {
  const square = 1 - smoothstep(PLAZA.radius, PLAZA.radius + 12, Math.hypot(x - PLAZA.x, z - PLAZA.z));
  return Math.max(square, heroView(x, z, 1.15, 260));
}

export function heightAt(x: number, z: number): number {
  let h = natural(x, z);

  // Plaza: the surroundings, and the land the hero camera looks across, settle into the valley floor (only the painted
  // city and the painted cerro rise there); the square and the city's ground are level, a little under the pavement
  // (`city.ts` lays it at `PLAZA.height`) so the two surfaces never cross.
  const ds = Math.hypot(x - PLAZA.x, z - PLAZA.z);
  h = lerp(h, floor(x, z), Math.max(1 - smoothstep(24, 75, ds), heroView(x, z, 1.2, 700)));
  h = lerp(h, PLAZA.height - 0.45 + 0.2 * n4(x / 9, z / 9), cityWeight(x, z));

  // Carved wall: the terrain follows an inclined plane around the cliff centre, then relaxes back.
  const dc = Math.hypot((x - CLIFF.x) * 0.8, z - CLIFF.z);
  const wall = 1 - smoothstep(CLIFF.radius, CLIFF.radius + 34, dc);
  if (wall > 0) h = lerp(h, cliffPlane(x) + 1.2 * n4(x / 7, z / 7), wall);

  // Camp: flat, slightly dusty clearing.
  const dk = Math.hypot(x - CAMP.x, z - CAMP.z);
  const pad = 1 - smoothstep(CAMP.radius, CAMP.radius + 40, dk);
  if (pad > 0) h = lerp(h, CAMP.height + 0.5 * n4(x / 6, z / 6), pad);

  return h;
}
