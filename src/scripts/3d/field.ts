/**
 * The Salta landscape as a pure height function plus the authored places the flight stops at.
 * No three.js import: the terrain mesh, the props and the camera clearance all sample `heightAt`,
 * so everything stands on the same ground.
 *
 * World axes: +x east, +y up, -z is "forward" (the flight heads north-west).
 *
 * The flight crosses four places of Salta (odd/tasks/threejs-gsap.md S12), each holding its own stretch of land
 * (`zonesAt`, with smooth borders), so every place blends into the next through the ground itself:
 *  - Ciudad de Salta: the Plaza 9 de Julio (the painted city of `./city` stands round it)
 *  - Valles: a wide, flat green valley floor (fields, vineyards and poplars are added by the terrain shader and
 *    `./valley`) between low ranges, with a river meandering down it
 *  - Quebrada: the valley narrows into a red sandstone canyon (Quebrada de las Conchas): a flat floor where the river
 *    runs, steep stepped walls rising on both sides, eroded tablelands above; it opens into an amphitheatre round the
 *    carved lion's cliff and widens again towards the camp
 *  - El fogón: the camp's clearing, where the canyon opens into a wide valley (unchanged)
 */
import { createNoise, lerp, smoothstep } from './noise';

const n1 = createNoise(11);
const n2 = createNoise(23);
const n3 = createNoise(37);
const n4 = createNoise(51);
const n5 = createNoise(67);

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

/**
 * Carved lion: a sheer sandstone wall facing west, the east side of the quebrada's amphitheatre. `slope` is rise per
 * unit run towards +x (steep: the carving faces the lion stop's camera almost square on).
 */
export const CLIFF = { x: -112, z: -168, base: 8, slope: 5, top: 60, radius: 28 } as const;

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
 * Ground track of the flight (x, z): the valley the camera follows. Land within ~45 units of it (~100 in the valles) is
 * kept low and open; the ranges rise on either side (see `natural`). Keep it in step with the positions in `flight.ts`.
 */
export const SPINE: ReadonlyArray<readonly [number, number]> = [
  [-36, 17], [-44, 0], [-62, -48], [-92, -74], [-122, -94], [-152, -96], [-176, -128], [-176, -166], [-172, -198], [-160, -224],
];

/** Segments of the track: start, unit direction, length and arc length at the start. */
const SEGMENTS = SPINE.slice(0, -1).map(([ax, az], i) => {
  const [bx, bz] = SPINE[i + 1];
  const length = Math.hypot(bx - ax, bz - az);
  return { ax, az, dx: (bx - ax) / length, dz: (bz - az) / length, length, s0: 0 };
});
SEGMENTS.reduce((s, segment) => ((segment.s0 = s), s + segment.length), 0);

/**
 * Where (x, z) lies in the track's frame: `s` = distance along the track of its nearest point, `d` = signed distance
 * from it (+ = right of the direction of travel), `dist` = |d|. One shared object, overwritten by every `track()` call
 * (no allocation: the height function runs hundreds of thousands of times while the terrain is built).
 */
export const TRACK = { s: 0, d: 0, dist: 0 };
export function track(x: number, z: number): typeof TRACK {
  let best = Infinity;
  for (const g of SEGMENTS) {
    const px = x - g.ax;
    const pz = z - g.az;
    const t = Math.max(0, Math.min(g.length, px * g.dx + pz * g.dz));
    const dist = Math.hypot(px - g.dx * t, pz - g.dz * t);
    if (dist < best) {
      best = dist;
      TRACK.s = g.s0 + t;
      TRACK.d = (px * -g.dz + pz * g.dx < 0 ? -1 : 1) * dist;
      TRACK.dist = dist;
    }
  }
  return TRACK;
}

/** Point of the track `s` units along it (extended straight past both ends), and its right-hand direction (rounded off round the bends). */
function trackPoint(s: number, out: { x: number; z: number; rx: number; rz: number }): void {
  let i = 0;
  while (i < SEGMENTS.length - 1 && s >= SEGMENTS[i + 1].s0) i++;
  const g = SEGMENTS[i];
  const t = s - g.s0;
  out.x = g.ax + g.dx * t;
  out.z = g.az + g.dz * t;
  // the right-hand direction turns gradually through each bend (over `ROUND` units either side of the corner)
  const ROUND = 14;
  let rx = -g.dz;
  let rz = g.dx;
  const next = SEGMENTS[i + 1];
  const previous = SEGMENTS[i - 1];
  if (next && g.length - t < ROUND) {
    const k = 0.5 * (1 - (g.length - t) / ROUND);
    rx = lerp(rx, -next.dz, k);
    rz = lerp(rz, next.dx, k);
  } else if (previous && t < ROUND) {
    const k = 0.5 * (1 - Math.max(0, t) / ROUND);
    rx = lerp(rx, -previous.dz, k);
    rz = lerp(rz, previous.dx, k);
  }
  const l = Math.hypot(rx, rz);
  out.rx = rx / l;
  out.rz = rz / l;
}

/**
 * Where each place holds sway (smooth borders, no seams; a projection onto the track would cut the inside of its bends
 * in two):
 *  - the city round the plaza and the hero's view
 *  - the camp's clearing round the fire
 *  - in between, a line across the flight between the team and posts stops: the valles on its east side (the land of
 *    stops 1 and 2) and south of the quebrada's mouth, the quebrada on its west side (stops 3 and 4), blended over
 *    `ZONE_BLEND` either side
 */
const CITY_CENTRE = { x: -18, z: 8, near: 35, far: 80 } as const;
const CAMP_CENTRE = { x: -168, z: -245, near: 30, far: 60 } as const;
/** The valles / quebrada line: a point on it and its unit normal (pointing into the valles). */
const DIVIDE = { x: -152, z: -80, nx: 0.894, nz: 0.447 } as const;
const ZONE_BLEND = 12;

/** Signed distance from (x, z) to the valles / quebrada line (+ on the valles' side). */
export function divideDistance(x: number, z: number): number {
  return (x - DIVIDE.x) * DIVIDE.nx + (z - DIVIDE.z) * DIVIDE.nz;
}

/** Weights of the four places at (x, z) (they add up to 1). */
export interface Zones {
  city: number;
  valley: number;
  quebrada: number;
  camp: number;
}
export function zonesAt(x: number, z: number, out: Zones): Zones {
  const city = 1 - smoothstep(CITY_CENTRE.near, CITY_CENTRE.far, Math.hypot(x - CITY_CENTRE.x, z - CITY_CENTRE.z));
  const camp = (1 - smoothstep(CAMP_CENTRE.near, CAMP_CENTRE.far, Math.hypot(x - CAMP_CENTRE.x, z - CAMP_CENTRE.z))) * (1 - city);
  const rest = 1 - city - camp;
  // the valles also hold the land south of the quebrada's mouth (the hills the river comes through), but not the ridge
  // of the lion's cliff, which is the quebrada's red rock
  const ridge = (1 - smoothstep(CLIFF.radius + 10, CLIFF.radius + 40, Math.abs(z - CLIFF.z))) * (1 - smoothstep(CLIFF.x + 60, CLIFF.x + 90, x));
  const valley = (1 - (1 - smoothstep(-ZONE_BLEND, ZONE_BLEND, divideDistance(x, z))) * (1 - smoothstep(-78, -52, z))) * (1 - ridge);
  out.city = city;
  out.camp = camp;
  out.valley = rest * valley;
  out.quebrada = rest * (1 - valley);
  return out;
}
const zones: Zones = { city: 0, valley: 0, quebrada: 0, camp: 0 };

/** Direction the hero camera looks along (east-north-east, towards the cerro San Bernardo); the land opens up that way. */
export const VISTA = { x: 0.9, z: -0.43 } as const;

/**
 * The quebrada's floor: a chain of capsules (centre x, z and radius), so its edge is a smooth line however the chain
 * bends. It is wide at the mouth, narrow along the gorge, opens into an amphitheatre against the lion's cliff (its east
 * edge is the cliff's foot), has a side gorge on the left where the river leaves, and widens towards the camp.
 */
const FLOOR: ReadonlyArray<readonly [x: number, z: number, r: number]> = [
  [-124, -93, 30],
  [-152, -100, 28],
  [-170, -124, 26],
  [-175, -150, 26],
  [-172, -192, 30],
  [-166, -222, 52],
];
/**
 * The amphitheatre in front of the lion's cliff (its east end is the cliff's foot). It stays open to the north-west,
 * along the cliff, so the low sun (from the north-west, `../atmosphere`) still reaches the carving.
 */
const AMPHITHEATRE: ReadonlyArray<readonly [x: number, z: number, r: number]> = [
  [-178, -168, 28],
  [-126, -168, 28],
  [-134, -214, 24],
  [-150, -236, 26],
];
const SIDE_GORGE: ReadonlyArray<readonly [x: number, z: number, r: number]> = [
  [-182, -186, 16],
  [-236, -184, 15],
  [-300, -200, 18],
];

/** Signed distance from (x, z) to the edge of a capsule chain (negative inside). */
function chainDistance(chain: ReadonlyArray<readonly [number, number, number]>, x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < chain.length - 1; i++) {
    const [ax, az, ar] = chain[i];
    const [bx, bz, br] = chain[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t) - lerp(ar, br, t));
  }
  return best;
}

/** Signed distance from (x, z) to the edge of the quebrada's open floor (negative on the floor), before erosion. */
export function canyonEdge(x: number, z: number): number {
  return Math.min(chainDistance(FLOOR, x, z), chainDistance(AMPHITHEATRE, x, z), chainDistance(SIDE_GORGE, x, z));
}

/**
 * Quebrada: flat floor, a talus at the foot of the walls, the walls rising steeply in a few stepped beds, then the
 * eroded tableland, which gives way to the natural ranges further out.
 */
function canyon(x: number, z: number, natural: number): number {
  // walls wander and are notched by gullies
  const edge = canyonEdge(x, z) + 4 * n5(x / 21, z / 21) + 1.8 * n5(x / 6.5, z / 6.5);
  const base = 7 + 0.6 * n4(x / 16, z / 16);
  // the walls rise out of the valles: low at the quebrada's mouth, full height a few hundred metres in
  const inside = smoothstep(0, 75, -divideDistance(x, z));
  const top = (46 + 11 * n3(x / 52 + 5.1, z / 52 - 2.3) + 4 * n2(x / 13, z / 13)) * (0.18 + 0.82 * inside);
  const WALL = 13;
  let rise: number;
  if (edge < -9) rise = 0;
  else if (edge < 0) rise = 0.14 * smoothstep(-9, 0, edge);
  else {
    const t = Math.min(1, edge / WALL);
    // hard beds stand out as steps on the way up
    const stepped = t + 0.05 * Math.sin(t * Math.PI * 6);
    rise = 0.14 + 0.86 * Math.min(1, 1 - (1 - stepped) * (1 - stepped));
  }
  let h = base + top * rise;
  if (edge > WALL) {
    // tableland: low mounds and gullies, then the ranges behind
    h += 2.5 * n1(x / 22, z / 22) + 1.5 * n2(x / 9, z / 9);
    h = lerp(h, Math.max(h, natural), smoothstep(WALL + 20, WALL + 90, edge));
  }
  return h;
}

/** Terrain height without the authored features. */
function natural(x: number, z: number): number {
  const { dist } = track(x, z);
  zonesAt(x, z, zones);
  const valleyZone = zones.valley;
  const wx = x + 40 * n2(x / 140, z / 140);
  const wz = z + 40 * n2(x / 140 + 8.3, z / 140 - 4.1);
  const range = smoothstep(-0.4, 0.15, n3(wx / 360 + 3.1, wz / 360 - 1.7));
  // the valles: a wider, flatter floor
  const valley = lerp(floor(wx, wz), 5.6 + 1.3 * n4(wx / 110, wz / 110) + 0.5 * n4(wx / 30, wz / 30), valleyZone);
  let h = lerp(valley, 6 + 86 * ridged(wx, wz), range);
  // The flight's valley: low and open along the track, ranges rising on both sides (further out in the valles).
  h = lerp(h, valley + 0.22 * (h - valley), 1 - smoothstep(lerp(48, 105, valleyZone), lerp(125, 250, valleyZone), dist));
  // The river's own valley where it comes in from the side (in the quebrada the canyon takes it in).
  const r = river(x, z);
  if (r.dist < RIVER_VALLEY) h = lerp(h, valley + 0.15 * (h - valley), (1 - smoothstep(20, RIVER_VALLEY, r.dist)) * (1 - zones.quebrada));
  // Vista corridor behind the plaza: the ranges flatten into low mesas, leaving open sky behind the painted city.
  const along = (x - PLAZA.x) * VISTA.x + (z - PLAZA.z) * VISTA.z;
  const across = Math.abs(-(x - PLAZA.x) * VISTA.z + (z - PLAZA.z) * VISTA.x);
  const vista = (1 - smoothstep(70, 150, across)) * smoothstep(0, 30, along) * (1 - smoothstep(170, 300, along));
  h = lerp(h, floor(wx, wz) + 0.22 * (h - floor(wx, wz)), vista);
  // The quebrada: the canyon replaces the open valley.
  if (zones.quebrada > 0.001) h = lerp(h, canyon(x, z, h), zones.quebrada);
  return h;
}

/**
 * Profile of the carved wall (see CLIFF): the steep face rises towards +x to the top, and behind it the beds dip back
 * down to the east (a hogback, like the tilted strata of the quebrada), so from the valles it is a ridge, not a block.
 */
export function cliffPlane(x: number): number {
  const crest = CLIFF.x + (CLIFF.top - CLIFF.base) / CLIFF.slope;
  if (x > crest) return Math.max(CLIFF.base, CLIFF.top - (x - crest) * 1.1);
  return Math.max(CLIFF.base, CLIFF.base + CLIFF.slope * (x - CLIFF.x));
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

/** Everything but the river. */
function landAt(x: number, z: number): number {
  let h = natural(x, z);

  // Plaza: the surroundings, and the land the hero camera looks across, settle into the valley floor (only the painted
  // city and the painted cerro rise there); the square and the city's ground are level, a little under the pavement
  // (`city.ts` lays it at `PLAZA.height`) so the two surfaces never cross.
  const ds = Math.hypot(x - PLAZA.x, z - PLAZA.z);
  h = lerp(h, floor(x, z), Math.max(1 - smoothstep(24, 75, ds), heroView(x, z, 1.2, 700)));
  h = lerp(h, PLAZA.height - 0.45 + 0.2 * n4(x / 9, z / 9), cityWeight(x, z));

  // Carved wall: the steep plane of the cliff, `radius` either side of its centre, then the canyon's walls take over
  // (in front of it lies the canyon's floor: the amphitheatre); behind it the hogback's back slope.
  const across = Math.abs(z - CLIFF.z);
  const wall = (1 - smoothstep(CLIFF.radius - 2, CLIFF.radius + 12, across)) * smoothstep(CLIFF.x - 8, CLIFF.x - 1, x) * (1 - smoothstep(CLIFF.x + 50, CLIFF.x + 70, x));
  if (wall > 0) h = lerp(h, cliffPlane(x) + 1.2 * n4(x / 7, z / 7), wall);

  // Camp: flat, slightly dusty clearing.
  const dk = Math.hypot(x - CAMP.x, z - CAMP.z);
  const pad = 1 - smoothstep(CAMP.radius, CAMP.radius + 40, dk);
  if (pad > 0) h = lerp(h, CAMP.height + 0.5 * n4(x / 6, z / 6), pad);

  return h;
}

// ── The river ──────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * The river runs down the valles and the quebrada's floor: it comes out of a side valley on the left early in the
 * valles, meanders along the track and leaves through a side gorge in the canyon's left wall behind the lion stop,
 * before the camp. Its course is a polyline (`RIVER`) with a water level per point that never rises downstream, so the
 * water always lies flat in its bed.
 */
const RIVER_HALF_WIDTH = 4.2;
const RIVER_BANK = 7;
const RIVER_DEPTH = 1.4;
/** Out to this distance the river widens its own valley through the ranges (outside the quebrada). */
const RIVER_VALLEY = 90;

function riverOffset(s: number): number {
  const enter = 1 - smoothstep(30, 82, s);
  const leave = smoothstep(262, 300, s);
  return 13 * Math.sin(s / 29 + 0.6) + 5 * Math.sin(s / 11.5 + 2) - 120 * enter * enter - 130 * leave * leave;
}

export interface RiverPoint {
  x: number;
  z: number;
  /** Water surface height. */
  level: number;
}

/** The river's course, upstream (end of the canyon) last; the levels are set once the grid below is built. */
export const RIVER: readonly RiverPoint[] = (() => {
  const points: RiverPoint[] = [];
  const at = { x: 0, z: 0, rx: 0, rz: 0 };
  for (let s = 22; s <= 306; s += 3) {
    trackPoint(s, at);
    const m = riverOffset(s);
    points.push({ x: at.x + at.rx * m, z: at.z + at.rz * m, level: 0 });
  }
  return points;
})();

/** Coarse grid over the river's segments, so the nearest one is found among a handful. */
const RIVER_GRID = (() => {
  const CELL = 24;
  const reach = RIVER_VALLEY + 2;
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const p of RIVER) {
    minX = Math.min(minX, p.x - reach);
    minZ = Math.min(minZ, p.z - reach);
    maxX = Math.max(maxX, p.x + reach);
    maxZ = Math.max(maxZ, p.z + reach);
  }
  const nx = Math.ceil((maxX - minX) / CELL) + 1;
  const nz = Math.ceil((maxZ - minZ) / CELL) + 1;
  const cells: number[][] = Array.from({ length: nx * nz }, () => []);
  for (let i = 0; i < RIVER.length - 1; i++) {
    const a = RIVER[i];
    const b = RIVER[i + 1];
    const x0 = Math.floor((Math.min(a.x, b.x) - reach - minX) / CELL);
    const x1 = Math.floor((Math.max(a.x, b.x) + reach - minX) / CELL);
    const z0 = Math.floor((Math.min(a.z, b.z) - reach - minZ) / CELL);
    const z1 = Math.floor((Math.max(a.z, b.z) + reach - minZ) / CELL);
    for (let cz = Math.max(0, z0); cz <= Math.min(nz - 1, z1); cz++) for (let cx = Math.max(0, x0); cx <= Math.min(nx - 1, x1); cx++) cells[cz * nx + cx].push(i);
  }
  return { CELL, minX, minZ, nx, nz, cells };
})();

/** Nearest point of the river to (x, z), when it is within `RIVER_VALLEY`: distance and water level there. */
export const RIVER_HIT = { dist: Infinity, level: 0 };
export function river(x: number, z: number): typeof RIVER_HIT {
  RIVER_HIT.dist = Infinity;
  const g = RIVER_GRID;
  const cx = Math.floor((x - g.minX) / g.CELL);
  const cz = Math.floor((z - g.minZ) / g.CELL);
  if (cx < 0 || cz < 0 || cx >= g.nx || cz >= g.nz) return RIVER_HIT;
  for (const i of g.cells[cz * g.nx + cx]) {
    const a = RIVER[i];
    const b = RIVER[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
    const dist = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
    if (dist < RIVER_HIT.dist) {
      RIVER_HIT.dist = dist;
      RIVER_HIT.level = lerp(a.level, b.level, t);
    }
  }
  return RIVER_HIT;
}

// The water sits a little under the land along its course and never climbs on its way downstream (towards index 0).
for (const p of RIVER) p.level = landAt(p.x, p.z) - 0.9;
for (let i = RIVER.length - 2; i >= 0; i--) (RIVER[i] as RiverPoint).level = Math.min(RIVER[i].level, RIVER[i + 1].level);

/** Half-width of the water (world units), for the water surface in `./valley`. */
export const RIVER_WIDTH = RIVER_HALF_WIDTH;

export function heightAt(x: number, z: number): number {
  const h = landAt(x, z);
  const r = river(x, z);
  if (r.dist > RIVER_HALF_WIDTH + RIVER_BANK) return h;
  // banks: the land eases down (or up, as a levee) to just above the water, then the bed drops under it
  const bank = 1 - smoothstep(RIVER_HALF_WIDTH + 1, RIVER_HALF_WIDTH + RIVER_BANK, r.dist);
  const shore = r.level + 0.35 + 0.25 * Math.max(0, r.dist - RIVER_HALF_WIDTH);
  const bed = r.level - RIVER_DEPTH * (1 - smoothstep(0, RIVER_HALF_WIDTH + 1, r.dist) ** 2);
  return lerp(lerp(h, shore, bank), Math.min(shore, bed), 1 - smoothstep(RIVER_HALF_WIDTH - 1, RIVER_HALF_WIDTH + 1.5, r.dist));
}
