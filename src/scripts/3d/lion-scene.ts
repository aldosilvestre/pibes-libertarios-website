/**
 * Lion stop: the brand lion carved in relief on a dressed panel of the cliff.
 *
 *  - the relief is a heightfield derived from `src/assets/brand/lion-mask.png` (alpha = lion): the silhouette is
 *    softened with box blurs into a rounded, bevelled bas-relief, the face's openings stay recessed
 *  - the panel is a grid laid on the inclined wall (see `CLIFF`); its rim sinks back into the rock so it reads as a
 *    chiselled tablet, and the same rock shader as the terrain keeps the strata and colours continuous
 *  - low raking sunlight (see atmosphere) and the sun shadow map do the rest: the carving is all about shading
 *  - tier 'low' (phones): a quarter of the vertices, no shadows
 */
import { BufferAttribute, BufferGeometry, Mesh, Vector3 } from 'three';
import lionMaskUrl from '../../assets/brand/lion-mask.png?url';
import { CLIFF, cliffPlane } from './field';
import { createNoise, smoothstep } from './noise';
import type { Tier } from './runtime';
import { createRockMaterial } from './terrain';

const noise = createNoise(83);

const PANEL = { w: 44, h: 50 }; // world units across / along the slope
const LION = { w: 24, h: (24 * 1068) / 894 }; // the carving, same aspect as the artwork
const RELIEF = 3; // how far the lion stands out of the panel

/** Wall frame: u = along the wall (+z), v = up the slope, n = out of the wall. */
export const wall = (() => {
  const slope = CLIFF.slope;
  const length = Math.hypot(1, slope);
  const u = new Vector3(0, 0, 1);
  const v = new Vector3(1 / length, slope / length, 0);
  const n = new Vector3(-slope / length, 1 / length, 0);
  // Panel centre: up the wall, standing just proud of the terrain plane (the terrain has ±1.2 of bumps).
  const cx = CLIFF.x + 12;
  const centre = new Vector3(cx, cliffPlane(cx), CLIFF.z).addScaledVector(n, 1.9);
  return { u, v, n, centre };
})();

/** Three passes of a box blur ≈ a gaussian; returns a new array. */
function blur(source: Float32Array, w: number, h: number, radius: number): Float32Array {
  const pass = (from: Float32Array, to: Float32Array, horizontal: boolean) => {
    const length = horizontal ? w : h;
    const lines = horizontal ? h : w;
    const stride = horizontal ? 1 : w;
    const lineStride = horizontal ? w : 1;
    for (let line = 0; line < lines; line++) {
      const base = line * lineStride;
      let sum = 0;
      for (let i = -radius; i <= radius; i++) sum += from[base + Math.min(length - 1, Math.max(0, i)) * stride];
      for (let i = 0; i < length; i++) {
        to[base + i * stride] = sum / (radius * 2 + 1);
        sum += from[base + Math.min(length - 1, i + radius + 1) * stride] - from[base + Math.max(0, i - radius) * stride];
      }
    }
  };
  const out = new Float32Array(source);
  const tmp = new Float32Array(source.length);
  for (let i = 0; i < 3; i++) {
    pass(out, tmp, true);
    pass(tmp, out, false);
  }
  return out;
}

/** Lion silhouette → relief heights and a moat (a shallow trench round the silhouette), both in [0, 1], at `w` × `h` samples. */
async function loadRelief(w: number, h: number): Promise<{ relief: Float32Array; moat: Float32Array }> {
  const image = new Image();
  image.src = lionMaskUrl;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(image, 0, 0, w, h);
  const pixels = g.getImageData(0, 0, w, h).data;
  const mask = new Float32Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = pixels[i * 4 + 3] / 255; // the alpha channel is the lion

  const edge = blur(mask, w, h, Math.max(1, Math.round(w / 220)));
  const round = blur(mask, w, h, Math.round(w / 48));
  const wide = blur(mask, w, h, Math.round(w / 26));
  const relief = new Float32Array(w * h);
  const moat = new Float32Array(w * h);
  for (let i = 0; i < relief.length; i++) {
    relief[i] = 0.62 * smoothstep(0.32, 0.68, edge[i]) + 0.38 * smoothstep(0.1, 0.9, round[i]) * edge[i];
    moat[i] = smoothstep(0.04, 0.4, wide[i]) * (1 - smoothstep(0.2, 0.7, edge[i]));
  }
  return { relief, moat };
}

export async function createLionStop(tier: Tier): Promise<Mesh> {
  const high = tier === 'high';
  const reliefW = high ? 384 : 192;
  const reliefH = Math.round((reliefW * 1068) / 894);
  const { relief, moat } = await loadRelief(reliefW, reliefH);

  const cell = high ? 0.17 : 0.34;
  const nu = Math.round(PANEL.w / cell) + 1;
  const nv = Math.round(PANEL.h / cell) + 1;
  const du = PANEL.w / (nu - 1);
  const dv = PANEL.h / (nv - 1);

  /** Bilinear sample of a relief-sized field at wall coordinates (0 outside the carving's box). */
  const sample = (field: Float32Array, u: number, v: number): number => {
    const fx = (u / LION.w + 0.5) * (reliefW - 1);
    const fy = (0.5 - v / LION.h) * (reliefH - 1);
    if (fx < 0 || fy < 0 || fx >= reliefW - 1 || fy >= reliefH - 1) return 0;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const i = y0 * reliefW + x0;
    return (field[i] * (1 - tx) + field[i + 1] * tx) * (1 - ty) + (field[i + reliefW] * (1 - tx) + field[i + reliefW + 1] * tx) * ty;
  };
  const lionAt = (u: number, v: number) => sample(relief, u, v);

  /** Height of the panel surface along the wall normal. */
  const heightAt = (u: number, v: number): number => {
    const e = Math.max(Math.abs(u) / (PANEL.w / 2), Math.abs(v) / (PANEL.h / 2)) + 0.035 * noise(u * 0.35, v * 0.35);
    const rim = -3.6 * smoothstep(0.84, 1, e);
    const groove = -0.22 * Math.exp(-(((e - 0.78) / 0.014) ** 2));
    const grain = 0.1 * noise(u * 0.9, v * 0.9) + 0.035 * noise(u * 4.2 + 5, v * 4.2);
    return rim + groove + grain * (1 - 0.6 * smoothstep(0.2, 0.6, lionAt(u, v))) + RELIEF * lionAt(u, v) - 0.7 * sample(moat, u, v);
  };

  const heights = new Float32Array(nu * nv);
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) heights[j * nu + i] = heightAt(-PANEL.w / 2 + i * du, -PANEL.h / 2 + j * dv);

  const positions = new Float32Array(nu * nv * 3);
  const normals = new Float32Array(nu * nv * 3);
  const tint = new Float32Array(nu * nv);
  const p = new Vector3();
  const nrm = new Vector3();
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const u = -PANEL.w / 2 + i * du;
      const v = -PANEL.h / 2 + j * dv;
      const k = j * nu + i;
      p.copy(wall.centre).addScaledVector(wall.u, u).addScaledVector(wall.v, v).addScaledVector(wall.n, heights[k]);
      positions.set([p.x, p.y, p.z], k * 3);
      tint[k] = smoothstep(0.3, 0.6, lionAt(u, v));
      const hu = (heights[j * nu + Math.min(nu - 1, i + 1)] - heights[j * nu + Math.max(0, i - 1)]) / (du * (Math.min(nu - 1, i + 1) - Math.max(0, i - 1)));
      const hv = (heights[Math.min(nv - 1, j + 1) * nu + i] - heights[Math.max(0, j - 1) * nu + i]) / (dv * (Math.min(nv - 1, j + 1) - Math.max(0, j - 1)));
      nrm.copy(wall.n).addScaledVector(wall.u, -hu).addScaledVector(wall.v, -hv).normalize();
      normals.set([nrm.x, nrm.y, nrm.z], k * 3);
    }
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
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setAttribute('aTint', new BufferAttribute(tint, 1));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();

  const mesh = new Mesh(geometry, createRockMaterial({ bump: 7, detail: 0.55, tint: true, low: !high }));
  mesh.castShadow = high;
  mesh.receiveShadow = high;
  return mesh;
}
