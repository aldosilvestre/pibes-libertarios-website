/**
 * Lion stop: the brand lion carved in relief on a dressed panel of the cliff.
 *
 *  - the relief is a heightfield derived from `src/assets/brand/lion-mask.png` (alpha = lion): the silhouette is
 *    softened with box blurs into a rounded, bevelled bas-relief, the face's openings stay recessed; the carving is
 *    deep, with crisp edges and a moat cut round it
 *  - the panel is a grid laid on the inclined wall (see `CLIFF`); its rim sinks back into the rock so it reads as a
 *    chiselled tablet, and the same rock shader as the terrain keeps the strata and colours continuous
 *  - realism: chisel strokes (geometry on the high tier, shader everywhere) and ambient occlusion baked from the
 *    relief so the recesses darken; matte (Lambert) like the raw rock: sandstone has no useful specular, and a
 *    specular term on this much fine bump only sparkles
 *  - reacts (S8): a warm raking lamp follows the cursor across the carving (on touch screens it drifts with the
 *    scroll and the tilt) and glows brighter while scrolling; reduced motion = one fixed raking light
 *  - tier 'low' (phones): a quarter of the vertices, no shadows, no geometric chisel marks
 */
import { BufferAttribute, BufferGeometry, Color, Mesh, Vector3 } from 'three';
import lionMaskUrl from '../../assets/brand/lion-mask.png?url';
import { CLIFF, cliffPlane } from './field';
import type { StopFrame } from './hero-scene';
import { nearness, stopView } from './moments/view';
import { createNoise, smoothstep } from './noise';
import type { Tier } from './runtime';
import { createRockMaterial, gridOcclusion, type SweepLight } from './terrain';

const noise = createNoise(83);
const strokes = createNoise(89);

const PANEL = { w: 44, h: 50 }; // world units across / along the slope
const LION = { w: 24, h: (24 * 1068) / 894 }; // the carving, same aspect as the artwork
const RELIEF = 4.2; // how far the lion stands out of the panel
const LION_STOP = 4;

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

  const edge = blur(mask, w, h, Math.max(1, Math.round(w / 260)));
  const round = blur(mask, w, h, Math.round(w / 48));
  const body = blur(mask, w, h, Math.round(w / 14));
  const wide = blur(mask, w, h, Math.round(w / 26));
  const relief = new Float32Array(w * h);
  const moat = new Float32Array(w * h);
  for (let i = 0; i < relief.length; i++) {
    // crisp cut edge + rounded modelling + the broad mass of the head swelling towards the middle
    relief[i] = edge[i] > 0 ? 0.5 * smoothstep(0.3, 0.62, edge[i]) + 0.3 * smoothstep(0.1, 0.9, round[i]) * edge[i] + 0.2 * smoothstep(0.3, 0.95, body[i]) * edge[i] : 0;
    moat[i] = smoothstep(0.04, 0.4, wide[i]) * (1 - smoothstep(0.2, 0.7, edge[i]));
  }
  return { relief, moat };
}

export interface LionStop {
  mesh: Mesh;
  update(frame: StopFrame): void;
}

export async function createLionStop(tier: Tier): Promise<LionStop> {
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

  /** Chisel strokes: shallow parallel grooves, each patch of the panel cut from its own direction (high tier). */
  const chisel = (u: number, v: number): number => {
    if (!high) return 0;
    const cu = Math.floor(u / 2.6);
    const cv = Math.floor(v / 2.6);
    const a = (strokes(cu * 0.71 + 0.3, cv * 0.53 + 0.7) + 1) * Math.PI;
    // wavelength ≈ 1.1 units (six grid cells): resolved by the mesh, no moiré
    return 0.035 * Math.sin((u * Math.cos(a) + v * Math.sin(a)) * 5.7 + strokes(cu * 1.3, cv * 1.7) * 6);
  };

  /** Height of the panel surface along the wall normal. */
  const heightAt = (u: number, v: number): number => {
    const e = Math.max(Math.abs(u) / (PANEL.w / 2), Math.abs(v) / (PANEL.h / 2)) + 0.035 * noise(u * 0.35, v * 0.35);
    const rim = -3.6 * smoothstep(0.84, 1, e);
    const groove = -0.22 * Math.exp(-(((e - 0.78) / 0.014) ** 2));
    const carved = lionAt(u, v);
    const grain = 0.1 * noise(u * 0.9, v * 0.9) + 0.035 * noise(u * 4.2 + 5, v * 4.2);
    return rim + groove + (grain + chisel(u, v)) * (1 - 0.6 * smoothstep(0.2, 0.6, carved)) + RELIEF * carved - 0.9 * sample(moat, u, v);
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
  // the carving's recesses (moat, mane folds, eye and mouth openings) catch less sky
  geometry.setAttribute('aAO', new BufferAttribute(gridOcclusion(heights, nu, nv, cell, high ? [3, 7, 14] : [2, 4, 7]), 1));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();

  const sweep: SweepLight = { uSweepView: { value: new Vector3() }, uSweepColor: { value: new Color(0, 0, 0) }, uSweepRange: { value: 9 } };
  const mesh = new Mesh(geometry, createRockMaterial({ bump: 5.5, detail: 0.55, tint: true, low: !high, ao: true, chisel: true, sweep }));
  mesh.castShadow = high;
  mesh.receiveShadow = high;

  // --- the raking lamp ---------------------------------------------------------------------------------------
  const view = stopView(LION_STOP);
  const LAMP = new Color(1.0, 0.7, 0.42);
  const ray = new Vector3();
  const hit = new Vector3();
  const lamp = new Vector3();
  let su = -PANEL.w * 0.16;
  let sv = PANEL.h * 0.1;

  return {
    mesh,
    update({ time, dt, reduced, camera, input }) {
      const near = nearness(camera, view.eye, 4, 45);
      if (near < 0.002) {
        sweep.uSweepColor.value.setRGB(0, 0, 0);
        return;
      }
      let strength = near;
      if (reduced) {
        su = -PANEL.w * 0.16;
        sv = PANEL.h * 0.1;
        strength *= 0.8;
      } else {
        // the cursor's (or tilt's) ray meets the wall plane …
        let pu = 0;
        let pv = 0;
        if (input.steer > 0.001) {
          ray.set(input.look.x, input.look.y, 0.5).unproject(camera).sub(camera.position).normalize();
          const denom = ray.dot(wall.n);
          if (denom < -1e-3) {
            hit.copy(wall.centre).sub(camera.position);
            const t = hit.dot(wall.n) / denom;
            hit.copy(camera.position).addScaledVector(ray, t).sub(wall.centre);
            pu = hit.dot(wall.u);
            pv = hit.dot(wall.v);
          }
        }
        // … otherwise the lamp drifts with the scroll travel and a slow idle wander
        const driftU = Math.sin(input.travel * 2.4 + time * 0.22) * PANEL.w * 0.28;
        const driftV = Math.cos(input.travel * 1.5 + time * 0.16) * PANEL.h * 0.18;
        const tu = Math.max(-PANEL.w * 0.45, Math.min(PANEL.w * 0.45, pu * input.steer + driftU * (1 - input.steer)));
        const tv = Math.max(-PANEL.h * 0.45, Math.min(PANEL.h * 0.45, pv * input.steer + driftV * (1 - input.steer)));
        const k = 1 - Math.exp(-dt * 4);
        su += (tu - su) * k;
        sv += (tv - sv) * k;
        strength *= 1 + 0.7 * input.energy;
      }
      // the lamp sits up and to the left of its spot, close to the stone, so it rakes across the relief
      lamp.copy(wall.centre).addScaledVector(wall.u, su - 6).addScaledVector(wall.v, sv + 3).addScaledVector(wall.n, 4.5);
      sweep.uSweepView.value.copy(lamp).applyMatrix4(camera.matrixWorldInverse);
      sweep.uSweepColor.value.copy(LAMP).multiplyScalar(strength * 2.6);
    },
  };
}
