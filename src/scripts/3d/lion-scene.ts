/**
 * Lion stop (odd/tasks/threejs-gsap.md S13): the brand's roaring lion carved in a sheer sandstone wall of the quebrada,
 * on the east side of the amphitheatre the lion stop's camera looks across.
 *
 *  - the relief is sculpted from `src/assets/brand/lion-mask.png` by `./lion-relief`: a rounded head mass with a crisp
 *    chisel cut, the face standing proud of the mane (brow ridge, deep-set eye with a drilled pupil, broad muzzle and
 *    nose, cheek, jaw), thick locks sweeping back, the open mouth a deep cavity with the fangs standing out
 *  - the carving sits on a dressed panel with a weathered, irregular outline that sinks back into the cliff; the panel's
 *    heights (relief, grain, chisel strokes, pitting) are one field: the mesh follows it at its own resolution and a
 *    texture carries its full detail (normals, ambient occlusion of the recesses, the carving's mask) to the shader
 *  - photoreal stone: the shared rock shader with the quebrada's beds round it, muted on the panel; the carving itself
 *    is one thick bed of pale salmon sandstone with laminations and iron mottling, dust on what faces up, desert
 *    varnish streaking down, a few lichen crusts, soot-dark cavities. Matte (Lambert): sandstone has no useful specular
 *  - light: the low golden sun rakes it from the left (`../atmosphere`, stop 4); a warm lamp follows the cursor across the
 *    carving (on touch screens it drifts with the scroll and the tilt). It does not fade in (S14): it slides in from
 *    beside the panel as the camera arrives, at full strength; reduced motion = one fixed raking light
 *  - tier 'low' (phones): half the texture resolution, a quarter of the vertices, no shadows
 */
import { BufferAttribute, BufferGeometry, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, Mesh, RGBAFormat, UnsignedByteType, Vector3 } from 'three';
import lionMaskUrl from '../../assets/brand/lion-mask.png?url';
import { CLIFF, cliffPlane } from './field';
import type { StopFrame } from './hero-scene';
import { sculptLion } from './lion-relief';
import { nearness, stopView } from './moments/view';
import { createNoise, smoothstep } from './noise';
import type { Tier } from './runtime';
import { createRockMaterial, gridOcclusion, type SweepLight } from './terrain';

const noise = createNoise(83);
const strokes = createNoise(89);
const pits = createNoise(97);

/** The artwork's size in pixels (its aspect sets the carving's). */
const ART = { w: 894, h: 1068 } as const;
const PANEL = { w: 40, h: 43 }; // world units across / along the slope
const LION = { w: 25.5, h: (25.5 * ART.h) / ART.w, v: 0.6 }; // the carving, and how far above the panel's centre
const LION_STOP = 4;
/** Lets the browser paint between the heavy steps. */
const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Wall frame: u = along the wall (+z, the camera's right), v = up the slope, n = out of the wall. */
export const wall = (() => {
  const slope = CLIFF.slope;
  const length = Math.hypot(1, slope);
  const u = new Vector3(0, 0, 1);
  const v = new Vector3(1 / length, slope / length, 0);
  const n = new Vector3(-slope / length, 1 / length, 0);
  // Panel centre: 25 units up the cliff, standing just proud of its plane (the terrain has ±1.2 of bumps).
  const cx = CLIFF.x + 25 / CLIFF.slope;
  const centre = new Vector3(cx, cliffPlane(cx), CLIFF.z).addScaledVector(n, 1.9);
  return { u, v, n, centre };
})();

/** The mask's alpha at `w` × `h` samples (row 0 at the top). */
async function loadMask(w: number, h: number): Promise<Float32Array> {
  const image = new Image();
  image.src = lionMaskUrl;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(image, 0, 0, w, h);
  const pixels = g.getImageData(0, 0, w, h).data;
  const alpha = new Float32Array(w * h);
  for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3] / 255;
  return alpha;
}

export interface LionStop {
  mesh: Mesh;
  update(frame: StopFrame): void;
  dispose(): void;
}

export async function createLionStop(tier: Tier, anisotropy = 1): Promise<LionStop> {
  const high = tier === 'high';
  /** World units per sample of the panel's height field (and of its detail texture). */
  const texel = high ? 0.068 : 0.13;
  const tw = Math.round(PANEL.w / texel);
  const th = Math.round(PANEL.h / texel);
  const lw = Math.round(LION.w / texel);
  const lh = Math.round(LION.h / texel);
  const relief = sculptLion(await loadMask(lw, lh), lw, lh);
  await yieldToBrowser();

  // --- the panel's height field, rows from the bottom (texture order) ------------------------------------------
  const field = new Float32Array(tw * th);
  const head = new Float32Array(tw * th);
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
      const rim = -3.6 * smoothstep(0.82, 1, e);
      const carved = sample(relief.height, u, v);
      const mask = sample(relief.head, u, v);
      const grain = 0.1 * noise(u * 0.9, v * 0.9) + 0.035 * noise(u * 4.2 + 5, v * 4.2);
      // weathering: the stone is pitted, more on the carving's exposed surfaces
      const pit = -0.09 * smoothstep(0.35, 0.8, pits(u * 2.3, v * 2.3)) * (0.4 + 0.6 * mask);
      field[j * tw + i] = rim + (grain + chisel(u, v)) * (1 - 0.7 * mask) + carved + pit;
      head[j * tw + i] = mask;
    }
  }
  await yieldToBrowser();

  // --- detail texture: normal along u / v, ambient occlusion, the carving's mask ---------------------------------
  const occlusion = gridOcclusion(field, tw, th, texel, high ? [2, 5, 11, 24] : [1, 3, 6, 12]);
  await yieldToBrowser();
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
      data[o + 2] = Math.round(Math.min(1, occlusion[j * tw + i]) * 255);
      data[o + 3] = Math.round(Math.min(1, head[j * tw + i]) * 255);
    }
  }
  const map = new DataTexture(data, tw, th, RGBAFormat, UnsignedByteType);
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = anisotropy;
  map.needsUpdate = true;

  // --- the mesh: a grid on the wall following the same heights -----------------------------------------------
  const cell = high ? 0.17 : 0.34;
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
  const p = new Vector3();
  const nrm = new Vector3();
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const u = -PANEL.w / 2 + i * du;
      const v = -PANEL.h / 2 + j * dv;
      const k = j * nu + i;
      p.copy(wall.centre).addScaledVector(wall.u, u).addScaledVector(wall.v, v).addScaledVector(wall.n, heights[k]);
      positions.set([p.x, p.y, p.z], k * 3);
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
  // the rim and the larger recesses catch less sky (the texture carries the fine ones)
  geometry.setAttribute('aAO', new BufferAttribute(gridOcclusion(heights, nu, nv, cell, high ? [6, 14] : [3, 7]), 1));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();

  const sweep: SweepLight = { uSweepView: { value: new Vector3() }, uSweepColor: { value: new Color(0, 0, 0) }, uSweepRange: { value: 10 } };
  const material = createRockMaterial({
    bump: 2.5,
    detail: 0.4,
    low: !high,
    ao: true,
    chisel: true,
    zone: [0, 1],
    sweep,
    carve: {
      map,
      origin: wall.centre.clone(),
      u: wall.u,
      v: wall.v,
      n: wall.n,
      size: [tw * texel, th * texel],
    },
  });
  const mesh = new Mesh(geometry, material);
  mesh.castShadow = high;
  mesh.receiveShadow = high;

  // --- the raking lamp ---------------------------------------------------------------------------------------
  const view = stopView(LION_STOP);
  const LAMP = new Color(1.0, 0.72, 0.45);
  const ray = new Vector3();
  const hit = new Vector3();
  const lamp = new Vector3();
  const REST = { u: -PANEL.w * 0.16, v: PANEL.h * 0.12 };
  /** Where the lamp waits beside the panel (off the stone) until the camera arrives. */
  const OFF = -PANEL.w * 0.95;
  let su = OFF;
  let sv = REST.v;

  return {
    mesh,
    update({ time, dt, reduced, camera, input }) {
      const near = nearness(camera, view.eye, 4, 45);
      if (near < 0.002) {
        sweep.uSweepColor.value.setRGB(0, 0, 0);
        su = OFF;
        return;
      }
      let strength = 1;
      if (reduced) {
        su = REST.u;
        sv = REST.v;
        strength = 0.8;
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
        // the lamp enters by motion: while the camera approaches it slides in from beside the panel (no fade)
        const enter = smoothstep(0, 1, near);
        const goalU = OFF + (tu - OFF) * enter;
        const k = 1 - Math.exp(-dt * 4);
        su += (goalU - su) * k;
        sv += (tv - sv) * k;
        strength = 1 + 0.5 * input.energy;
      }
      // the lamp sits up and to the left of its spot, close to the stone, so it rakes across the relief
      lamp.copy(wall.centre).addScaledVector(wall.u, su - 6).addScaledVector(wall.v, sv + 3).addScaledVector(wall.n, 5);
      sweep.uSweepView.value.copy(lamp).applyMatrix4(camera.matrixWorldInverse);
      sweep.uSweepColor.value.copy(LAMP).multiplyScalar(strength * 2.2);
    },
    dispose() {
      map.dispose();
    },
  };
}
