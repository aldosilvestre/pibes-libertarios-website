/**
 * Procedural surface maps as raw RGBA bytes (no three.js, no DOM), baked by the build worker (`./build.worker`):
 * bark (the camp's logs), grained stone (the serpent's base, the camp's stones), tangent-space normals of a height
 * field, the sky's cloud noise. `../moments/textures` and `../sky` wrap them in textures on the main thread.
 */
import { createNoise, createRandom, type Noise2 } from '../noise';

/** A tiling colour map and its normal map (height in the normal map's alpha). */
export interface MapPair {
  w: number;
  h: number;
  map: Uint8Array;
  normal: Uint8Array;
}

/** Noise that tiles with period (px, py) in noise space (blend of four shifted copies). */
export function tiled(noise: Noise2, x: number, y: number, px: number, py: number): number {
  const wx = x / px;
  const wy = y / py;
  return (
    noise(x, y) * (1 - wx) * (1 - wy) + noise(x - px, y) * wx * (1 - wy) + noise(x, y - py) * (1 - wx) * wy + noise(x - px, y - py) * wx * wy
  ) * 1.35; // the blend loses some contrast in the middle; bring it back
}

/**
 * Sobel normal map of a height field (rows in texture order). `strength` scales the slopes; the height goes to alpha.
 * Tiling when `wrap` is set.
 */
export function normalData(height: Float32Array, w: number, h: number, strength: number, wrap = true): Uint8Array {
  const data = new Uint8Array(w * h * 4);
  const at = (x: number, y: number) => {
    if (wrap) {
      x = (x + w) % w;
      y = (y + h) % h;
    } else {
      x = x < 0 ? 0 : x >= w ? w - 1 : x;
      y = y < 0 ? 0 : y >= h ? h - 1 : y;
    }
    return height[y * w + x];
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const dy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      const nx = -dx * strength;
      const ny = -dy * strength;
      const inv = 1 / Math.hypot(nx, ny, 1);
      const o = (y * w + x) * 4;
      data[o] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      data[o + 3] = Math.round(height[y * w + x] * 255);
    }
  }
  return data;
}

/** RGBA bytes from a per-pixel colour function (rows in texture order), opaque. */
function colorData(w: number, h: number, fill: (x: number, y: number, out: number[]) => void): Uint8Array {
  const data = new Uint8Array(w * h * 4);
  const rgb = [0, 0, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      fill(x, y, rgb);
      const o = (y * w + x) * 4;
      data[o] = Math.max(0, Math.min(255, Math.round(rgb[0] * 255)));
      data[o + 1] = Math.max(0, Math.min(255, Math.round(rgb[1] * 255)));
      data[o + 2] = Math.max(0, Math.min(255, Math.round(rgb[2] * 255)));
      data[o + 3] = 255;
    }
  }
  return data;
}

/**
 * Tree bark: deep vertical furrows between flat plates, cracks across them, a few lichen spots.
 * u runs round the trunk, v along it; both tile.
 */
export function barkData(size: number): MapPair {
  const w = size;
  const h = size * 2;
  const n1 = createNoise(301);
  const n2 = createNoise(302);
  const n3 = createNoise(303);
  const heights = new Float32Array(w * h);
  const lichen = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const fx = (x / w) * 12;
      const fy = (y / h) * 6;
      // long plates along the trunk (stretched noise), separated by deep furrows, broken by short cross cracks
      const warp = 0.35 * tiled(n2, fx * 0.5, fy * 1.5, 6, 9);
      const ridge = 1 - Math.abs(tiled(n1, (((fx + warp) % 12) + 12) % 12, fy * 0.12, 12, 0.72));
      const plates = Math.min(1, ridge ** 3 * 1.6);
      const crack = Math.min(1, Math.abs(tiled(n2, fx * 0.9, fy * 2.2, 10.8, 13.2)) * 5);
      const grain = tiled(n3, fx * 3, fy * 8, 36, 48);
      heights[y * w + x] = Math.max(0, Math.min(1, 0.12 + 0.72 * plates * crack + 0.08 * grain));
      lichen[y * w + x] = Math.max(0, tiled(n3, fx * 0.9 + 3, fy * 1.3, 9, 7.8) - 0.38) * 3;
    }
  }
  const map = colorData(w, h, (x, y, out) => {
    const k = heights[y * w + x];
    const l = Math.min(1, lichen[y * w + x]) * 0.55;
    // furrows near-black brown, plate tops grey-brown, sun-bleached edges
    const r = 0.1 + 0.34 * k;
    const g = 0.07 + 0.26 * k;
    const b = 0.05 + 0.2 * k;
    out[0] = r * (1 - l) + 0.55 * l;
    out[1] = g * (1 - l) + 0.58 * l;
    out[2] = b * (1 - l) + 0.46 * l;
  });
  return { w, h, map, normal: normalData(heights, w, h, 3.2, true) };
}

/** Granular rock for loose stones: a tiling grey-brown albedo variation and a pitted, cracked normal map. */
export function stoneData(size: number): MapPair {
  const n1 = createNoise(311);
  const n2 = createNoise(312);
  const random = createRandom(313);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * 8;
      const fy = (y / size) * 8;
      // granular surface: coarse bumps, fine grain and a few thin fractures
      const crack = 1 - Math.abs(tiled(n1, fx * 0.7, fy * 0.7, 5.6, 5.6));
      const lump = tiled(n2, fx * 1.2, fy * 1.2, 9.6, 9.6);
      const pit = tiled(n2, fx * 4, fy * 4, 32, 32);
      heights[y * size + x] = Math.max(0, Math.min(1, 0.55 + 0.18 * lump + 0.12 * pit - 0.3 * crack ** 16 + (random() - 0.5) * 0.12));
    }
  }
  const map = colorData(size, size, (x, y, out) => {
    const k = heights[y * size + x];
    const v = 0.55 + 0.5 * k;
    out[0] = v;
    out[1] = v * 0.96;
    out[2] = v * 0.92;
  });
  return { w: size, h: size, map, normal: normalData(heights, size, size, 1.4, true) };
}

/** Seamlessly tiling fractal value noise for the sky's clouds (grey in rgb, opaque). */
export function cloudNoiseData(size: number): Uint8Array {
  const noise = createNoise(97);
  const data = new Uint8Array(size * size * 4);
  const octaves = [4, 8, 16, 32];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      let amp = 0.5;
      for (const period of octaves) {
        // wrap by blending the noise with its own shifted copy so the texture tiles
        const fx = (x / size) * period;
        const fy = (y / size) * period;
        const wx = fx / period;
        const wy = fy / period;
        const a = noise(fx, fy);
        const b = noise(fx - period, fy);
        const c = noise(fx, fy - period);
        const d = noise(fx - period, fy - period);
        v += amp * (a * (1 - wx) * (1 - wy) + b * wx * (1 - wy) + c * (1 - wx) * wy + d * wx * wy);
        amp *= 0.5;
      }
      const o = (y * size + x) * 4;
      const value = Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
      data[o] = data[o + 1] = data[o + 2] = value;
      data[o + 3] = 255;
    }
  }
  return data;
}
