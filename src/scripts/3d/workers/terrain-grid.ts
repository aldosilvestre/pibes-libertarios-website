/**
 * The terrain's mesh data (`../terrain`): heights sampled from `../field`, smooth normals, the places each vertex
 * belongs to and the baked ambient occlusion. Pure maths on typed arrays, run by the build worker (`./build.worker`)
 * so the main thread only wraps the arrays in a geometry.
 */
import type { Tier } from '../runtime';
import { heightAt, river, RIVER_WIDTH, zonesAt, type Zones } from '../field';
import { smoothstep } from '../noise';
import { gridOcclusionAsync, type Pause } from './grid';

export const TERRAIN = { x0: -400, z0: -450, size: 640 } as const;

/** Quads along each side of the terrain grid. */
export const terrainSegments = (tier: Tier) => (tier === 'high' ? 210 : 110);

export interface TerrainGrid {
  positions: Float32Array;
  normals: Float32Array;
  /** Per vertex: share of the valles, of the quebrada, nearness of the river. */
  zone: Float32Array;
  /** Per vertex ambient occlusion. */
  ao: Float32Array;
  index: Uint32Array;
}

export async function buildTerrainGrid(tier: Tier, pause: Pause): Promise<TerrainGrid> {
  const high = tier === 'high';
  const segments = terrainSegments(tier);
  const n = segments + 1;
  const cell = TERRAIN.size / segments;
  // one sample more on every side, so every vertex gets central differences for its normal
  const m = n + 2;
  const grid = new Float32Array(m * m);
  const positions = new Float32Array(n * n * 3);
  const normals = new Float32Array(n * n * 3);
  const heights = new Float32Array(n * n);
  const zone = new Float32Array(n * n * 3);
  const zones: Zones = { city: 0, valley: 0, quebrada: 0, camp: 0 };

  // heights (in slices of rows) and the places each vertex belongs to
  for (let j = 0; j < m; j++) {
    for (let i = 0; i < m; i++) grid[j * m + i] = heightAt(TERRAIN.x0 + (i - 1) * cell, TERRAIN.z0 + (j - 1) * cell);
    if (j % 24 === 23) await pause();
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = TERRAIN.x0 + i * cell;
      const z = TERRAIN.z0 + j * cell;
      const k = j * n + i;
      const g = (j + 1) * m + i + 1;
      const h = grid[g];
      heights[k] = h;
      positions.set([x, h, z], k * 3);
      // central differences of the height function: smoother than face normals
      const dx = grid[g + 1] - grid[g - 1];
      const dz = grid[g + m] - grid[g - m];
      const inv = 1 / Math.hypot(dx, 2 * cell, dz);
      normals.set([-dx * inv, 2 * cell * inv, -dz * inv], k * 3);
      zonesAt(x, z, zones);
      const wet = 1 - smoothstep(RIVER_WIDTH - 1, RIVER_WIDTH + 12, river(x, z).dist);
      zone.set([zones.valley, zones.quebrada, wet], k * 3);
    }
    if (j % 24 === 23) await pause();
  }
  const index = new Uint32Array(segments * segments * 6);
  let k = 0;
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      index.set([a, c, b, b, c, d], k);
      k += 6;
    }
  }
  const ao = await gridOcclusionAsync(heights, n, n, cell, high ? [1, 2, 4] : [1, 2], pause);
  return { positions, normals, zone, ao, index };
}
