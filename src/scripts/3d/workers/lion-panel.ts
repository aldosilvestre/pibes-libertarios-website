/**
 * The lion stop's carved panel as data (`../lion-scene`): the relief sculpted from the mask (`../lion-relief`), the
 * panel's height field round it (weathered outline, grain, chisel strokes, pitting), the detail texture the shader
 * reads (normal along u / v, ambient occlusion of the recesses, the carving's and the face's masks) and the mesh on
 * the wall that follows the same heights. Pure maths on typed arrays (no three.js, no DOM): the build worker
 * (`./build.worker`) runs it off the main thread, which only decodes the mask before and wraps the arrays after.
 */
import { CLIFF, cliffPlane } from '../field';
import { sculptLion } from '../lion-relief';
import { createNoise, smoothstep } from '../noise';
import type { Tier } from '../runtime';
import { gridOcclusionAsync, type Pause } from './grid';

const noise = createNoise(83);
const strokes = createNoise(89);
const pits = createNoise(97);

/** The artwork's size in pixels (its aspect sets the carving's). */
export const ART = { w: 894, h: 1068 } as const;
export const PANEL = { w: 33, h: 37 } as const; // world units across / along the slope (a narrow margin: the lion fills it)
const LION = { w: 26, h: (26 * ART.h) / ART.w, v: 0.2 }; // the carving, and how far above the panel's centre

type V3 = readonly [number, number, number];

/** Wall frame: u = along the wall (+z, the camera's right), v = up the slope, n = out of the wall, as plain numbers. */
export const WALL: { u: V3; v: V3; n: V3; centre: V3 } = (() => {
  const slope = CLIFF.slope;
  const length = Math.hypot(1, slope);
  const u: V3 = [0, 0, 1];
  const v: V3 = [1 / length, slope / length, 0];
  const n: V3 = [-slope / length, 1 / length, 0];
  // Panel centre: 25 units up the cliff, standing just proud of its plane (the terrain has ±1.2 of bumps).
  const cx = CLIFF.x + 25 / CLIFF.slope;
  const centre: V3 = [cx + n[0] * 1.9, cliffPlane(cx) + n[1] * 1.9, CLIFF.z + n[2] * 1.9];
  return { u, v, n, centre };
})();

/** World units per sample of the panel's height field (and of its detail texture). */
export const lionTexel = (tier: Tier) => (tier === 'high' ? 0.068 : 0.1);

/** Samples of the mask the relief is sculpted at (`w` × `h`). */
export function lionMaskSize(tier: Tier): { w: number; h: number } {
  const texel = lionTexel(tier);
  return { w: Math.round(LION.w / texel), h: Math.round(LION.h / texel) };
}

export interface LionPanel {
  /** Detail texture, RGBA bytes, `tw` × `th`, rows from the bottom. */
  data: Uint8Array;
  tw: number;
  th: number;
  positions: Float32Array;
  normals: Float32Array;
  /** Per vertex ambient occlusion. */
  ao: Float32Array;
  index: Uint32Array;
}

/** `alpha`: the mask's alpha at `lionMaskSize(tier)` samples, row 0 at the top. */
export async function buildLionPanel(tier: Tier, alpha: Float32Array, pause: Pause): Promise<LionPanel> {
  const high = tier === 'high';
  const texel = lionTexel(tier);
  const tw = Math.round(PANEL.w / texel);
  const th = Math.round(PANEL.h / texel);
  const { w: lw, h: lh } = lionMaskSize(tier);
  const relief = sculptLion(alpha, lw, lh);
  await pause();

  // --- the panel's height field, rows from the bottom (texture order) ------------------------------------------
  const field = new Float32Array(tw * th);
  const head = new Float32Array(tw * th);
  const face = new Float32Array(tw * th);
  const cavity = new Float32Array(tw * th);
  /** Relief sample (bilinear) at panel coordinates, 0 outside the carving's box. */
  const sample = (values: Float32Array, u: number, v: number): number => {
    const fx = (u / LION.w + 0.5) * (lw - 1);
    const fy = (0.5 - (v - LION.v) / LION.h) * (lh - 1);
    if (fx < 0 || fy < 0 || fx >= lw - 1 || fy >= lh - 1) return 0;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const i = y0 * lw + x0;
    return (values[i] * (1 - tx) + values[i + 1] * tx) * (1 - ty) + (values[i + lw] * (1 - tx) + values[i + lw + 1] * tx) * ty;
  };
  /** Chisel strokes: shallow parallel grooves, each patch of the panel cut from its own direction. */
  const chisel = (u: number, v: number): number => {
    const cu = Math.floor(u / 2.6);
    const cv = Math.floor(v / 2.6);
    const a = (strokes(cu * 0.71 + 0.3, cv * 0.53 + 0.7) + 1) * Math.PI;
    return 0.035 * Math.sin((u * Math.cos(a) + v * Math.sin(a)) * 5.7 + strokes(cu * 1.3, cv * 1.7) * 6);
  };
  for (let j = 0; j < th; j++) {
    const v = -PANEL.h / 2 + (j + 0.5) * texel;
    for (let i = 0; i < tw; i++) {
      const u = -PANEL.w / 2 + (i + 0.5) * texel;
      // a weathered outline: rounded corners, eaten into by the wind
      const pu = Math.abs(u) / (PANEL.w / 2);
      const pv = Math.abs(v) / (PANEL.h / 2);
      const e = (pu ** 6 + pv ** 6) ** (1 / 6) + 0.05 * noise(u * 0.22, v * 0.22) + 0.02 * noise(u * 0.9, v * 0.9);
      const rim = -3.6 * smoothstep(0.86, 1, e);
      const carved = sample(relief.height, u, v);
      const mask = sample(relief.head, u, v);
      const grain = 0.1 * noise(u * 0.9, v * 0.9) + 0.035 * noise(u * 4.2 + 5, v * 4.2);
      // weathering: the panel round the carving is pitted; the carving is dressed smooth (fine noise would only turn
      // into speckle from the camera), with a broad unevenness of the stone left on it
      const pit = -0.09 * smoothstep(0.35, 0.8, pits(u * 2.3, v * 2.3)) * (1 - mask);
      const swell = 0.06 * noise(u * 0.32 + 3.1, v * 0.32 - 1.7) * mask;
      field[j * tw + i] = rim + (grain + chisel(u, v)) * (1 - 0.94 * mask) + carved + pit + swell;
      head[j * tw + i] = mask;
      face[j * tw + i] = sample(relief.face, u, v);
      cavity[j * tw + i] = sample(relief.cavity, u, v);
    }
    if (j % 64 === 63) await pause();
  }
  await pause();

  // --- detail texture: normal along u / v, ambient occlusion, the carving's mask ---------------------------------
  const occlusion = await gridOcclusionAsync(field, tw, th, texel, high ? [2, 5, 11, 24] : [1, 3, 7, 16], pause);
  const data = new Uint8Array(tw * th * 4);
  const at = (i: number, j: number) => field[Math.min(th - 1, Math.max(0, j)) * tw + Math.min(tw - 1, Math.max(0, i))];
  for (let j = 0; j < th; j++) {
    for (let i = 0; i < tw; i++) {
      const nx = -(at(i + 1, j) - at(i - 1, j)) / (2 * texel);
      const ny = -(at(i, j + 1) - at(i, j - 1)) / (2 * texel);
      const inv = 1 / Math.hypot(nx, ny, 1);
      const o = (j * tw + i) * 4;
      data[o] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round(Math.min(1, occlusion[j * tw + i]) * (1 - 0.85 * cavity[j * tw + i]) * 255);
      data[o + 3] = Math.round(Math.min(1, 0.5 * head[j * tw + i] + 0.5 * Math.min(head[j * tw + i], face[j * tw + i])) * 255);
    }
  }
  await pause();

  // --- the mesh: a grid on the wall following the same heights -----------------------------------------------
  const cell = high ? 0.17 : 0.26;
  const nu = Math.round(PANEL.w / cell) + 1;
  const nv = Math.round(PANEL.h / cell) + 1;
  const du = PANEL.w / (nu - 1);
  const dv = PANEL.h / (nv - 1);
  /** Field height (bilinear) at panel coordinates. */
  const heightOf = (u: number, v: number): number => {
    const fx = Math.min(tw - 1.001, Math.max(0, (u + PANEL.w / 2) / texel - 0.5));
    const fy = Math.min(th - 1.001, Math.max(0, (v + PANEL.h / 2) / texel - 0.5));
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const k = y0 * tw + x0;
    return (field[k] * (1 - tx) + field[k + 1] * tx) * (1 - ty) + (field[k + tw] * (1 - tx) + field[k + tw + 1] * tx) * ty;
  };
  const heights = new Float32Array(nu * nv);
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) heights[j * nu + i] = heightOf(-PANEL.w / 2 + i * du, -PANEL.h / 2 + j * dv);
  const positions = new Float32Array(nu * nv * 3);
  const normals = new Float32Array(nu * nv * 3);
  const [cx, cy, cz] = WALL.centre;
  const [ux, uy, uz] = WALL.u;
  const [vx, vy, vz] = WALL.v;
  const [wx, wy, wz] = WALL.n;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const u = -PANEL.w / 2 + i * du;
      const v = -PANEL.h / 2 + j * dv;
      const k = j * nu + i;
      const h = heights[k];
      // centre + u·U + v·V + h·N, added in that order (as three's `addScaledVector` does)
      let px = cx;
      let py = cy;
      let pz = cz;
      px += ux * u;
      py += uy * u;
      pz += uz * u;
      px += vx * v;
      py += vy * v;
      pz += vz * v;
      px += wx * h;
      py += wy * h;
      pz += wz * h;
      positions.set([px, py, pz], k * 3);
      const hu = (heights[j * nu + Math.min(nu - 1, i + 1)] - heights[j * nu + Math.max(0, i - 1)]) / (du * (Math.min(nu - 1, i + 1) - Math.max(0, i - 1)));
      const hv = (heights[Math.min(nv - 1, j + 1) * nu + i] - heights[Math.max(0, j - 1) * nu + i]) / (dv * (Math.min(nv - 1, j + 1) - Math.max(0, j - 1)));
      // N − hu·U − hv·V, normalised (as three's `normalize`: × 1 / length)
      let nx = wx;
      let ny = wy;
      let nz = wz;
      nx += ux * -hu;
      ny += uy * -hu;
      nz += uz * -hu;
      nx += vx * -hv;
      ny += vy * -hv;
      nz += vz * -hv;
      const scale = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      normals.set([nx * scale, ny * scale, nz * scale], k * 3);
    }
    if (j % 64 === 63) await pause();
  }
  const index = new Uint32Array((nu - 1) * (nv - 1) * 6);
  let o = 0;
  for (let j = 0; j < nv - 1; j++) {
    for (let i = 0; i < nu - 1; i++) {
      const a = j * nu + i;
      const b = a + 1;
      const c = a + nu;
      const d = c + 1;
      // u = +z, v = up the slope, n = out of the wall: counter-clockwise seen from the front is (u × v) = +n
      index.set([a, b, c, b, d, c], o);
      o += 6;
    }
  }
  // the rim and the larger recesses catch less sky (the texture carries the fine ones)
  const ao = await gridOcclusionAsync(heights, nu, nv, cell, high ? [6, 14] : [4, 9], pause);
  return { data, tw, th, positions, normals, ao, index };
}
