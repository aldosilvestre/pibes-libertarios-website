/**
 * Raster → vector: iso-contours of a scalar field (marching squares), chained into closed loops, simplified and
 * grouped into outlines with their holes. Used to turn the brand PNG into extrudable shapes and star outlines.
 */

export interface Loop {
  /** Flat [x0, y0, x1, y1, …] in field pixels (y down). */
  points: number[];
  /** Signed area (shoelace). */
  area: number;
}

export interface Outline {
  outer: Loop;
  holes: Loop[];
}

/** Closed iso-lines of `field` (w × h) at `iso`; the outside of the field counts as 0, so every line closes. */
export function contours(field: Float32Array, w: number, h: number, iso: number): Loop[] {
  const W = w + 2; // padded grid
  const H = h + 2;
  const value = (x: number, y: number) => (x <= 0 || y <= 0 || x > w || y > h ? 0 : field[(y - 1) * w + (x - 1)]);
  // One point per crossed grid edge: id = 2 · (y · W + x) (+0 horizontal edge to the right, +1 vertical edge downwards).
  const px = new Float32Array(W * H * 2);
  const py = new Float32Array(W * H * 2);
  const links = new Int32Array(W * H * 4).fill(-1); // two neighbours per edge point

  const edge = (x: number, y: number, vertical: boolean): number => {
    const id = 2 * (y * W + x) + (vertical ? 1 : 0);
    const a = value(x, y);
    const b = vertical ? value(x, y + 1) : value(x + 1, y);
    const t = (iso - a) / (b - a || 1e-6);
    px[id] = x + (vertical ? 0 : t) - 1;
    py[id] = y + (vertical ? t : 0) - 1;
    return id;
  };
  const link = (a: number, b: number) => {
    links[a * 2 + (links[a * 2] === -1 ? 0 : 1)] = b;
    links[b * 2 + (links[b * 2] === -1 ? 0 : 1)] = a;
  };

  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W - 1; x++) {
      const a = value(x, y);
      const b = value(x + 1, y);
      const c = value(x + 1, y + 1);
      const d = value(x, y + 1);
      const index = (a > iso ? 8 : 0) | (b > iso ? 4 : 0) | (c > iso ? 2 : 0) | (d > iso ? 1 : 0);
      if (index === 0 || index === 15) continue;
      const T = () => edge(x, y, false);
      const B = () => edge(x, y + 1, false);
      const L = () => edge(x, y, true);
      const R = () => edge(x + 1, y, true);
      const centre = (a + b + c + d) / 4 > iso;
      switch (index) {
        case 1: case 14: link(L(), B()); break;
        case 2: case 13: link(B(), R()); break;
        case 3: case 12: link(L(), R()); break;
        case 4: case 11: link(T(), R()); break;
        case 6: case 9: link(T(), B()); break;
        case 7: case 8: link(T(), L()); break;
        case 5:
          if (centre) { link(L(), T()); link(B(), R()); } else { link(T(), R()); link(L(), B()); }
          break;
        case 10:
          if (centre) { link(T(), R()); link(L(), B()); } else { link(T(), L()); link(B(), R()); }
          break;
      }
    }
  }

  const loops: Loop[] = [];
  const seen = new Uint8Array(W * H * 2);
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || links[start * 2] === -1) continue;
    const points: number[] = [];
    let previous = -1;
    let current = start;
    while (current !== -1 && !seen[current]) {
      seen[current] = 1;
      points.push(px[current], py[current]);
      const first = links[current * 2];
      const next = first !== previous ? first : links[current * 2 + 1];
      previous = current;
      current = next;
    }
    if (points.length >= 6) loops.push({ points, area: area(points) });
  }
  return loops;
}

function area(p: number[]): number {
  let sum = 0;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) sum += (p[j] - p[i]) * (p[j + 1] + p[i + 1]);
  return sum / 2;
}

/** Ramer–Douglas–Peucker on a closed loop. */
export function simplify(loop: Loop, tolerance: number): Loop {
  const p = loop.points;
  const n = p.length / 2;
  if (n < 8) return loop;
  // split at the point farthest from the first, simplify both halves as open polylines
  let far = 0;
  let best = -1;
  for (let i = 1; i < n; i++) {
    const d = (p[i * 2] - p[0]) ** 2 + (p[i * 2 + 1] - p[1]) ** 2;
    if (d > best) {
      best = d;
      far = i;
    }
  }
  const keep = new Uint8Array(n + 1);
  keep[0] = keep[far] = keep[n] = 1;
  const pt = (i: number) => (i === n ? 0 : i);
  const stack: Array<[number, number]> = [[0, far], [far, n]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const ax = p[pt(a) * 2];
    const ay = p[pt(a) * 2 + 1];
    const bx = p[pt(b) * 2];
    const by = p[pt(b) * 2 + 1];
    const len = Math.hypot(bx - ax, by - ay) || 1e-6;
    let index = -1;
    let max = tolerance;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - p[i * 2 + 1]) - (ax - p[i * 2]) * (by - ay)) / len;
      if (d > max) {
        max = d;
        index = i;
      }
    }
    if (index !== -1) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  const points: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) points.push(p[i * 2], p[i * 2 + 1]);
  return { points, area: area(points) };
}

function contains(loop: Loop, x: number, y: number): boolean {
  const p = loop.points;
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const xi = p[i];
    const yi = p[i + 1];
    const xj = p[j];
    const yj = p[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Groups loops into outlines: even nesting depth = outer edge, odd = hole of the smallest outer around it. */
export function outlines(loops: Loop[], minArea: number): Outline[] {
  const kept = loops.filter((l) => Math.abs(l.area) >= minArea);
  const depth = kept.map((l) => kept.filter((o) => o !== l && Math.abs(o.area) > Math.abs(l.area) && contains(o, l.points[0], l.points[1])).length);
  const result: Outline[] = [];
  const owner = new Map<Loop, Outline>();
  kept.forEach((l, i) => {
    if (depth[i] % 2 === 0) {
      const outline = { outer: l, holes: [] };
      owner.set(l, outline);
      result.push(outline);
    }
  });
  kept.forEach((l, i) => {
    if (depth[i] % 2 === 0) return;
    let parent: Loop | undefined;
    for (const o of owner.keys()) {
      if (contains(o, l.points[0], l.points[1]) && (!parent || Math.abs(o.area) < Math.abs(parent.area))) parent = o;
    }
    if (parent) owner.get(parent)!.holes.push(l);
  });
  return result;
}
