/**
 * Procedural surface maps built on the CPU at load time (no image files, no downloads):
 *  - height fields → tangent-space normal maps (`DataTexture`, height kept in alpha for roughness / cavity tricks)
 *  - a small equirectangular sky for reflections (golden hour, sun to the north-west)
 *  - bark (logs) and grained rock (camp stones), both tiling
 * Sizes come from the caller so the phone tier can ask for small maps.
 */
import {
  CanvasTexture,
  ClampToEdgeWrapping,
  DataTexture,
  EquirectangularReflectionMapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three';
import { SUN_HORIZONTAL } from '../atmosphere';
import { createNoise, createRandom, type Noise2 } from '../noise';

/** Red channel of a canvas as heights in 0..1, rows in texture order (row 0 = bottom = v 0). */
export function heightFromCanvas(canvas: HTMLCanvasElement): Float32Array {
  const { width: w, height: h } = canvas;
  const pixels = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = (h - 1 - y) * w;
    for (let x = 0; x < w; x++) out[row + x] = pixels[(y * w + x) * 4] / 255;
  }
  return out;
}

/**
 * Sobel normal map of a height field (rows in texture order). `strength` scales the slopes; the height goes to alpha.
 * Mipmapped, tiling when `wrap` is set.
 */
export function normalMapFromHeight(height: Float32Array, w: number, h: number, strength: number, wrap = true, anisotropy = 1): DataTexture {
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
  const texture = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType);
  texture.wrapS = texture.wrapT = wrap ? RepeatWrapping : ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/** Noise that tiles with period (px, py) in noise space (blend of four shifted copies). */
export function tiled(noise: Noise2, x: number, y: number, px: number, py: number): number {
  const wx = x / px;
  const wy = y / py;
  return (
    noise(x, y) * (1 - wx) * (1 - wy) + noise(x - px, y) * wx * (1 - wy) + noise(x, y - py) * (1 - wx) * wy + noise(x - px, y - py) * wx * wy
  ) * 1.35; // the blend loses some contrast in the middle; bring it back
}

/** RGBA colour map from a per-pixel colour function (rows in texture order), sRGB, tiling, mipmapped. */
function colorTexture(w: number, h: number, fill: (x: number, y: number, out: number[]) => void, anisotropy: number): DataTexture {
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
  const texture = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Golden-hour sky as a tiny equirectangular image, for reflections on glossy things (serpent scales, eyes, logo).
 * three converts it to a prefiltered (PMREM) map on first use.
 */
export function skyEnvironment(): CanvasTexture {
  const W = 256;
  const H = 128;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d')!;
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#2c3570');
  sky.addColorStop(0.3, '#7f86c4');
  sky.addColorStop(0.47, '#f0ae88');
  sky.addColorStop(0.5, '#e7a07c');
  sky.addColorStop(0.53, '#6c4440');
  sky.addColorStop(1, '#1d1216');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  // the sun's glow on the horizon (three's equirect u = atan(z, x) / 2π + 0.5)
  const sunU = Math.atan2(SUN_HORIZONTAL.z, SUN_HORIZONTAL.x) / (Math.PI * 2) + 0.5;
  for (const shift of [-W, 0, W]) {
    const cx = sunU * W + shift;
    const glow = g.createRadialGradient(cx, H * 0.49, 0, cx, H * 0.49, W * 0.2);
    glow.addColorStop(0, 'rgba(255, 236, 190, 1)');
    glow.addColorStop(0.08, 'rgba(255, 196, 130, .9)');
    glow.addColorStop(1, 'rgba(255, 150, 100, 0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, W, H);
  }
  const texture = new CanvasTexture(canvas);
  texture.mapping = EquirectangularReflectionMapping;
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/**
 * Tree bark: deep vertical furrows between flat plates, cracks across them, a few lichen spots.
 * u runs round the trunk, v along it; both tile.
 */
export function barkMaps(size: number, anisotropy: number): { map: DataTexture; normal: DataTexture } {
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
  const map = colorTexture(
    w,
    h,
    (x, y, out) => {
      const k = heights[y * w + x];
      const l = Math.min(1, lichen[y * w + x]) * 0.55;
      // furrows near-black brown, plate tops grey-brown, sun-bleached edges
      const r = 0.1 + 0.34 * k;
      const g = 0.07 + 0.26 * k;
      const b = 0.05 + 0.2 * k;
      out[0] = r * (1 - l) + 0.55 * l;
      out[1] = g * (1 - l) + 0.58 * l;
      out[2] = b * (1 - l) + 0.46 * l;
    },
    anisotropy,
  );
  return { map, normal: normalMapFromHeight(heights, w, h, 3.2, true, anisotropy) };
}

/** Granular rock for loose stones: a tiling grey-brown albedo variation and a pitted, cracked normal map. */
export function stoneMaps(size: number, anisotropy: number): { map: DataTexture; normal: DataTexture } {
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
  const map = colorTexture(
    size,
    size,
    (x, y, out) => {
      const k = heights[y * size + x];
      const v = 0.55 + 0.5 * k;
      out[0] = v;
      out[1] = v * 0.96;
      out[2] = v * 0.92;
    },
    anisotropy,
  );
  return { map, normal: normalMapFromHeight(heights, size, size, 1.4, true, anisotropy) };
}
