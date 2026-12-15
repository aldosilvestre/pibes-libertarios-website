/**
 * Hero stop: the giant Gadsden serpent (a rattlesnake in brand yellow) coiled on a stone base in the Plaza 9 de Julio,
 * in front of the painted monument (`./city`).
 *
 *  - body = one tube swept along a spline (coil spiralling up, S-shaped neck, thin tail). The cross-section is a
 *    loaf, not a circle (flat belly, rounded back) and the radius tapers to a thin neck behind a broad head
 *  - skin = procedural maps: brand-yellow colour with dark dorsal diamonds, overlapping keeled dorsal scales and
 *    wide ventral scutes in a normal map (height in its alpha drives the roughness: glossy scale tips, matte gaps),
 *    plus warm light wrap and a back-lit rim (see `./moments/shared`)
 *  - head = parametric surface: spade shape wide at the jaw hinge, flat crown, brow ridges over the eyes, heat pits,
 *    nostrils, a mouth line with a tucked lower jaw; its own scale map (crown scales, plates, lip scales, eye stripe);
 *    glossy eyes with an amber iris and a vertical slit pupil
 *  - reacts (S8): the head follows the cursor (or the phone's tilt), the coil tightens and the neck draws back with
 *    the scroll speed, the tongue flicks when the cursor comes close. Reduced motion: the static pose
 *  - the base: two dressed octagonal steps of warm stone and a soft contact shadow under the coil (the only grounding
 *    on the low tier, which has no shadow maps)
 *  - tier 'low' (phones): fewer rings and segments, smaller maps, no reflections, no shadows
 *  - build: in steps with a pause between them (the canvases are drawn on the main thread; the normal maps and the
 *    base's stone maps are computed in the build worker), so the page keeps painting while the serpent is made
 */
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshDepthMaterial,
  MeshLambertMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type Material,
  type Texture,
} from 'three';
import type { MomentFrame } from './moments/logo';
import { SCENE_PARS, SKIN_LIGHT, sceneUniforms } from './moments/shared';
import { heightFromCanvas, normalMapFromHeightAsync, stoneMapsAsync } from './moments/textures';
import { createRandom, lerp, smoothstep } from './noise';
import type { Tier } from './runtime';

export type StopFrame = MomentFrame;

export interface StopObject {
  group: Group;
  /** Returns true while a reaction (to the pointer, the tilt or the scroll) is still easing towards its target. */
  update(frame: StopFrame): boolean | void;
}

/** Height of the serpent's stone base above the pavement (the serpent's group origin is its top). */
export const PLINTH_HEIGHT = 1.15;

/** Hands the main thread back between two steps of the build. */
export type Pause = () => Promise<void>;
const yieldToBrowser: Pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * The serpent's base: two octagonal steps of dressed, warm stone (the colour of the monument's pedestal) and a soft
 * contact shadow, everything below the group origin (the top of the base).
 */
async function createPlinth(tier: Tier, anisotropy: number): Promise<{ meshes: Mesh[]; dispose(): void }> {
  const high = tier === 'high';
  const maps = await stoneMapsAsync(high ? 256 : 128, anisotropy);
  maps.map.repeat.set(3, 1);
  maps.normal.repeat.set(3, 1);
  // a warm bounce (emissive from the same map) like the pavement's: the low sun only grazes it
  const bounce = { emissive: 0xffc29a, emissiveMap: maps.map, emissiveIntensity: 0.32 };
  const stone = high
    ? new MeshStandardMaterial({ color: 0xf3dcc0, map: maps.map, normalMap: maps.normal, normalScale: new Vector2(0.6, 0.6), roughness: 0.86, ...bounce })
    : new MeshLambertMaterial({ color: 0xf3dcc0, map: maps.map, ...bounce });
  if (!high) maps.normal.dispose();
  const lower = new Mesh(new CylinderGeometry(6.05, 6.3, 0.55, 8, 1).translate(0, 0.275 - PLINTH_HEIGHT, 0), stone);
  const upper = new Mesh(new CylinderGeometry(5.05, 5.2, PLINTH_HEIGHT - 0.55, 8, 1).translate(0, -(PLINTH_HEIGHT - 0.55) / 2, 0), stone);
  for (const m of [lower, upper]) {
    m.rotation.y = Math.PI / 8;
    m.castShadow = high;
    m.receiveShadow = high;
  }

  // contact shadow: a radial falloff, darkest under the coil, on the base's top and on the pavement round it
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const falloff = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  falloff.addColorStop(0, 'rgba(0, 0, 0, .55)');
  falloff.addColorStop(0.55, 'rgba(0, 0, 0, .4)');
  falloff.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.fillStyle = falloff;
  g.fillRect(0, 0, size, size);
  const shadowMap = new CanvasTexture(canvas);
  const shadowMaterial = new MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const onTop = new Mesh(new PlaneGeometry(10.4, 10.4).rotateX(-Math.PI / 2).translate(0, 0.01, 0), shadowMaterial);
  const onGround = new Mesh(new PlaneGeometry(17, 17).rotateX(-Math.PI / 2).translate(0, 0.02 - PLINTH_HEIGHT, 0), shadowMaterial);
  onGround.material = shadowMaterial.clone();
  (onGround.material as MeshBasicMaterial).opacity = 0.5;
  return {
    meshes: [lower, upper, onTop, onGround],
    dispose() {
      maps.map.dispose();
      maps.normal.dispose();
    },
  };
}

const COLS = 24; // dorsal / lateral scale columns round the body
const ROWS = 12; // scale rows per texture tile
const BELLY = 0.15; // half-width of the ventral band in u (the belly is centred on u = 0 / 1)

const make = (canvas: HTMLCanvasElement, anisotropy: number) => {
  const texture = new CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
};

/**
 * Body skin, tiling along the body (v) and round it (u, dorsal line at u = 0.5).
 * In the canvas, up = towards the head; scale tips point down (towards the tail) and overlap the row below.
 */
async function createSkin(tier: Tier, anisotropy: number, pause: Pause): Promise<{ map: CanvasTexture; normal: Texture }> {
  const W = tier === 'high' ? 640 : 320;
  const H = (W * 5) / 8;
  const cw = W / COLS;
  const ch = H / ROWS;
  const random = createRandom(41);

  const color = document.createElement('canvas');
  color.width = W;
  color.height = H;
  const g = color.getContext('2d')!;
  const height = document.createElement('canvas');
  height.width = W;
  height.height = H;
  const b = height.getContext('2d', { willReadFrequently: true })!;

  // --- colour pattern -----------------------------------------------------------------------------------------
  const side = g.createLinearGradient(0, 0, W, 0);
  side.addColorStop(0, '#f1e3b2');
  side.addColorStop(BELLY - 0.03, '#efe0a6');
  side.addColorStop(BELLY + 0.05, '#f3cd22');
  side.addColorStop(0.5, '#dcae12'); // the back is a shade deeper than the flanks
  side.addColorStop(1 - BELLY - 0.05, '#f3cd22');
  side.addColorStop(1 - BELLY + 0.03, '#efe0a6');
  side.addColorStop(1, '#f1e3b2');
  g.fillStyle = side;
  g.fillRect(0, 0, W, H);
  // dorsal diamonds (u = 0.5): dark core, cream outline, two per tile; flank blotches between them
  for (const cy of [H * 0.25, H * 0.75]) {
    const diamond = (sx: number, sy: number) => {
      g.beginPath();
      g.moveTo(W * 0.5, cy - sy);
      g.bezierCurveTo(W * 0.5 + sx, cy - sy * 0.4, W * 0.5 + sx, cy + sy * 0.4, W * 0.5, cy + sy);
      g.bezierCurveTo(W * 0.5 - sx, cy + sy * 0.4, W * 0.5 - sx, cy - sy * 0.4, W * 0.5, cy - sy);
      g.closePath();
    };
    diamond(W * 0.2, H * 0.27);
    g.fillStyle = '#f6eaa8';
    g.fill();
    diamond(W * 0.165, H * 0.225);
    const core = g.createRadialGradient(W * 0.5, cy, 0, W * 0.5, cy, H * 0.22);
    core.addColorStop(0, '#5a3a12');
    core.addColorStop(1, '#2c1806');
    g.fillStyle = core;
    g.fill();
    for (const s of [-1, 1]) {
      g.beginPath();
      g.ellipse(W * 0.5 + s * W * 0.27, cy + H * 0.25 * (cy < H / 2 ? 1 : -1), W * 0.04, H * 0.06, 0, 0, Math.PI * 2);
      g.fillStyle = 'rgba(70, 42, 10, .7)';
      g.fill();
    }
  }

  await pause();

  // --- scales: colour shading and height, in overlap order (lowest row first, so each tip covers the row below) ----
  b.fillStyle = '#181818';
  b.fillRect(0, 0, W, H);
  const scales: Array<[number, number, number]> = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = -1; c <= COLS; c++) {
      const x = (c + (r % 2) * 0.5 + 0.5) * cw;
      const u = (((x / W) % 1) + 1) % 1;
      if (u < BELLY || u > 1 - BELLY) continue;
      const jitter = random();
      for (const wrap of [-H, 0, H]) scales.push([x, (r + 0.5) * ch + wrap, jitter]);
    }
  }
  scales.sort((p, q) => q[1] - p[1]);
  const scaleShape = (ctx: CanvasRenderingContext2D, x: number, y: number, k = 1) => {
    ctx.beginPath();
    ctx.moveTo(x, y - ch * 0.62 * k);
    ctx.bezierCurveTo(x + cw * 0.64 * k, y - ch * 0.5 * k, x + cw * 0.52 * k, y + ch * 0.32 * k, x, y + ch * 0.8 * k);
    ctx.bezierCurveTo(x - cw * 0.52 * k, y + ch * 0.32 * k, x - cw * 0.64 * k, y - ch * 0.5 * k, x, y - ch * 0.62 * k);
    ctx.closePath();
  };
  let drawn = 0;
  for (const [x, y, jitter] of scales) {
    // a pause every few hundred scales; reading a pixel first makes the canvas draw what it has queued
    if (++drawn % 240 === 0) {
      b.getImageData(0, 0, 1, 1);
      await pause();
    }
    // colour: shade at the base (tucked under the scale above), lit tip, dark rim at the free edge
    scaleShape(g, x, y);
    const shade = g.createLinearGradient(x, y - ch * 0.62, x, y + ch * 0.8);
    shade.addColorStop(0, 'rgba(60, 36, 0, .42)');
    shade.addColorStop(0.55, 'rgba(255, 245, 200, .06)');
    shade.addColorStop(1, 'rgba(255, 250, 215, .2)');
    g.fillStyle = shade;
    g.fill();
    g.fillStyle = jitter > 0.5 ? `rgba(255, 248, 210, ${(jitter - 0.5) * 0.14})` : `rgba(40, 24, 0, ${(0.5 - jitter) * 0.14})`;
    g.fill();
    g.strokeStyle = 'rgba(48, 28, 2, .55)';
    g.lineWidth = Math.max(1, cw * 0.05);
    g.stroke();
    // height: rises from the base to the free tip, rounded across, with a keel down the middle
    scaleShape(b, x, y);
    const rise = b.createLinearGradient(x, y - ch * 0.62, x, y + ch * 0.8);
    rise.addColorStop(0, '#3c3c3c');
    rise.addColorStop(1, '#e6e6e6');
    b.fillStyle = rise;
    b.fill();
    b.save();
    b.clip();
    const across = b.createLinearGradient(x - cw * 0.6, 0, x + cw * 0.6, 0);
    across.addColorStop(0, 'rgba(0, 0, 0, .55)');
    across.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
    across.addColorStop(1, 'rgba(0, 0, 0, .55)');
    b.fillStyle = across;
    b.fillRect(x - cw, y - ch, cw * 2, ch * 2);
    b.restore();
    b.strokeStyle = 'rgba(255, 255, 255, .35)';
    b.lineWidth = Math.max(1, cw * 0.08);
    b.beginPath();
    b.moveTo(x, y - ch * 0.3);
    b.lineTo(x, y + ch * 0.62);
    b.stroke();
  }

  b.getImageData(0, 0, 1, 1);
  await pause();

  // --- ventral scutes: wide plates across the belly, each overlapping the next towards the tail ---------------------
  const bw = BELLY * W;
  for (let r = ROWS; r >= -1; r--) {
    const y = (r + 0.5) * ch;
    for (const cx of [0, W]) {
      const plate = (ctx: CanvasRenderingContext2D) => {
        ctx.beginPath();
        ctx.moveTo(cx - bw, y - ch * 0.55);
        ctx.lineTo(cx + bw, y - ch * 0.55);
        ctx.lineTo(cx + bw, y + ch * 0.45);
        ctx.quadraticCurveTo(cx, y + ch * 0.72, cx - bw, y + ch * 0.45);
        ctx.closePath();
      };
      plate(g);
      const tone = g.createLinearGradient(0, y - ch * 0.55, 0, y + ch * 0.6);
      tone.addColorStop(0, 'rgba(120, 96, 40, .32)');
      tone.addColorStop(1, 'rgba(255, 250, 230, .12)');
      g.fillStyle = tone;
      g.fill();
      g.strokeStyle = 'rgba(90, 70, 30, .45)';
      g.lineWidth = Math.max(1, ch * 0.05);
      g.stroke();
      plate(b);
      const rise = b.createLinearGradient(0, y - ch * 0.55, 0, y + ch * 0.6);
      rise.addColorStop(0, '#505050');
      rise.addColorStop(1, '#d8d8d8');
      b.fillStyle = rise;
      b.fill();
    }
  }

  await pause();
  const heights = heightFromCanvas(height);
  return { map: make(color, anisotropy), normal: await normalMapFromHeightAsync(heights, W, H, 1.7 * (W / 640), true, anisotropy) };
}

/* ── Head ───────────────────────────────────────────────────────────────────────────────────────────────────── */

// Head surface parameters: u round the head (0 chin, 0.25 right side, 0.5 crown, 0.75 left side), t from the back
// of the skull (0) to the snout tip (1). `uR` mirrors u onto the right half so both sides share every feature.
const EYE = { uR: 0.318, t: 0.56 };
const BROW = { uR: 0.37, t: 0.55 };
const PIT = { uR: 0.262, t: 0.775 };
const NOSTRIL = { uR: 0.31, t: 0.935 };
const MOUTH = 0.205;
const HEAD_HALF_LENGTH = 0.95;

const bump = (du: number, dt: number) => Math.exp(-du * du - dt * dt);

/** Point on the head surface. */
function headPoint(u: number, v: number, out: Vector3): Vector3 {
  const t = Math.min(0.996, Math.max(0.004, v));
  const angle = u * Math.PI * 2;
  const c = Math.sin(angle);
  const s = -Math.cos(angle);
  const uR = u <= 0.5 ? u : 1 - u;
  const zn = 2 * t - 1;
  const envelope = (1 - Math.abs(zn) ** 2.6) ** (1 / 2.6); // blunt at both ends
  const n = s > 0 ? 3.1 : 2.4; // flat crown, rounder throat
  const sx = Math.sign(c) * Math.abs(c) ** (2 / n);
  const sy = Math.sign(s) * Math.abs(s) ** (2 / n);
  const width = 0.3 + 0.24 * smoothstep(0, 0.32, t) - 0.3 * smoothstep(0.32, 1, t); // widest at the jaw hinge
  const top = 0.19 + 0.06 * smoothstep(0, 0.4, t) - 0.12 * smoothstep(0.45, 1, t);
  const bottom = 0.2 - 0.12 * smoothstep(0.1, 1, t);
  let k = 1;
  k += 0.13 * bump((uR - BROW.uR) / 0.04, (t - BROW.t) / 0.08); // brow ridge (supraocular scale)
  k -= 0.07 * bump((uR - EYE.uR) / 0.03, (t - EYE.t) / 0.04); // eye socket
  k -= 0.09 * bump((uR - PIT.uR) / 0.012, (t - PIT.t) / 0.018); // heat pit
  k -= 0.12 * bump((uR - NOSTRIL.uR) / 0.016, (t - NOSTRIL.t) / 0.014); // nostril
  k -= 0.05 * bump((uR - MOUTH) / 0.011, 0) * smoothstep(0.16, 0.3, t); // mouth line
  const jaw = 1 - 0.07 * smoothstep(MOUTH, MOUTH - 0.035, uR) * smoothstep(0.1, 0.3, t); // lower jaw tucked in
  return out.set(width * sx * envelope * k * jaw, (s > 0 ? top : bottom) * sy * envelope * k - 0.03 * smoothstep(0.7, 1, t), zn * HEAD_HALF_LENGTH);
}

const hp = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
/** Outward normal of the head surface (central differences). */
function headNormal(u: number, vIn: number, out: Vector3): Vector3 {
  const e = 1e-3;
  const v = Math.min(0.996 - e, Math.max(0.004 + e, vIn)); // the surface is clamped there: keep both samples apart
  headPoint(u + e, v, hp[0]).sub(headPoint(u - e, v, hp[1]));
  headPoint(u, v + e, hp[2]).sub(headPoint(u, v - e, hp[3]));
  out.crossVectors(hp[0], hp[2]).normalize();
  headPoint(u, v, hp[4]);
  if (out.dot(hp[4].set(hp[4].x, hp[4].y, hp[4].z * 0.3)) < 0) out.negate();
  return out;
}

function headGeometry(tier: Tier): BufferGeometry {
  const nu = tier === 'high' ? 64 : 32;
  const nv = tier === 'high' ? 44 : 22;
  const positions = new Float32Array((nu + 1) * (nv + 1) * 3);
  const normals = new Float32Array(positions.length);
  const uvs = new Float32Array((nu + 1) * (nv + 1) * 2);
  const p = new Vector3();
  const nrm = new Vector3();
  for (let i = 0; i <= nv; i++) {
    for (let j = 0; j <= nu; j++) {
      const k = i * (nu + 1) + j;
      const u = j / nu;
      const v = i / nv;
      headPoint(u, v, p);
      headNormal(u, v, nrm);
      positions.set([p.x, p.y, p.z], k * 3);
      normals.set([nrm.x, nrm.y, nrm.z], k * 3);
      uvs.set([u, v], k * 2);
    }
  }
  const index: number[] = [];
  for (let i = 0; i < nv; i++) {
    for (let j = 0; j < nu; j++) {
      const a = i * (nu + 1) + j;
      const b = a + 1;
      const c = a + nu + 1;
      const d = c + 1;
      index.push(a, b, c, b, d, c);
    }
  }
  // wind the triangles so they face outwards (checked on one quad on the side of the head)
  const probe = (Math.floor(nv / 2) * (nu + 1) + Math.floor(nu / 4)) * 3;
  const at = (k: number, out: Vector3) => out.set(positions[k * 3], positions[k * 3 + 1], positions[k * 3 + 2]);
  const a0 = at(probe / 3, new Vector3());
  const e1 = at(probe / 3 + 1, new Vector3()).sub(a0);
  const e2 = at(probe / 3 + nu + 1, new Vector3()).sub(a0);
  if (new Vector3().crossVectors(e1, e2).dot(new Vector3(normals[probe], normals[probe + 1], normals[probe + 2])) < 0) {
    for (let t = 0; t < index.length; t += 3) [index[t + 1], index[t + 2]] = [index[t + 2], index[t + 1]];
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}

/** Head scales, in head UV space (x = u, canvas top = snout). Colour and height drawn from the same shapes. */
async function createHeadSkin(tier: Tier, anisotropy: number, pause: Pause): Promise<{ map: CanvasTexture; normal: Texture }> {
  const S = tier === 'high' ? 512 : 256;
  const color = document.createElement('canvas');
  const height = document.createElement('canvas');
  color.width = color.height = height.width = height.height = S;
  const g = color.getContext('2d')!;
  const b = height.getContext('2d', { willReadFrequently: true })!;
  const random = createRandom(43);
  const X = (u: number) => u * S;
  const Y = (t: number) => (1 - t) * S;
  const mirrored = (uR: number) => [uR, 1 - uR];

  const across = g.createLinearGradient(0, 0, S, 0);
  across.addColorStop(0, '#f1e4b4');
  across.addColorStop(0.17, '#efdca0');
  across.addColorStop(0.24, '#f1c81e');
  across.addColorStop(0.5, '#dcae14');
  across.addColorStop(0.76, '#f1c81e');
  across.addColorStop(0.83, '#efdca0');
  across.addColorStop(1, '#f1e4b4');
  g.fillStyle = across;
  g.fillRect(0, 0, S, S);
  b.fillStyle = '#202020';
  b.fillRect(0, 0, S, S);

  /**
   * One scale / plate. Head scales overlap towards the back of the head (their free edge points to lower t), so they
   * are drawn from the back forwards: colour gets a soft lit centre and a dark free edge, height rises to that edge.
   */
  const plate = (u: number, t: number, du: number, dt: number, tone: string, keeled = false) => {
    const x = X(u);
    const y = Y(t);
    const w = du * S;
    const h = dt * S;
    for (const [ctx, isColor] of [[g, true], [b, false]] as const) {
      ctx.beginPath();
      ctx.ellipse(x, y, w / 2, h / 2, 0, 0, Math.PI * 2);
      if (isColor) {
        ctx.fillStyle = tone;
        ctx.fill();
        const shade = ctx.createLinearGradient(x, y - h / 2, x, y + h / 2);
        shade.addColorStop(0, 'rgba(60, 36, 0, .26)');
        shade.addColorStop(0.6, 'rgba(255, 250, 220, .08)');
        shade.addColorStop(1, 'rgba(255, 250, 220, .16)');
        ctx.fillStyle = shade;
        ctx.fill();
        ctx.strokeStyle = 'rgba(50, 30, 4, .5)';
        ctx.lineWidth = Math.max(1, S / 420);
        ctx.stroke();
      } else {
        const rise = ctx.createLinearGradient(x, y - h / 2, x, y + h / 2);
        rise.addColorStop(0, '#6a6a6a');
        rise.addColorStop(1, '#c8c8c8');
        ctx.fillStyle = rise;
        ctx.fill();
        if (keeled) {
          ctx.strokeStyle = 'rgba(255, 255, 255, .3)';
          ctx.lineWidth = Math.max(1, w * 0.12);
          ctx.beginPath();
          ctx.moveTo(x, y - h * 0.3);
          ctx.lineTo(x, y + h * 0.4);
          ctx.stroke();
        }
      }
    }
  };

  // throat: small gular scales
  for (let t = 0.04; t < 0.9; t += 0.034) for (let uR = 0.01; uR < MOUTH - 0.03; uR += 0.024) for (const u of mirrored(uR + (random() - 0.5) * 0.004)) plate(u, t + (random() - 0.5) * 0.008, 0.028, 0.044, '#efe2b0');
  b.getImageData(0, 0, 1, 1);
  await pause();
  // crown and temples: small, keeled, tightly packed scales; they stop at the snout plates
  for (let t = 0.03; t < 0.76; t += 0.03) {
    const row = Math.round(t / 0.03) % 2;
    for (let uR = MOUTH + 0.034 + row * 0.01; uR <= 0.505; uR += 0.02) {
      if (Math.abs(uR - EYE.uR) < 0.03 && Math.abs(t - EYE.t) < 0.05) continue;
      const jitter = (random() - 0.5) * 0.005;
      for (const u of mirrored(Math.min(0.5, uR + jitter))) plate(u, t + (random() - 0.5) * 0.008, 0.026, 0.05, random() > 0.5 ? '#e9bd18' : '#dfb215', true);
    }
  }
  b.getImageData(0, 0, 1, 1);
  await pause();
  // loreal and preocular scales between the eye and the snout, on the side of the head
  for (let t = 0.6; t < 0.92; t += 0.045) for (let uR = MOUTH + 0.03; uR < 0.33; uR += 0.026) for (const u of mirrored(uR)) plate(u, t, 0.03, 0.055, '#e8bd1a');
  for (const u of mirrored(BROW.uR + 0.01)) plate(u, BROW.t, 0.07, 0.15, '#eec51c'); // supraocular shields
  for (const u of mirrored(0.455)) plate(u, 0.8, 0.07, 0.1, '#eec51c'); // prefrontals
  for (const u of mirrored(0.47)) plate(u, 0.9, 0.05, 0.07, '#efc81e'); // internasals
  // lip scales along the mouth (upper and lower labials)
  for (let t = 0.24; t < 0.98; t += 0.06) {
    for (const u of mirrored(MOUTH + 0.016)) plate(u, t, 0.028, 0.055, '#f2e4ac');
    for (const u of mirrored(MOUTH - 0.016)) plate(u, t + 0.03, 0.026, 0.055, '#ede0aa');
  }
  // eye stripe: a dark band from behind the eye down to the corner of the mouth, edged in cream
  for (const side of [0, 1]) {
    const u = (uR: number) => X(side ? 1 - uR : uR);
    for (const [width, style] of [[0.05, 'rgba(240, 226, 170, .8)'], [0.032, 'rgba(66, 38, 8, .85)']] as const) {
      g.strokeStyle = style;
      g.lineWidth = width * S;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(u(EYE.uR - 0.004), Y(EYE.t - 0.03));
      g.quadraticCurveTo(u(0.255), Y(0.36), u(MOUTH + 0.008), Y(0.18));
      g.stroke();
    }
  }
  // mouth line, nostrils, heat pits: dark in colour, deep in height
  for (const [ctx, style] of [[g, '#2a1604'], [b, '#000']] as const) {
    ctx.strokeStyle = style;
    ctx.lineWidth = S * 0.006;
    for (const side of [0, 1]) {
      const u = side ? 1 - MOUTH : MOUTH;
      ctx.beginPath();
      ctx.moveTo(X(u), Y(0.17));
      ctx.lineTo(X(u), Y(0.995));
      ctx.stroke();
    }
    ctx.fillStyle = style;
    for (const u of mirrored(NOSTRIL.uR)) {
      ctx.beginPath();
      ctx.ellipse(X(u), Y(NOSTRIL.t), S * 0.009, S * 0.012, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const u of mirrored(PIT.uR)) {
      ctx.beginPath();
      ctx.ellipse(X(u), Y(PIT.t), S * 0.007, S * 0.012, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  await pause();
  const heights = heightFromCanvas(height);
  return { map: make(color, anisotropy), normal: await normalMapFromHeightAsync(heights, S, S, 1.4 * (S / 512), true, anisotropy) };
}

/** Amber iris with radial fibres and a vertical slit pupil, centred on the sphere's +z (u = 0.25, v = 0.5). */
function createIris(): CanvasTexture {
  const W = 256;
  const H = 128;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#2a1606';
  g.fillRect(0, 0, W, H);
  const cx = W * 0.25;
  const cy = H * 0.5;
  const rx = W * 0.16;
  const ry = H * 0.33;
  g.save();
  g.translate(cx, cy);
  g.scale(rx, ry);
  const iris = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  iris.addColorStop(0, '#f6c040');
  iris.addColorStop(0.55, '#d78a18');
  iris.addColorStop(0.92, '#7a4208');
  iris.addColorStop(1, '#2a1606');
  g.fillStyle = iris;
  g.beginPath();
  g.arc(0, 0, 1, 0, Math.PI * 2);
  g.fill();
  const random = createRandom(7);
  g.lineWidth = 0.012;
  for (let i = 0; i < 90; i++) {
    const a = random() * Math.PI * 2;
    g.strokeStyle = random() > 0.5 ? 'rgba(90, 44, 4, .35)' : 'rgba(255, 220, 120, .3)';
    g.beginPath();
    g.moveTo(Math.cos(a) * 0.2, Math.sin(a) * 0.2);
    g.lineTo(Math.cos(a) * 0.95, Math.sin(a) * 0.95);
    g.stroke();
  }
  g.restore();
  g.fillStyle = '#050302';
  g.beginPath();
  g.ellipse(cx, cy, W * 0.017, H * 0.24, 0, 0, Math.PI * 2);
  g.fill();
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/* ── Body ───────────────────────────────────────────────────────────────────────────────────────────────────── */

interface Ring {
  point: Vector3;
  tangent: Vector3;
  normal: Vector3;
  binormal: Vector3;
  radius: number;
  v: number;
}

/** Radius along the body (0 = tail tip, 1 = base of the head): thin tail, thick middle, slender neck. */
function bodyRadius(s: number): number {
  const thick = 0.08 + 0.5 * smoothstep(0, 0.34, s) ** 0.75;
  return thick * (1 + 0.06 * Math.exp(-(((s - 0.45) / 0.15) ** 2))) * (1 - 0.42 * smoothstep(0.82, 0.985, s));
}

/** Cross-section: rounded back, flatter and slightly wider belly (a loaf rather than a circle). */
const BACK = 1;
const BELLY_DEPTH = 0.74;
const WIDTH = 1.08;

/**
 * Swept tube along the rings [from, to], relative to `origin`. With `spine`, every vertex also gets `aSpine`:
 * its ring centre (xyz) and how much the coil may squeeze there (w).
 */
function buildTube(rings: Ring[], from: number, to: number, radial: number, origin: Vector3, spine?: (s: number) => number): BufferGeometry {
  const count = to - from + 1;
  const positions = new Float32Array(count * (radial + 1) * 3);
  const normals = new Float32Array(positions.length);
  const uvs = new Float32Array(count * (radial + 1) * 2);
  const spines = spine ? new Float32Array(count * (radial + 1) * 4) : undefined;
  const vOffset = rings[from].v;
  for (let i = 0; i < count; i++) {
    const ring = rings[from + i];
    const weight = spine ? spine((from + i) / (rings.length - 1)) : 0;
    for (let j = 0; j <= radial; j++) {
      const angle = (j / radial - 0.5) * Math.PI * 2; // dorsal side at u = 0.5
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const a = c > 0 ? BACK : BELLY_DEPTH;
      const o = (i * (radial + 1) + j) * 3;
      const nx = c / a;
      const ny = s / WIDTH;
      const inv = 1 / Math.hypot(nx, ny);
      for (let k = 0; k < 3; k++) {
        const N = ring.normal.getComponent(k);
        const B = ring.binormal.getComponent(k);
        normals[o + k] = (N * nx + B * ny) * inv;
        positions[o + k] = ring.point.getComponent(k) - origin.getComponent(k) + (N * c * a + B * s * WIDTH) * ring.radius;
      }
      uvs.set([j / radial, ring.v - vOffset], (i * (radial + 1) + j) * 2);
      spines?.set([ring.point.x - origin.x, ring.point.y - origin.y, ring.point.z - origin.z, weight], (i * (radial + 1) + j) * 4);
    }
  }
  const index: number[] = [];
  for (let i = 0; i < count - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const b = a + radial + 1;
      index.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  if (spines) geometry.setAttribute('aSpine', new BufferAttribute(spines, 4));
  geometry.setIndex(index);
  return geometry;
}

/** Azimuth (radians, in the x / z plane) the serpent faces: towards the hero camera, a little off-axis. */
const HEADING = Math.atan2(0.43, -0.9) + 0.8;

/** Spline through the coil (spiralling up from the top of the base), neck and tail, relative to the group origin. */
function bodyCurve(): { curve: CatmullRomCurve3; neckStart: Vector3 } {
  const points: Vector3[] = [];
  const stepsPerTurn = 20;
  const turns = 2.5;
  const dir = -1; // winding direction
  const theta0 = HEADING - Math.PI; // the coil ends facing the camera
  const r0 = 3.7;
  const r1 = 2.2;
  const pitch = 1.04;
  const lift = 0.52;
  // Tail: tip raised, coming down to the first loop.
  for (const [dTheta, r, above] of [[-0.62, 5.4, 1.9], [-0.38, 4.8, 1.05], [-0.18, 4.2, 0.7]] as const) {
    const a = theta0 + dir * dTheta;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    points.push(new Vector3(x, above, z));
  }
  for (let k = 0; k <= turns * stepsPerTurn; k++) {
    const turn = k / stepsPerTurn;
    const a = theta0 + dir * turn * Math.PI * 2;
    const r = lerp(r0, r1, (turn / turns) ** 0.9);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    points.push(new Vector3(x, lift + pitch * turn, z));
  }
  const coilEnd = points[points.length - 1].clone();

  // Neck: up out of the last loop, then an S that ends facing the viewer, head tipped down.
  const f = new Vector3(Math.cos(HEADING), 0, Math.sin(HEADING));
  const y = coilEnd.y;
  const neck = [
    new Vector3(coilEnd.x * 0.62, y + 0.9, coilEnd.z * 0.62),
    new Vector3(coilEnd.x * 0.3, y + 2.3, coilEnd.z * 0.3),
    new Vector3(-f.x * 0.75, y + 3.5, -f.z * 0.75),
    new Vector3(f.x * 0.1, y + 4.7, f.z * 0.1),
    new Vector3(f.x * 1.7, y + 5.2, f.z * 1.7),
    new Vector3(f.x * 3.1, y + 4.7, f.z * 3.1),
  ];
  points.push(...neck);
  return { curve: new CatmullRomCurve3(points, false, 'centripetal'), neckStart: coilEnd };
}

/* ── Materials ──────────────────────────────────────────────────────────────────────────────────────────────── */

const COIL_VERTEX = /* glsl */ `
  #ifdef SERPENT_COIL
  {
    // tighten: the loop pulls in towards the coil's axis and the body swells (with a slow peristaltic wave)
    float w = aSpine.w * uCoil;
    vec3 c = aSpine.xyz;
    vec3 off = transformed - c;
    c.xz *= 1.0 - 0.085 * w;
    transformed = c + off * ( 1.0 + w * ( 0.1 + 0.07 * sin( uv.y * 0.8 - uCoilTime * 5.0 ) ) );
  }
  #endif
`;
const COIL_PARS = /* glsl */ `
  #ifdef SERPENT_COIL
  attribute vec4 aSpine;
  uniform float uCoil;
  uniform float uCoilTime;
  #endif
`;

function skinMaterial(maps: { map: Texture; normal: Texture }, envMap: Texture | null, coil: { uCoil: { value: number }; uCoilTime: { value: number } }, isCoil: boolean): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    map: maps.map,
    normalMap: maps.normal,
    normalScale: new Vector2(1, 1),
    roughness: 0.5,
    metalness: 0,
    // the skin colour at low strength keeps the brand yellow yellow in the shade and under orange light
    emissive: 0xffffff,
    emissiveMap: maps.map,
    emissiveIntensity: 0.24,
    envMap,
    envMapIntensity: 0.35,
  });
  material.defines = { SKIN_WRAP: '0.9', SKIN_RIM: '1.0', ...(isCoil ? { SERPENT_COIL: '' } : {}) };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sceneUniforms, coil);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${COIL_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${COIL_VERTEX}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${SCENE_PARS}`)
      // scale tips (high in the normal map's alpha) are glossy, the skin between them matte
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= mix( 1.35, 0.55, texture2D( normalMap, vNormalMapUv ).a );')
      .replace('#include <opaque_fragment>', `${SKIN_LIGHT}\n#include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => (isCoil ? 'serpent-coil' : 'serpent-skin');
  return material;
}

/** Shadow caster for the coil that follows the same squeeze as the visible body. */
function coilDepthMaterial(coil: { uCoil: { value: number }; uCoilTime: { value: number } }): MeshDepthMaterial {
  const material = new MeshDepthMaterial();
  material.defines = { SERPENT_COIL: '' };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, coil);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${COIL_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${COIL_VERTEX}`);
  };
  material.customProgramCacheKey = () => 'serpent-coil-depth';
  return material;
}

function createHead(tier: Tier, material: MeshStandardMaterial, eyeMaterial: Material): Group {
  const head = new Group();
  head.add(new Mesh(headGeometry(tier), material));
  // Eyes: set in the sockets under the brow ridges, looking out and a little forward.
  const radius = 0.085;
  const eyeGeometry = new SphereGeometry(radius, tier === 'high' ? 24 : 14, tier === 'high' ? 16 : 10);
  const p = new Vector3();
  const n = new Vector3();
  const m = new Matrix4();
  for (const u of [EYE.uR, 1 - EYE.uR]) {
    headPoint(u, EYE.t, p);
    headNormal(u, EYE.t, n);
    const eye = new Mesh(eyeGeometry, eyeMaterial);
    eye.position.copy(p).addScaledVector(n, -radius * 0.42);
    const look = n.clone().add(new Vector3(0, 0, 0.55)).normalize();
    m.lookAt(look.add(eye.position), eye.position, new Vector3(0, 1, 0));
    eye.quaternion.setFromRotationMatrix(m);
    head.add(eye);
  }
  return head;
}

function createTongue(): Group {
  const tongue = new Group();
  const material = new MeshStandardMaterial({ color: 0xb3121d, roughness: 0.35, emissive: 0x4a0406 });
  const tip = new MeshStandardMaterial({ color: 0x1a0507, roughness: 0.4 });
  const stem = new Mesh(new CylinderGeometry(0.018, 0.018, 0.34, 6).rotateX(Math.PI / 2).translate(0, 0, 0.17), material);
  tongue.add(stem);
  for (const side of [-1, 1]) {
    const fork = new Mesh(new CylinderGeometry(0.012, 0.004, 0.2, 5).rotateX(Math.PI / 2).translate(0, 0, 0.1), tip);
    fork.position.z = 0.33;
    fork.rotation.y = side * 0.4;
    tongue.add(fork);
  }
  return tongue;
}

function createRattle(): Group {
  const rattle = new Group();
  const material = new MeshStandardMaterial({ color: 0xcdbb8a, roughness: 0.42, emissive: 0x2a2010 });
  // interlocking keratin segments: a lobe and a waist each
  const profile = [new Vector2(0.02, 0), new Vector2(0.1, 0.02), new Vector2(0.145, 0.09), new Vector2(0.13, 0.17), new Vector2(0.085, 0.23), new Vector2(0.1, 0.27), new Vector2(0.04, 0.3)];
  const bead = new LatheGeometry(profile, 16).scale(1, 1, 0.62);
  for (let i = 0; i < 8; i++) {
    const segment = new Mesh(bead, material);
    const s = 0.62 + 0.5 * Math.sin((i / 7) * Math.PI * 0.85);
    segment.scale.set(s, 1, s);
    segment.position.y = i * 0.2;
    rattle.add(segment);
  }
  return rattle;
}

export interface SerpentStop extends StopObject {
  update(frame: StopFrame): boolean;
  dispose(): void;
}

export async function createSerpentStop(tier: Tier, envMap: Texture | null, anisotropy = 1, pause: Pause = yieldToBrowser): Promise<SerpentStop> {
  const high = tier === 'high';
  const group = new Group();
  // the base's maps are baked in the build worker meanwhile
  const plinthReady = createPlinth(tier, Math.min(high ? 8 : 2, anisotropy));
  // awaited later: mark it handled now so a failed job is not reported as an unhandled rejection meanwhile
  plinthReady.catch(() => {});

  const { curve, neckStart } = bodyCurve();
  const samples = high ? 600 : 280;
  const radial = high ? 22 : 11;
  curve.arcLengthDivisions = samples;
  const total = curve.getLength();
  const rings: Ring[] = [];
  const worldUp = new Vector3(0, 1, 0);
  let previousNormal = new Vector3(0, 1, 0);
  let v = 0;
  for (let i = 0; i <= samples; i++) {
    const s = i / samples;
    const point = curve.getPointAt(s);
    const tangent = curve.getTangentAt(s);
    // dorsal "up" frame: world up where the body is roughly horizontal, carried over where it climbs
    const normal = Math.abs(tangent.dot(worldUp)) < 0.9 ? worldUp.clone().addScaledVector(tangent, -tangent.dot(worldUp)) : previousNormal.clone().addScaledVector(tangent, -tangent.dot(previousNormal));
    normal.normalize();
    previousNormal = normal;
    const radius = bodyRadius(s);
    if (i > 0) v += ((total / samples) * COLS) / (ROWS * 1.25 * Math.PI * 2 * (radius + rings[i - 1].radius) * 0.5);
    rings.push({ point, tangent, normal, binormal: new Vector3().crossVectors(tangent, normal), radius, v });
  }
  // Split at the end of the coil: the neck pivots there.
  let split = 0;
  let best = Infinity;
  rings.forEach((r, i) => {
    const d = r.point.distanceTo(neckStart);
    if (d < best) {
      best = d;
      split = i;
    }
  });
  const splitS = split / samples;

  const aniso = Math.min(high ? 8 : 2, anisotropy);
  await pause();
  const skin = await createSkin(tier, aniso, pause);
  await pause();
  const headSkin = await createHeadSkin(tier, aniso, pause);
  await pause();
  const coilUniforms = { uCoil: { value: 0 }, uCoilTime: { value: 0 } };
  const coilMaterial = skinMaterial(skin, envMap, coilUniforms, true);
  const neckMaterial = skinMaterial(skin, envMap, coilUniforms, false);
  const headMaterial = skinMaterial(headSkin, envMap, coilUniforms, false);
  const iris = createIris();
  const eyeMaterial = high
    ? new MeshPhysicalMaterial({ map: iris, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.03, envMap, envMapIntensity: 1.6 })
    : new MeshStandardMaterial({ map: iris, roughness: 0.14 });

  // the coil may squeeze everywhere except the raised tail (rattle) and the end that carries the neck
  const squeeze = (s: number) => smoothstep(0.04, 0.12, s) * (1 - smoothstep(splitS - 0.1, splitS - 0.015, s));
  const coil = new Mesh(buildTube(rings, 0, split, radial, new Vector3(), squeeze), coilMaterial);
  const depthMaterial = high ? coilDepthMaterial(coilUniforms) : undefined;
  if (depthMaterial) coil.customDepthMaterial = depthMaterial;
  const neckPivot = new Group();
  neckPivot.position.copy(rings[split].point);
  const neck = new Mesh(buildTube(rings, split, samples, radial, rings[split].point), neckMaterial);
  neckPivot.add(neck);
  for (const m of [coil, neck]) {
    m.castShadow = high;
    m.receiveShadow = high;
  }

  // Head: pivots at the end of the neck, facing along the neck's end tangent.
  const last = rings[samples];
  const headPivot = new Group();
  headPivot.position.copy(last.point).sub(rings[split].point);
  const restQuaternion = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), last.tangent);
  headPivot.quaternion.copy(restQuaternion);
  const head = createHead(tier, headMaterial, eyeMaterial);
  head.scale.setScalar(1.55);
  head.position.z = 0.5;
  head.traverse((o) => {
    (o as Mesh).castShadow = high;
  });
  const tongue = createTongue();
  tongue.position.set(0, -0.08, 0.84);
  head.add(tongue);
  headPivot.add(head);
  neckPivot.add(headPivot);

  // Rattle at the raised tail tip, pointing away from the body.
  const rattle = createRattle();
  const tip = rings[0];
  rattle.position.copy(tip.point);
  rattle.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), tip.tangent.clone().negate());
  rattle.translateY(-0.02);

  // The group origin is the top of the base (placed in the plaza by `world.ts`).
  const plinth = await plinthReady;
  group.add(coil, neckPivot, rattle, ...plinth.meshes);

  // --- reactions ---------------------------------------------------------------------------------------------
  const restForward = new Vector3(0, 0, 1).applyQuaternion(restQuaternion);
  const restYaw = Math.atan2(restForward.x, restForward.z);
  const restPitch = Math.asin(restForward.y);
  const pitchAxis = new Vector3().crossVectors(restForward, worldUp).normalize();
  const heading = new Vector3(Math.cos(HEADING), 0, Math.sin(HEADING));
  const neckTiltAxis = new Vector3().crossVectors(worldUp, heading).normalize();
  const qYaw = new Quaternion();
  const qPitch = new Quaternion();
  const qNeck = new Quaternion();
  const headWorld = new Vector3();
  const ray = new Vector3();
  const target = new Vector3();
  const ndc = new Vector3();
  let yaw = 0;
  let pitch = 0;
  let tension = 0;
  let lastFlick = -10;
  let wasEnergetic = false;
  const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

  return {
    group,
    update({ time, dt, reduced, camera, input }) {
      if (reduced) {
        neckPivot.quaternion.identity();
        headPivot.quaternion.copy(restQuaternion);
        coilUniforms.uCoil.value = 0;
        tongue.scale.z = 0.001;
        tongue.rotation.x = 0;
        rattle.rotation.set(0, 0, 0);
        yaw = pitch = tension = 0;
        return false;
      }
      const k = 1 - Math.exp(-dt * 4);
      headPivot.getWorldPosition(headWorld);

      // where the head should look: the point under the cursor (or the tilt), a quarter of the way out of the screen
      // plane towards the viewer, so the serpent turns to the cursor and still shows its face
      let yawTarget = 0;
      let pitchTarget = 0;
      if (input.steer > 0.001) {
        ray.set(input.look.x, input.look.y, 0.5).unproject(camera).sub(camera.position).normalize();
        target.copy(camera.position).addScaledVector(ray, camera.position.distanceTo(headWorld) * 0.75).sub(headWorld).normalize();
        yawTarget = Math.max(-1.1, Math.min(1.1, wrapAngle(Math.atan2(target.x, target.z) - restYaw))) * input.steer;
        pitchTarget = Math.max(-0.4, Math.min(0.45, Math.asin(Math.max(-1, Math.min(1, target.y))) - restPitch)) * input.steer;
      }
      yaw += (yawTarget - yaw) * k;
      pitch += (pitchTarget - pitch) * k;

      // cursor close to the head: tense up and flick the tongue
      ndc.copy(headWorld).project(camera);
      const distance = Math.hypot((input.pointer.x - ndc.x) * camera.aspect, input.pointer.y - ndc.y) / 2;
      const approach = input.presence * (1 - smoothstep(0.08, 0.42, distance));
      if (approach > 0.45 && time - lastFlick > 1.3) lastFlick = time;
      const energetic = input.energy > 0.5;
      if (energetic && !wasEnergetic && time - lastFlick > 0.8) lastFlick = time;
      wasEnergetic = energetic;

      // scroll speed: the coil tightens, the neck draws back like before a strike
      const tense = Math.min(1, input.energy * 1.15 + approach * 0.45);
      tension += (tense - tension) * (1 - Math.exp(-dt * (tense > tension ? 6 : 1.4)));
      coilUniforms.uCoil.value = tension;
      coilUniforms.uCoilTime.value = time;

      const sway = Math.sin(time * 0.45) * 0.07;
      qYaw.setFromAxisAngle(worldUp, sway + yaw * 0.4);
      qNeck.setFromAxisAngle(neckTiltAxis, -tension * 0.16 + Math.sin(time * 0.7 + 1) * 0.03);
      neckPivot.quaternion.copy(qYaw).multiply(qNeck);
      qYaw.setFromAxisAngle(worldUp, yaw * 0.6);
      qPitch.setFromAxisAngle(pitchAxis, pitch + tension * 0.12);
      headPivot.quaternion.copy(qYaw).multiply(qPitch).multiply(restQuaternion);

      // tongue: an idle flick every few seconds, three fast ones when provoked
      const cycle = (time % 3.1) / 3.1;
      const idle = cycle < 0.16 ? Math.sin((cycle / 0.16) * Math.PI) ** 0.6 : 0;
      const since = time - lastFlick;
      const provoked = since < 0.66 ? Math.abs(Math.sin((since / 0.22) * Math.PI)) ** 0.6 : 0;
      tongue.scale.z = Math.max(0.001, idle, provoked);
      tongue.rotation.x = provoked > 0 ? Math.sin(time * 42) * 0.18 : 0;
      rattle.rotation.z = Math.sin(time * 38) * (0.05 + tension * 0.06);
      rattle.rotation.x = Math.sin(time * 31) * (0.04 + tension * 0.05);
      // still turning towards the cursor, still coiling or uncoiling, or mid-flick
      return Math.abs(yawTarget - yaw) + Math.abs(pitchTarget - pitch) + Math.abs(tense - tension) > 0.004 || provoked > 0;
    },
    dispose() {
      depthMaterial?.dispose();
      iris.dispose();
      plinth.dispose();
    },
  };
}
