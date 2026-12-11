/**
 * The brand lion (`src/assets/brand/lion-mask.png`, a roaring maned lion in profile facing right) sculpted as a
 * bas-relief height field (odd/tasks/threejs-gsap.md S13). Pure maths on typed arrays, no three.js and no DOM, so the
 * scene can run it on the decoded mask and it can be checked on its own.
 *
 * The mask is a stencil: black = mane and the strokes that draw the face, white holes = the face, the inner ear and the
 * teeth, and the open mouth is a gap to the outside. A stencil carved as it is reads as a blob with a hole where the
 * face should be, so the parts are told apart and modelled one by one:
 *
 *  - head: everything that is not the outside, plus the open mouth (closed off between the jaws), as one rounded mass
 *    with a crisp chisel cut round its silhouette
 *  - face: the white face (with the thin strokes inside it) stands proud of the mane, with a trench along the ruff so
 *    the profile casts a clear shadow line; brow ridge, deep-set eye with a drilled pupil, broad muzzle, nose leather,
 *    cheek and lower jaw are sculpted as soft volumes at landmarks of the artwork; the face strokes become V-cut lines
 *  - mane: thick locks that sweep back from the face in flame-like curls, deep grooves between them and fine strands
 *  - mouth: a deep cavity between the jaws, with the fangs standing out of it; the inner ear is a hollow bowl
 *
 * Landmarks are fractions of the artwork (x right, y down), so any sampling resolution works.
 */
import { createNoise, smoothstep } from './noise';

export interface LionRelief {
  /** Height out of the stone at each sample, world units (0 = the surrounding panel). */
  height: Float32Array;
  /** 0..1: the carved head (1) against the panel round it (0), softened over a few samples. */
  head: Float32Array;
}

const INF = 1e20;

/** Squared distance transform of a sampled function (Felzenszwalb & Huttenlocher), in place over one line. */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/** Euclidean distance (in samples) from every sample to the nearest sample where `feature` is set. */
export function distanceTo(feature: Uint8Array, w: number, h: number): Float32Array {
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const grid = new Float64Array(w * h);
  for (let i = 0; i < grid.length; i++) grid[i] = feature[i] ? 0 : INF;
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
    edt1d(f, h, d, v, z);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
    edt1d(f, w, d, v, z);
    for (let x = 0; x < w; x++) out[y * w + x] = Math.sqrt(d[x]);
  }
  return out;
}

/** Three passes of a box blur ≈ a gaussian of the given radius (samples); returns a new array. */
export function blur(source: Float32Array, w: number, h: number, radius: number): Float32Array {
  const out = new Float32Array(source);
  const r = Math.max(1, Math.round(radius / 1.7));
  const tmp = new Float32Array(source.length);
  const pass = (from: Float32Array, to: Float32Array, horizontal: boolean) => {
    const length = horizontal ? w : h;
    const lines = horizontal ? h : w;
    const stride = horizontal ? 1 : w;
    const lineStride = horizontal ? w : 1;
    for (let line = 0; line < lines; line++) {
      const base = line * lineStride;
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += from[base + Math.min(length - 1, Math.max(0, i)) * stride];
      for (let i = 0; i < length; i++) {
        to[base + i * stride] = sum / (r * 2 + 1);
        sum += from[base + Math.min(length - 1, i + r + 1) * stride] - from[base + Math.max(0, i - r) * stride];
      }
    }
  };
  for (let i = 0; i < 3; i++) {
    pass(out, tmp, true);
    pass(tmp, out, false);
  }
  return out;
}

/** Labels the 4-connected regions where `on` is set; returns the label per sample (0 = off) and each region's size. */
function regions(on: Uint8Array, w: number, h: number): { label: Int32Array; sizes: number[] } {
  const label = new Int32Array(w * h);
  const sizes = [0];
  const stack = new Int32Array(w * h);
  for (let start = 0; start < on.length; start++) {
    if (!on[start] || label[start]) continue;
    const id = sizes.length;
    let top = 0;
    let size = 0;
    stack[top++] = start;
    label[start] = id;
    while (top) {
      const i = stack[--top];
      size++;
      const x = i % w;
      const y = (i - x) / w;
      if (x > 0 && on[i - 1] && !label[i - 1]) (label[i - 1] = id), (stack[top++] = i - 1);
      if (x < w - 1 && on[i + 1] && !label[i + 1]) (label[i + 1] = id), (stack[top++] = i + 1);
      if (y > 0 && on[i - w] && !label[i - w]) (label[i - w] = id), (stack[top++] = i - w);
      if (y < h - 1 && on[i + w] && !label[i + w]) (label[i + w] = id), (stack[top++] = i + w);
    }
    sizes.push(size);
  }
  return { label, sizes };
}

/** Landmarks of the artwork, as fractions of its width (x) and height (y). */
const L = {
  /** Centre the mane's locks sweep round (behind the cheek). */
  maneCentre: [0.7, 0.5],
  /** The open mouth: between the jaws (x from `left`), closed by the line from the upper lip to the lower jaw. */
  mouth: { left: 0.772, top: 0.522, bottom: 0.676, lip: [0.99, 0.538], jaw: [0.9, 0.66] },
  eye: [0.79, 0.372],
  pupil: [0.797, 0.369],
  brow: [
    [0.7, 0.33],
    [0.86, 0.36],
  ],
  forehead: [0.7, 0.3],
  muzzle: [0.87, 0.475],
  nose: [0.958, 0.462],
  cheek: [0.73, 0.53],
  jaw: [0.83, 0.725],
} as const;

/**
 * Sculpts the relief from the mask's alpha (`w` × `h` samples, row 0 at the top). Heights in world units: the panel is 0, the deepest point of the mane ≈ 3, the muzzle ≈ 5, the mouth cavity ≈ −1.2.
 */
export function sculptLion(alpha: Float32Array, w: number, h: number): LionRelief {
  const n = w * h;
  /** Sample counts per pixel of the 894 px wide artwork. */
  const s = w / 894;
  const noise = createNoise(131);
  const fine = createNoise(137);

  // --- parts of the stencil ----------------------------------------------------------------------------------
  const solid = new Uint8Array(n);
  for (let i = 0; i < n; i++) solid[i] = alpha[i] >= 0.5 ? 1 : 0;
  const open = new Uint8Array(n);
  for (let i = 0; i < n; i++) open[i] = solid[i] ? 0 : 1;
  const { label, sizes } = regions(open, w, h);
  // the outside: every region of the background that touches the border
  const outsideIds = new Set<number>();
  for (let x = 0; x < w; x++) outsideIds.add(label[x]).add(label[(h - 1) * w + x]);
  for (let y = 0; y < h; y++) outsideIds.add(label[y * w]).add(label[y * w + w - 1]);
  outsideIds.delete(0);
  // enclosed holes, largest first: the face, the inner ear, then the teeth
  const holes = sizes.map((size, id) => ({ id, size })).filter(({ id }) => id > 0 && !outsideIds.has(id)).sort((a, b) => b.size - a.size);
  const faceId = holes[0]?.id ?? -1;
  const earId = holes[1]?.id ?? -1;
  const toothIds = new Set(holes.slice(2).map(({ id }) => id));

  const outside = new Uint8Array(n);
  const mouth = new Uint8Array(n);
  const head = new Uint8Array(n);
  const face = new Uint8Array(n);
  const ear = new Float32Array(n);
  const teeth = new Float32Array(n);
  const m = L.mouth;
  for (let y = 0; y < h; y++) {
    const fy = y / h;
    // x of the line that closes the mouth between the upper lip and the lower jaw
    const t = (fy - m.lip[1]) / (m.jaw[1] - m.lip[1]);
    const closeX = m.lip[0] + (m.jaw[0] - m.lip[0]) * Math.min(1, Math.max(0, t));
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const fx = x / w;
      const out = outsideIds.has(label[i]);
      outside[i] = out ? 1 : 0;
      mouth[i] = out && fy > m.top && fy < m.bottom && fx > m.left && fx < closeX ? 1 : 0;
      head[i] = !out || mouth[i] ? 1 : 0;
      face[i] = label[i] === faceId ? 1 : 0;
      ear[i] = label[i] === earId ? 1 : 0;
      teeth[i] = toothIds.has(label[i]) ? 1 : 0;
    }
  }

  // the face zone: the white face closed over its thin inner strokes (but not over the thick ruff round it)
  const toFace = distanceTo(face, w, h);
  const grown = new Uint8Array(n);
  const close = 15 * s;
  for (let i = 0; i < n; i++) grown[i] = toFace[i] <= close ? 1 : 0;
  const notGrown = new Uint8Array(n);
  for (let i = 0; i < n; i++) notGrown[i] = grown[i] ? 0 : 1;
  const toEdge = distanceTo(notGrown, w, h);
  const zone = new Uint8Array(n);
  for (let i = 0; i < n; i++) zone[i] = toEdge[i] > close && head[i] && !mouth[i] ? 1 : 0;
  const toZone = distanceTo(zone, w, h);
  const strokes = new Float32Array(n);
  for (let i = 0; i < n; i++) strokes[i] = zone[i] && solid[i] ? 1 : 0;

  const notHead = new Uint8Array(n);
  for (let i = 0; i < n; i++) notHead[i] = head[i] ? 0 : 1;
  const inside = distanceTo(notHead, w, h);

  const zoneSoft = blur(Float32Array.from(zone), w, h, 7 * s);
  const strokeSoft = blur(strokes, w, h, 2.2 * s);
  const mouthSoft = blur(Float32Array.from(mouth), w, h, 3.5 * s);
  const earSoft = blur(ear, w, h, 7 * s);
  const teethSoft = blur(teeth, w, h, 1.6 * s);

  // --- heights -----------------------------------------------------------------------------------------------
  const height = new Float32Array(n);
  const headOut = new Float32Array(n);
  const gauss = (fx: number, fy: number, cx: number, cy: number, sx: number, sy = sx) => Math.exp(-(((fx - cx) / sx) ** 2 + ((fy - cy) / sy) ** 2) / 2);
  const [bx0, by0] = L.brow[0];
  const [bx1, by1] = L.brow[1];
  const browLength = Math.hypot(bx1 - bx0, (by1 - by0) * (h / w));
  for (let y = 0; y < h; y++) {
    const fy = y / h;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const fx = x / w;
      if (!head[i]) continue;
      const d = inside[i] / s; // artwork pixels from the silhouette
      // a crisp chisel cut round the silhouette, then a rounded mass
      let z = 0.8 * smoothstep(0, 2.5, d) + 2.2 * (1 - Math.exp(-d / 70));
      // the head turns a little towards the viewer's right: the face side stands further out than the back of the mane
      z += 0.9 * smoothstep(0.15, 0.85, fx) * smoothstep(0, 20, d);

      // mane: thick locks sweeping back from the face, curling as they go, with fine strands along them
      const dx = (fx - L.maneCentre[0]) * w;
      const dy = (fy - L.maneCentre[1]) * h;
      const r = Math.hypot(dx, dy) / s;
      const theta = Math.atan2(dy, dx);
      const warp = 1.6 * noise(fx * 5.5, fy * 4.6);
      const phase = theta * 12 + r / 62 + warp;
      const lock = 0.5 + 0.5 * Math.cos(phase);
      const strands = Math.cos(phase * 5 + 2.2 * fine(fx * 18, fy * 18)); // a whole multiple: no seam where the angle wraps
      const ruff = toZone[i] / s; // artwork pixels from the face
      const maneWeight = smoothstep(4, 46, ruff) * smoothstep(1, 12, d);
      z += maneWeight * ((Math.pow(lock, 0.55) - 0.62) * 1.25 + 0.1 * strands * lock);
      // the trench along the ruff: the face stands out of it with a shadow line
      z -= 0.75 * (1 - smoothstep(0, 16, ruff)) * (1 - zoneSoft[i]);

      // face: a raised plane modelled with soft volumes at the artwork's landmarks
      const f = zoneSoft[i];
      if (f > 0.001) {
        let lift = 1.25;
        lift += 0.55 * gauss(fx, fy, L.forehead[0], L.forehead[1], 0.07);
        lift += 1.45 * gauss(fx, fy, L.muzzle[0], L.muzzle[1], 0.06, 0.05);
        lift += 0.55 * gauss(fx, fy, L.nose[0], L.nose[1], 0.024, 0.02);
        lift += 0.55 * gauss(fx, fy, L.cheek[0], L.cheek[1], 0.07, 0.08);
        lift += 0.65 * gauss(fx, fy, L.jaw[0], L.jaw[1], 0.06, 0.04);
        // brow ridge: a ridge along a short line over the eye
        const t = Math.max(0, Math.min(1, ((fx - bx0) * (bx1 - bx0) + (fy - by0) * (by1 - by0) * (h / w) ** 2) / (browLength * browLength)));
        const along = Math.hypot(fx - (bx0 + (bx1 - bx0) * t), (fy - (by0 + (by1 - by0) * t)) * (h / w));
        lift += 0.6 * Math.exp(-((along / 0.016) ** 2) / 2);
        // the eye: a socket under the brow, a rounded eyeball, a drilled pupil
        lift -= 0.85 * gauss(fx, fy, L.eye[0], L.eye[1], 0.026, 0.02);
        lift += 0.4 * gauss(fx, fy, L.eye[0] + 0.004, L.eye[1], 0.011, 0.009);
        lift -= 0.7 * gauss(fx, fy, L.pupil[0], L.pupil[1], 0.0045);
        z += f * lift;
        // the strokes of the face: V-cut lines
        z -= 0.75 * strokeSoft[i] * f;
      }
      // the inner ear: a hollow bowl
      z -= 1.3 * earSoft[i];
      // the open mouth: a deep cavity between the jaws, the fangs standing out of it
      const mo = mouthSoft[i];
      if (mo > 0.001) z = z * (1 - mo) + (-1.2 + 0.25 * fine(fx * 30, fy * 30)) * mo;
      const tooth = teethSoft[i];
      if (tooth > 0.001) z = Math.max(z, z * (1 - tooth) + 3.6 * tooth);
      height[i] = z;
      headOut[i] = 1;
    }
  }
  // a last light blur rounds off the stair steps the binary parts leave along every cut
  return { height: blur(height, w, h, 1.3), head: blur(headOut, w, h, 1.5 * s) };
}
