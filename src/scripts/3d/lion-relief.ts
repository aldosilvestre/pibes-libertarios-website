/**
 * The brand lion (`src/assets/brand/lion-mask.png`, the roaring maned lion of Milei's iconography, in profile facing
 * right) sculpted as a bas-relief height field (odd/tasks/threejs-gsap.md S13, S16). Pure maths on typed arrays, no
 * three.js and no DOM, so the scene can run it on the decoded mask and it can be checked on its own.
 *
 * The mask is a stencil: black = mane and the strokes that draw the face, white holes = the face, the inner ear and the
 * teeth, and the open mouth is a gap to the outside. A stencil carved as it is reads as a blob with a hole where the
 * face should be, so the parts are told apart and modelled one by one, the way a mason would cut them, with forms
 * that still read when the whole lion is only a couple of hundred pixels wide (a phone):
 *
 *  - head: everything that is not the outside, plus the open mouth (closed off between the jaws), as one rounded mass
 *    with a crisp chisel cut round its silhouette
 *  - face: the white face together with the thin strokes inside and along it (lips, jaw, nose) stands well proud of the
 *    mane, its edge cut steep and a deep channel along the ruff, so the profile separates from the mane by a hard
 *    shadow line. On it, at landmarks of the artwork: forehead, a heavy brow over an almond eye (lids, eyeball, a
 *    drilled pupil with a raised catch-light boss), the bridge of the nose, the nose leather with a drilled nostril,
 *    the whisker pad, cheek and a strong lower jaw and chin. The remaining strokes become shallow, rounded grooves
 *  - mouth: a deep cavity between the jaws; the lips round it stay raised, the upper and lower fangs and teeth stand
 *    out of it as rounded points
 *  - mane: a few bold, rounded locks that follow the artwork's own spikes (one lock per spike of the silhouette,
 *    found along the curl the locks sweep back with) in a long S, each a little in front of or behind its neighbours,
 *    with a deep V between them; round the face a ruff of shorter tufts lies over them. No fine strands (they turn to
 *    grain from a distance)
 *  - ear: a hollow bowl with a raised rim
 *
 * Landmarks are in pixels of the 894 × 1068 artwork (x right, y down), so any sampling resolution works.
 */
import { createRandom, smoothstep } from './noise';

export interface LionRelief {
  /** Height out of the stone at each sample, world units (0 = the surrounding panel). */
  height: Float32Array;
  /** 0..1: the carved head (1) against the panel round it (0), softened over a few samples. */
  head: Float32Array;
  /** 0..1: the face (1), standing out of the mane; the mouth's cavity is not face. */
  face: Float32Array;
  /**
   * 0..1: how enclosed the deep hollows are (the open mouth, the ear's bowl) beyond what a local ambient occlusion
   * sees: they are wider than its reach, yet hardly any sky gets into them.
   */
  cavity: Float32Array;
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

/** Size of the artwork the landmarks are measured on (pixels). */
const ART_W = 894;
const ART_H = 1068;

/** Landmarks of the artwork, in its pixels (x right, y down). Ellipses: centre, half axes, tilt (rad, + = clockwise). */
const L = {
  /** Centre the mane's locks sweep round (behind the cheek), and how much they curl as they grow out (rad per pixel). */
  mane: { x: 626, y: 534, swirl: 1 / 744 },
  /** The ruff's tufts radiate from the middle of the face. */
  ruff: { x: 770, y: 520, tufts: 20 },
  /** The open mouth: between the jaws (x from `left`), closed by the line from the upper lip to the lower jaw. */
  mouth: { left: 690, top: 557, bottom: 722, lip: [885, 575], jaw: [805, 705] },
  eye: { x: 702, y: 404, a: 45, b: 18, tilt: 0.24 },
  pupil: { x: 716, y: 402, r: 9 },
  /** The catch-light: a small boss left standing in the drilled pupil, where the raking light falls. */
  glint: { x: 711, y: 398, r: 3.4 },
  brow: [
    [636, 372],
    [764, 384],
  ],
  forehead: { x: 655, y: 318 },
  bridge: [
    [748, 398],
    [842, 486],
  ],
  nose: { x: 856, y: 514, a: 30, b: 17, tilt: 0.12 },
  nostril: { x: 846, y: 523, a: 8, b: 5, tilt: 0.45 },
  whisker: { x: 768, y: 521 },
  cheek: { x: 628, y: 540 },
  jaw: { x: 718, y: 790 },
} as const;

/** Normalised radius of (x, y) in a tilted ellipse: 1 on its outline. */
function ellipse(x: number, y: number, e: { x: number; y: number; a: number; b: number; tilt: number }): number {
  const dx = x - e.x;
  const dy = y - e.y;
  const c = Math.cos(e.tilt);
  const s = Math.sin(e.tilt);
  return Math.hypot((dx * c + dy * s) / e.a, (-dx * s + dy * c) / e.b);
}

/** Distance from (x, y) to the segment a–b. */
function segment(x: number, y: number, [ax, ay]: readonly number[], [bx, by]: readonly number[]): number {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
}

/**
 * The mane's locks, one per spike of the silhouette. `radius` is the silhouette's distance from the mane's centre per
 * bin of direction round it, measured with the curl taken out (so a lock keeps one direction from its root to its tip).
 * It has a peak per spike and a dip per notch between two spikes: each peak becomes a lock's crest (phase k), each dip
 * the groove between two locks (phase k + 0.5). Notches shallower than `prominence` pixels do not split a lock.
 */
function lockPhases(radius: Float64Array, prominence: number): { phase: Float64Array; count: number } {
  const bins = radius.length;
  const at = (i: number) => radius[((i % bins) + bins) % bins];
  // smooth a little, then every bin that is the highest of its neighbourhood is a candidate crest
  const r = Float64Array.from(radius, (_, i) => (at(i - 2) + at(i - 1) * 2 + at(i) * 3 + at(i + 1) * 2 + at(i + 2)) / 9);
  let peaks: number[] = [];
  for (let i = 0; i < bins; i++) {
    let top = true;
    for (let k = -8; k <= 8 && top; k++) if (k && r[(i + k + bins) % bins] > r[i]) top = false;
    if (top && r[i] > 0 && (peaks.length === 0 || i - peaks[peaks.length - 1] > 8)) peaks.push(i);
  }
  const span = (a: number, b: number) => (b > a ? b - a : b + bins - a);
  const valley = (a: number, b: number) => {
    let best = a;
    for (let k = 1; k < span(a, b); k++) if (r[(a + k) % bins] < r[best % bins]) best = a + k;
    return best % bins;
  };
  // merge the crests whose notch is too shallow: the lower one goes
  for (;;) {
    if (peaks.length < 4) break;
    let weakest = -1;
    let weakestDrop = Infinity;
    for (let i = 0; i < peaks.length; i++) {
      const a = peaks[i];
      const b = peaks[(i + 1) % peaks.length];
      const drop = Math.min(r[a], r[b]) - r[valley(a, b)];
      if (drop < weakestDrop) {
        weakestDrop = drop;
        weakest = r[a] < r[b] ? i : (i + 1) % peaks.length;
      }
    }
    if (weakestDrop >= prominence) break;
    peaks = peaks.filter((_, i) => i !== weakest);
  }
  // phase: k on crest k, k + 0.5 at the following notch, linear in between (unwrapped round the circle)
  const phase = new Float64Array(bins);
  const count = peaks.length;
  for (let k = 0; k < count; k++) {
    const a = peaks[k];
    const b = peaks[(k + 1) % count];
    const v = valley(a, b);
    const toValley = span(a, v) || 1;
    const toNext = span(v, b) || 1;
    for (let j = 0; j < span(a, b); j++) {
      const i = (a + j) % bins;
      phase[i] = j <= toValley ? k + (0.5 * j) / toValley : k + 0.5 + (0.5 * (j - toValley)) / toNext;
    }
  }
  return { phase, count };
}

/**
 * Sculpts the relief from the mask's alpha (`w` × `h` samples, row 0 at the top). Heights in world units: the panel is
 * 0, the mane rises to ≈ 3.5, the face to ≈ 5.5 (the muzzle and the nose the highest), the mouth's cavity ≈ −1.9.
 */
export function sculptLion(alpha: Float32Array, w: number, h: number): LionRelief {
  const n = w * h;
  /** Samples per pixel of the artwork. */
  const s = w / ART_W;
  const sy = h / ART_H;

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

  const mouth = new Uint8Array(n);
  const head = new Uint8Array(n);
  const face = new Uint8Array(n);
  const ear = new Uint8Array(n);
  const teeth = new Uint8Array(n);
  const m = L.mouth;
  for (let y = 0; y < h; y++) {
    const py = y / sy;
    // x of the line that closes the mouth between the upper lip and the lower jaw
    const t = (py - m.lip[1]) / (m.jaw[1] - m.lip[1]);
    const closeX = m.lip[0] + (m.jaw[0] - m.lip[0]) * Math.min(1, Math.max(0, t));
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const px = x / s;
      const out = outsideIds.has(label[i]);
      mouth[i] = out && py > m.top && py < m.bottom && px > m.left && px < closeX ? 1 : 0;
      head[i] = !out || mouth[i] ? 1 : 0;
      face[i] = label[i] === faceId ? 1 : 0;
      ear[i] = label[i] === earId ? 1 : 0;
      teeth[i] = toothIds.has(label[i]) ? 1 : 0;
    }
  }

  // the face zone: the white face with the strokes inside and along it (eye, nose, lips, jaw). Thin strokes are found
  // by closing everything light; thick ones (the eye, the nose leather, the jaws) because the face surrounds them: most
  // rays cast from them meet the face (or the open mouth, or the air in front of the profile) within a short reach,
  // which is never true of the thick ruff round the face
  const toFace = distanceTo(face, w, h);
  const close = 15 * s;
  const toLight = distanceTo(open, w, h);
  const grown = new Uint8Array(n);
  for (let i = 0; i < n; i++) grown[i] = toLight[i] <= close ? 0 : 1; // 1 = not reached by the grown light
  const toUngrown = distanceTo(grown, w, h);
  const toEar = distanceTo(ear, w, h);
  const zone = new Uint8Array(n);
  const reach = 48 * s;
  const RAYS = 12;
  const enclosed = (x0: number, y0: number): boolean => {
    let faceHits = 0;
    let lightHits = 0;
    for (let k = 0; k < RAYS; k++) {
      const dx = Math.cos((k / RAYS) * 2 * Math.PI);
      const dy = Math.sin((k / RAYS) * 2 * Math.PI);
      for (let t = 1; t <= reach; t++) {
        const x = Math.round(x0 + dx * t);
        const y = Math.round(y0 + dy * t);
        if (x < 0 || y < 0 || x >= w || y >= h) break;
        const j = y * w + x;
        if (face[j] || teeth[j]) {
          faceHits++;
          lightHits++;
          break;
        }
        if (open[j] && !ear[j]) {
          lightHits++;
          break;
        }
      }
    }
    return faceHits >= 4 && lightHits >= RAYS - 3;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!head[i] || mouth[i] || toEar[i] <= 10 * s) continue;
      if (toUngrown[i] > close && toFace[i] <= 30 * s) zone[i] = 1;
      else if (solid[i] && toFace[i] <= 40 * s && enclosed(x, y)) zone[i] = 1;
    }
  }
  const toZone = distanceTo(zone, w, h);
  const toMouth = distanceTo(mouth, w, h);
  const strokes = new Float32Array(n);
  for (let i = 0; i < n; i++) strokes[i] = zone[i] && solid[i] && !teeth[i] && toMouth[i] > 26 * s ? 1 : 0;

  const notHead = new Uint8Array(n);
  for (let i = 0; i < n; i++) notHead[i] = head[i] ? 0 : 1;
  const inside = distanceTo(notHead, w, h);
  const notTeeth = new Uint8Array(n);
  for (let i = 0; i < n; i++) notTeeth[i] = teeth[i] ? 0 : 1;
  const inTooth = distanceTo(notTeeth, w, h);

  const zoneEdge = blur(Float32Array.from(zone), w, h, 2.4 * s);
  const zoneSoft = blur(Float32Array.from(zone), w, h, 9 * s);
  const strokeSoft = blur(strokes, w, h, 3.2 * s);
  const mouthSoft = blur(Float32Array.from(mouth), w, h, 3 * s);
  const earSoft = blur(Float32Array.from(ear), w, h, 6 * s);
  const teethSoft = blur(Float32Array.from(teeth), w, h, 1.4 * s);

  // --- the mane's locks: one per spike of the silhouette -------------------------------------------------------
  const BINS = 1440;
  const swirlAngle = (px: number, py: number) => {
    const dx = px - L.mane.x;
    const dy = py - L.mane.y;
    const a = Math.atan2(dy, dx) + Math.hypot(dx, dy) * L.mane.swirl;
    return ((((a + Math.PI) / (2 * Math.PI)) % 1) + 1) % 1; // 0..1 round the circle
  };
  const outline = new Float64Array(BINS);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!head[i]) continue;
      const px = x / s;
      const py = y / sy;
      const bin = Math.min(BINS - 1, Math.floor(swirlAngle(px, py) * BINS));
      outline[bin] = Math.max(outline[bin], Math.hypot(px - L.mane.x, py - L.mane.y));
    }
  }
  const locks = lockPhases(outline, 34);
  const random = createRandom(173);
  /** How far each lock stands in front of (+) or behind (−) its neighbours. */
  const lift = Array.from({ length: locks.count }, () => random() * 2 - 1);

  // --- heights -----------------------------------------------------------------------------------------------
  const height = new Float32Array(n);
  const headOut = new Float32Array(n);
  const gauss = (px: number, py: number, cx: number, cy: number, sx: number, syy = sx) => Math.exp(-(((px - cx) / sx) ** 2 + ((py - cy) / syy) ** 2) / 2);
  const ridge = (px: number, py: number, line: readonly (readonly number[])[], width: number) => Math.exp(-((segment(px, py, line[0], line[1]) / width) ** 2) / 2);
  for (let y = 0; y < h; y++) {
    const py = y / sy;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!head[i]) continue;
      const px = x / s;
      const d = inside[i] / s; // artwork pixels from the silhouette
      // a crisp chisel cut round the silhouette, then a rounded mass
      let z = 0.85 * smoothstep(0, 2.5, d) + 2.3 * (1 - Math.exp(-d / 70));
      // the head turns a little towards the viewer's right: the face side stands further out than the back of the mane
      z += 0.8 * smoothstep(130, 760, px) * smoothstep(0, 20, d);

      // mane: bold rounded locks with a deep V between them, each a little in front of or behind its neighbours
      const ruff = toZone[i] / s; // artwork pixels from the face
      const maneWeight = smoothstep(3, 40, ruff) * smoothstep(1, 10, d);
      if (maneWeight > 0.001 && locks.count > 2) {
        const f = swirlAngle(px, py) * BINS;
        const b0 = Math.floor(f) % BINS;
        const b1 = (b0 + 1) % BINS;
        let p0 = locks.phase[b0];
        let p1 = locks.phase[b1];
        if (p1 < p0 - locks.count / 2) p1 += locks.count;
        if (p0 < p1 - locks.count / 2) p0 += locks.count;
        const tf = f - Math.floor(f);
        // the locks flow in a long S from the ruff to their tips (they meet the outline where the spikes are)
        const along = Math.min(1, Math.hypot(px - L.mane.x, py - L.mane.y) / Math.max(1, outline[b0] + (outline[b1] - outline[b0]) * tf));
        const phase = p0 + (p1 - p0) * tf + 0.2 * Math.sin(along * 2 * Math.PI) * smoothstep(0.15, 0.4, along);
        const crest = Math.round(phase);
        const across = Math.min(1, 2 * Math.abs(phase - crest)); // 0 on the crest, 1 in the groove
        const id = ((crest % locks.count) + locks.count) % locks.count;
        const rounded = Math.sqrt(Math.max(0, 1 - across ** 2.2));
        const outer = (rounded - 0.62) * 1.55 + 0.34 * lift[id] * smoothstep(0.15, 0.5, 1 - across);
        // the ruff: a ring of shorter tufts round the face, lying over the long locks, each ending in a rounded tip with
        // a step down onto the locks behind
        const phaseIn = (Math.atan2(py - L.ruff.y, px - L.ruff.x) / (2 * Math.PI)) * L.ruff.tufts + ruff / 90;
        const crestIn = Math.round(phaseIn);
        const acrossIn = Math.min(1, 2 * Math.abs(phaseIn - crestIn));
        const roundedIn = Math.sqrt(Math.max(0, 1 - acrossIn ** 2.2));
        const tip = 58 + 50 * roundedIn;
        const inRuff = 1 - smoothstep(tip - 6, tip + 1, ruff);
        const tuft = (roundedIn - 0.62) * 1.35 + 0.5 + 0.2 * lift[((crestIn % locks.count) + locks.count) % locks.count];
        z += maneWeight * (outer + (tuft - outer) * inRuff);
      }
      // the channel along the ruff: the face stands out of it with a hard shadow line
      z -= 1.55 * (1 - smoothstep(0, 13, ruff)) * (1 - zoneEdge[i]);

      // face: a raised plane with a steep edge, modelled with volumes at the artwork's landmarks
      const edge = zoneEdge[i];
      const f = zoneSoft[i];
      if (edge > 0.001 || f > 0.001) {
        let shape = 0.5 * gauss(px, py, L.forehead.x, L.forehead.y, 55);
        shape += 0.55 * gauss(px, py, L.cheek.x, L.cheek.y, 58, 70);
        shape += 1.1 * gauss(px, py, L.whisker.x, L.whisker.y, 34);
        shape += 0.6 * ridge(px, py, L.bridge, 20);
        shape += 0.85 * gauss(px, py, L.jaw.x, L.jaw.y, 52, 40);
        // the brow: a heavy ridge over the eye, shading it
        shape += 0.95 * ridge(px, py, L.brow, 11);
        // the eye: an almond socket, lids round it, a rounded eyeball, the iris cut round a drilled pupil, a glint left standing in it
        const re = ellipse(px, py, L.eye);
        shape -= 1.15 * (1 - smoothstep(0.55, 1.45, re));
        shape += 0.4 * Math.exp(-(((re - 1.02) / 0.16) ** 2));
        shape += 0.85 * Math.sqrt(Math.max(0, 1 - (re / 0.92) ** 2));
        const rp = Math.hypot(px - L.pupil.x, py - L.pupil.y);
        shape -= 0.28 * Math.exp(-(((rp - L.pupil.r * 1.55) / 2.2) ** 2));
        shape -= 1.45 * (1 - smoothstep(L.pupil.r * 0.62, L.pupil.r, rp));
        shape += 1.5 * Math.exp(-((Math.hypot(px - L.glint.x, py - L.glint.y) / L.glint.r) ** 2));
        // the nose leather (a rounded pad with a crease round it) and its nostril, drilled
        const rn = ellipse(px, py, L.nose);
        shape += 0.9 * Math.sqrt(Math.max(0, 1 - rn * rn)) - 0.35 * Math.exp(-(((rn - 1.08) / 0.14) ** 2));
        shape -= 1.4 * (1 - smoothstep(0.7, 1.1, ellipse(px, py, L.nostril)));
        // the strokes of the face: shallow rounded grooves (none on the eye and nose, which are modelled above)
        const keep = smoothstep(1.15, 1.6, re) * smoothstep(1.1, 1.5, rn);
        z += 1.55 * edge + f * shape - 0.42 * strokeSoft[i] * f * keep;
      }
      // the inner ear: a hollow bowl with a raised rim
      const toEarPx = toEar[i] / s;
      z += 0.5 * Math.exp(-(((toEarPx - 9) / 5) ** 2)) - 1.35 * earSoft[i];
      // the open mouth: a deep cavity between the jaws, the fangs and teeth rising out of it as rounded points
      const mo = mouthSoft[i];
      if (mo > 0.001) z = z * (1 - mo) - 1.9 * mo;
      const tooth = teethSoft[i];
      if (tooth > 0.001) z = Math.max(z, z * (1 - tooth) + (3.1 + 0.9 * Math.min(1, inTooth[i] / (5 * s))) * tooth);
      height[i] = z;
      headOut[i] = 1;
    }
  }
  // the face, for the shader (fresher stone than the mane): not the mouth, not the channel round it
  const faceOut = blur(Float32Array.from(zone), w, h, 1.5 * s);
  for (let i = 0; i < n; i++) faceOut[i] *= 1 - mouthSoft[i];
  // the hollows: the mouth darkest at its back, away from the lips; the ear's bowl
  const mouthDeep = blur(Float32Array.from(mouth), w, h, 14 * s);
  const cavity = new Float32Array(n);
  for (let i = 0; i < n; i++) cavity[i] = Math.max(mouthSoft[i] * (0.55 + 0.45 * smoothstep(0.3, 0.8, mouthDeep[i])), 0.45 * earSoft[i]) * (1 - teethSoft[i]);
  // a last light blur rounds off the stair steps the binary parts leave along every cut
  return { height: blur(height, w, h, 1.3), head: blur(headOut, w, h, 1.5 * s), face: faceOut, cavity: blur(cavity, w, h, 1.2) };
}
