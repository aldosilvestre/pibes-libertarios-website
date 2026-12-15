/**
 * Ambient occlusion of a regular height grid, shared by the terrain (`../terrain`) and the lion's panel
 * (`./lion-panel`). Pure maths on typed arrays (no three.js, no DOM), so the build worker (`./build.worker`) runs it off
 * the main thread; `Pause` lets the main-thread fallback hand the thread back between rows.
 */

/** Lets a long loop hand the thread back now and then (the main-thread fallback); a no-op in the worker. */
export type Pause = () => Promise<void> | void;

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071]] as const;

/** Rows `j0`..`j1` of `gridOcclusion` into `out`. */
function occlusionRows(heights: Float32Array, nx: number, nz: number, cell: number, radii: number[], out: Float32Array, j0: number, j1: number): void {
  const samples = DIRS.length * radii.length;
  for (let j = j0; j < j1; j++) {
    for (let i = 0; i < nx; i++) {
      const h0 = heights[j * nx + i];
      let occlusion = 0;
      for (const r of radii) {
        for (const [dx, dz] of DIRS) {
          const x = Math.min(nx - 1, Math.max(0, Math.round(i + dx * r)));
          const z = Math.min(nz - 1, Math.max(0, Math.round(j + dz * r)));
          const rise = (heights[z * nx + x] - h0) / (r * cell);
          if (rise > 0) occlusion += rise / Math.sqrt(1 + rise * rise);
        }
      }
      out[j * nx + i] = Math.max(0, 1 - (occlusion / samples) * 1.6);
    }
  }
}

/**
 * Ambient occlusion of a regular height grid (`nx` × `nz` samples, `cell` apart): for every sample, how high the
 * surroundings rise around it (mean sine of the elevation angle towards 8 directions at each radius, in cells).
 * 1 = open, lower = enclosed. Build time only.
 */
export function gridOcclusion(heights: Float32Array, nx: number, nz: number, cell: number, radii: number[]): Float32Array {
  const out = new Float32Array(nx * nz);
  occlusionRows(heights, nx, nz, cell, radii, out, 0, nz);
  return out;
}

/** `gridOcclusion` in slices of rows with a `pause` between them (same result). */
export async function gridOcclusionAsync(heights: Float32Array, nx: number, nz: number, cell: number, radii: number[], pause: Pause): Promise<Float32Array> {
  const out = new Float32Array(nx * nz);
  // about 200 000 taps per slice (a few ms)
  const rows = Math.max(1, Math.floor(200000 / (nx * radii.length * DIRS.length)));
  for (let j = 0; j < nz; j += rows) {
    occlusionRows(heights, nx, nz, cell, radii, out, j, Math.min(nz, j + rows));
    await pause();
  }
  return out;
}
