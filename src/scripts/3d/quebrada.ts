/**
 * The quebrada's eroded towers (odd/tasks/threejs-gsap.md S12): free-standing columns of sandstone left on the canyon's
 * floor near its walls, like the "castillos" of the Quebrada de las Conchas. They share the terrain's rock shader with
 * the quebrada's colours, so their beds of red, ochre, cream and grey-green carry on from the walls behind them.
 *
 *  - each tower: a column of beds, hard ones standing out and soft ones worn back, tapering upwards; an irregular
 *    cross-section; some keep a wider capstone (a hoodoo), the others end in a worn dome
 *  - placed on the floor close to the walls, clear of the river, of the cameras' track, of the view from the lion stop
 *    to the carving and of the camp; built once in world coordinates as one mesh (one draw call)
 *  - tier 'low': fewer towers with fewer sides and rings, no shadows
 */
import { BufferAttribute, BufferGeometry, Mesh } from 'three';
import { CAMP, canyonEdge, divideDistance, heightAt, river, SPINE, zonesAt, type Zones } from './field';
import { createNoise, createRandom, smoothstep } from './noise';
import type { Tier } from './runtime';
import { createRockMaterial } from './terrain';

/** One tower's rings and sides, appended to the shared arrays. */
function tower(
  positions: number[],
  indices: number[],
  x: number,
  z: number,
  height: number,
  radius: number,
  cap: boolean,
  sides: number,
  ringsPerUnit: number,
  seed: number,
): void {
  const noise = createNoise(seed);
  const base = heightAt(x, z) - 2;
  const rings = Math.max(6, Math.round((height + 2) * ringsPerUnit));
  const start = positions.length / 3;
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const y = base + t * (height + 2);
    // beds ≈ 2.4 units thick, dipping like the shader's strata: hard beds stand out, soft ones are worn back
    const bed = (y * 0.42 + 0.16 * x - 0.11 * z) % 1;
    const f = bed < 0 ? bed + 1 : bed;
    const ledge = smoothstep(0, 0.25, f) - smoothstep(0.65, 1, f);
    let r = radius * (1 - 0.42 * t) * (0.9 + 0.16 * ledge);
    // the top: a capstone wider than the neck under it, or a worn dome
    if (cap) r *= t > 0.9 ? 1.35 : 1 - 0.25 * smoothstep(0.7, 0.9, t);
    else r *= Math.sqrt(Math.max(0, 1 - smoothstep(0.82, 1, t) ** 2));
    if (i === rings) r = 0.001;
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const rr = r * (1 + 0.26 * noise(Math.cos(a) * 1.3 + seed, Math.sin(a) * 1.3 + y / 9) + 0.08 * noise(a * 3, y / 2.5));
      positions.push(x + Math.cos(a) * rr, y, z + Math.sin(a) * rr);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let k = 0; k < sides; k++) {
      const a = start + i * sides + k;
      const b = start + i * sides + ((k + 1) % sides);
      const c = a + sides;
      const d = b + sides;
      indices.push(a, c, b, b, c, d);
    }
  }
}

function trackDistance(x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < SPINE.length - 1; i++) {
    const [ax, az] = SPINE[i];
    const [bx, bz] = SPINE[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

export function createQuebrada(tier: Tier): Mesh {
  const high = tier === 'high';
  const random = createRandom(307);
  const zones: Zones = { city: 0, valley: 0, quebrada: 0, camp: 0 };
  const count = high ? 24 : 12;
  const placed: Array<[number, number, number]> = [];
  for (let tries = 0; tries < 4000 && placed.length < count; tries++) {
    const x = -300 + random() * 220;
    const z = -260 + random() * 190;
    zonesAt(x, z, zones);
    if (zones.quebrada < 0.85) continue;
    if (divideDistance(x, z) > -36) continue; // none at the quebrada's mouth: they stand where its walls are tall
    const edge = canyonEdge(x, z);
    if (edge < -11 || edge > 3) continue; // on the floor, near the foot of a wall
    if (river(x, z).dist < 11) continue;
    if (trackDistance(x, z) < 19) continue;
    if (x > -182 && x < -100 && z > -198 && z < -138) continue; // the view from the lion stop to the carving
    if (Math.hypot(x - CAMP.x, z - CAMP.z) < 45) continue;
    const radius = 2.6 + random() * 3.4;
    if (placed.some(([px, pz, pr]) => Math.hypot(x - px, z - pz) < pr + radius + 4)) continue;
    placed.push([x, z, radius]);
  }
  const positions: number[] = [];
  const indices: number[] = [];
  placed.forEach(([x, z, radius], i) => {
    tower(positions, indices, x, z, 11 + random() * 20, radius, random() < 0.45, high ? 14 : 8, high ? 1.6 : 0.8, 311 + i * 7);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const mesh = new Mesh(geometry, createRockMaterial({ bump: high ? 4 : 3, low: !high, ledges: true, zone: [0, 1] }));
  mesh.castShadow = high;
  mesh.receiveShadow = high;
  return mesh;
}
