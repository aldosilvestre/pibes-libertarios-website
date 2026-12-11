/**
 * The valles' own life (odd/tasks/threejs-gsap.md S12): lines of Lombardy poplars (álamos) along the parcels and the
 * river, and the river's water. The fields and vineyards are painted on the ground by the terrain shader; the poplars
 * stand on the parcel edges it draws (same grid: 38 × 24 units, turned 30°).
 *
 *  - poplars: a slim column of foliage on a short trunk, its clumps pushed out with noise, darker inside and lower down,
 *    lit tips; every tree a little different in size and hue (green, a few turning gold). One InstancedMesh
 *  - water: a ribbon along `RIVER` at its water level: murky olive-brown water that mirrors the sky more at grazing
 *    angles (Fresnel), a sun glint and slow ripples. Fogged like the land; reduced motion = still ripples
 *  - tier 'low': fewer, simpler trees; the same water
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  InstancedMesh,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  Vector2,
  type Material,
} from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { heightAt, river, RIVER, RIVER_WIDTH, SPINE, zonesAt, type Zones } from './field';
import { SCENE_PARS, sceneUniforms } from './moments/shared';
import { createNoise, createRandom } from './noise';
import type { Tier } from './runtime';

/** The parcels of the terrain shader: grid size and its turn (cos, sin of 30°). */
const PARCEL = { w: 38, h: 24, c: 0.8660254, s: 0.5 } as const;

/**
 * A Lombardy poplar, 1 unit tall at scale 1 (×11–17 in the world): a short trunk, then a slim column of foliage, widest a
 * third of the way up and closing to a point, its surface broken into clumps of leaves (deeper hollows are darker).
 */
function poplarGeometry(radial: number, rows: number, seed: number): BufferGeometry {
  const profile: Vector2[] = [];
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const crown = Math.min(1, Math.max(0, (t - 0.07) / 0.93));
    const r = t < 0.07 ? 0.014 : 0.085 * Math.sin(Math.PI * Math.min(1, 0.12 + crown * 0.88)) ** 0.6 * (1 - 0.3 * crown);
    profile.push(new Vector2(Math.max(0.001, r), t));
  }
  const lathe = new LatheGeometry(profile, radial);
  lathe.deleteAttribute('uv');
  lathe.deleteAttribute('normal');
  const geometry = mergeVertices(lathe);
  lathe.dispose();
  const noise = createNoise(seed);
  const position = geometry.attributes.position;
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const a = Math.atan2(z, x);
    const crown = y > 0.07 ? 1 : 0;
    // clumps of leaves: the surface pushed in and out at two scales
    const clump = 0.42 * noise(Math.cos(a) * 1.4 + y * 2, Math.sin(a) * 1.4 + y * 11) + 0.2 * noise(Math.cos(a) * 3 + y * 7, Math.sin(a) * 3 - y * 23);
    const k = 1 + crown * clump;
    position.setXYZ(i, x * k, y, z * k);
    // hollows between the clumps are dark, the clumps' crowns and the sunny top lighter; the trunk is bark grey
    const light = crown ? (0.42 + 0.5 * Math.max(0, Math.min(1, 0.5 + clump * 1.4))) * (0.78 + 0.32 * y) : 0.4;
    colors.set(crown ? [light, light, light] : [light * 1.1, light, light * 0.92], i * 3);
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Water shading for MeshBasicMaterial (so it keeps the scene's fog): base colour, sky mirror, glint, ripples. */
function waterMaterial(): Material {
  const material = new MeshBasicMaterial({ color: 0xffffff });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sceneUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorld;\nvarying vec3 vView;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorld = (modelMatrix * vec4(position, 1.0)).xyz;\nvView = (modelViewMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${SCENE_PARS}\nvarying vec3 vWorld;\nvarying vec3 vView;`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          // ripples: two slow drifting wave trains tilt the normal a little
          vec2 p = vWorld.xz;
          float t = uTime;
          vec2 slope = vec2(cos(p.x * 0.9 + p.y * 0.4 + t * 1.3), cos(p.y * 1.1 - p.x * 0.3 - t * 1.1)) * 0.06
                     + vec2(cos(p.x * 2.7 - p.y * 1.9 + t * 2.1), cos(p.y * 2.3 + p.x * 1.7 + t * 1.7)) * 0.025;
          vec3 nWorld = normalize(vec3(-slope.x, 1.0, -slope.y));
          vec3 n = normalize((viewMatrix * vec4(nWorld, 0.0)).xyz);
          vec3 v = normalize(-vView);
          float fresnel = 0.04 + 0.96 * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 5.0);
          vec3 deep = vec3(0.045, 0.05, 0.035);                       // murky olive-brown water
          vec3 sky = uSkyColor * 0.55 + uSunColor * 0.06;              // the evening sky it mirrors
          vec3 col = mix(deep + uSunColor * 0.012, sky, fresnel);
          vec3 h = normalize(uSunView + v);
          col += uSunColor * pow(max(dot(n, h), 0.0), 180.0) * 0.6;   // glint of the low sun
          diffuseColor.rgb = col;
        }`,
      );
  };
  material.customProgramCacheKey = () => 'river-water';
  return material;
}

/** The river's water: a ribbon along its course at the water level, a little wider than the channel's floor. */
function waterGeometry(): BufferGeometry {
  const count = RIVER.length;
  const positions = new Float32Array(count * 2 * 3);
  const half = RIVER_WIDTH + 0.7;
  for (let i = 0; i < count; i++) {
    const a = RIVER[Math.max(0, i - 1)];
    const b = RIVER[Math.min(count - 1, i + 1)];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l = Math.hypot(dx, dz) || 1;
    const rx = -dz / l;
    const rz = dx / l;
    const p = RIVER[i];
    positions.set([p.x - rx * half, p.level, p.z - rz * half, p.x + rx * half, p.level, p.z + rz * half], i * 6);
  }
  const index: number[] = [];
  for (let i = 0; i < count - 1; i++) {
    const a = i * 2;
    index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Distance from (x, z) to the flight's ground track (the trees keep clear of the cameras' low passes). */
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

export function createValley(tier: Tier): Group {
  const high = tier === 'high';
  const group = new Group();
  const random = createRandom(211);
  const zones: Zones = { city: 0, valley: 0, quebrada: 0, camp: 0 };

  // --- poplars: along the long edges of some parcels, and along the river ------------------------------------
  const spots: Array<[number, number]> = [];
  /** A good spot for a poplar: valles ground, flat and low, off the water, clear of the cameras' track. */
  const fits = (x: number, z: number): boolean => {
    const y = heightAt(x, z);
    if (y > 10.5) return false;
    zonesAt(x, z, zones);
    if (zones.valley < 0.65) return false;
    const slope = Math.hypot(heightAt(x + 2, z) - y, heightAt(x, z + 2) - y) / 2;
    if (slope > 0.12) return false;
    const r = river(x, z).dist;
    return r > RIVER_WIDTH + 2.5 && trackDistance(x, z) > 24;
  };
  // windbreaks: rows along the parcels' long edges (q.y = k · h), in runs of a few parcels
  const pick = createNoise(223);
  for (let k = -14; k <= 14; k++) {
    for (let q = -340; q <= 340; q += 5.2) {
      if (pick(k * 1.7, q / 60) < 0.05) continue; // whole runs of the row left bare
      const qy = k * PARCEL.h;
      const qx = q + (random() - 0.5) * 1.2;
      const x = PARCEL.c * qx - PARCEL.s * qy;
      const z = PARCEL.s * qx + PARCEL.c * qy;
      if (x < -330 || x > 120 || z < -380 || z > 120) continue;
      if (fits(x, z)) spots.push([x, z]);
    }
  }
  // the river's banks: loose lines of poplars with gaps
  for (let i = 0; i < RIVER.length - 1; i++) {
    const a = RIVER[i];
    const b = RIVER[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l = Math.hypot(dx, dz) || 1;
    for (const side of [-1, 1]) {
      if (pick(i / 6, side * 5) < -0.1) continue;
      const off = RIVER_WIDTH + 4 + random() * 2;
      const x = a.x + (-dz / l) * off * side;
      const z = a.z + (dx / l) * off * side;
      if (fits(x, z)) spots.push([x, z]);
    }
  }
  const max = high ? 340 : 140;
  // thin out evenly when there are more spots than the budget
  const step = Math.max(1, spots.length / max);
  const chosen: Array<[number, number]> = [];
  for (let f = 0; f < spots.length && chosen.length < max; f += step) chosen.push(spots[Math.floor(f)]);

  const trees = new InstancedMesh(
    poplarGeometry(high ? 8 : 6, high ? 12 : 8, 227),
    new MeshLambertMaterial({ color: 0xffffff, vertexColors: true }),
    Math.max(1, chosen.length),
  );
  const dummy = new Object3D();
  const color = new Color();
  chosen.forEach(([x, z], i) => {
    dummy.position.set(x, heightAt(x, z) - 0.3, z);
    dummy.rotation.set((random() - 0.5) * 0.05, random() * Math.PI * 2, (random() - 0.5) * 0.05);
    const tall = 11 + random() * 6;
    dummy.scale.set(tall * (0.85 + random() * 0.3), tall, tall * (0.85 + random() * 0.3));
    dummy.updateMatrix();
    trees.setMatrixAt(i, dummy.matrix);
    // mostly deep summer green, one in six turning gold
    const gold = random() < 0.16;
    trees.setColorAt(i, gold ? color.setHSL(0.12 + random() * 0.03, 0.62, 0.42 + random() * 0.08) : color.setHSL(0.21 + random() * 0.05, 0.42 + random() * 0.12, 0.2 + random() * 0.06));
  });
  trees.count = chosen.length;
  trees.castShadow = high;
  trees.receiveShadow = false;
  group.add(trees);

  // --- the river's water ----------------------------------------------------------------------------------------
  const water = new Mesh(waterGeometry(), waterMaterial());
  water.receiveShadow = false;
  group.add(water);
  return group;
}
