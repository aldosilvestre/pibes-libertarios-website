/**
 * The world's heavy CPU work as pure jobs (typed arrays in, typed arrays out; no three.js, no DOM): run by the build
 * worker (`./build.worker`) or, where workers fail, on the main thread with pauses (`./client`). Same code, same result.
 */
import type { Tier } from '../runtime';
import type { Pause } from './grid';
import { buildLionPanel } from './lion-panel';
import { barkData, cloudNoiseData, normalData, stoneData } from './maps';
import { buildTerrainGrid } from './terrain-grid';

export const JOBS = {
  terrain: (tier: Tier, pause: Pause) => buildTerrainGrid(tier, pause),
  lion: ({ tier, alpha }: { tier: Tier; alpha: Float32Array }, pause: Pause) => buildLionPanel(tier, alpha, pause),
  bark: async (size: number) => barkData(size),
  stone: async (size: number) => stoneData(size),
  clouds: async (size: number) => cloudNoiseData(size),
  normals: async ({ height, w, h, strength, wrap }: { height: Float32Array; w: number; h: number; strength: number; wrap: boolean }) =>
    normalData(height, w, h, strength, wrap),
};

export type JobKind = keyof typeof JOBS;
export type JobArgs<K extends JobKind> = Parameters<(typeof JOBS)[K]>[0];
export type JobResult<K extends JobKind> = Awaited<ReturnType<(typeof JOBS)[K]>>;

/** Buffers of the typed arrays in `value` (itself or one level of its fields): moved, not copied, between threads. */
export function buffersOf(value: unknown): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  const add = (v: unknown) => {
    if (ArrayBuffer.isView(v) && v.buffer instanceof ArrayBuffer && !out.includes(v.buffer)) out.push(v.buffer);
  };
  add(value);
  if (value && typeof value === 'object' && !ArrayBuffer.isView(value)) Object.values(value).forEach(add);
  return out;
}

export function runJob<K extends JobKind>(kind: K, args: JobArgs<K>, pause: Pause): Promise<JobResult<K>> {
  return (JOBS[kind] as (args: JobArgs<K>, pause: Pause) => Promise<JobResult<K>>)(args, pause);
}
