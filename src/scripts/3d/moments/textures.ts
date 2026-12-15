/**
 * Procedural surface maps built on the CPU at load time (no image files, no downloads):
 *  - height fields → tangent-space normal maps (`DataTexture`, height kept in alpha for roughness / cavity tricks)
 *  - a small equirectangular sky for reflections (golden hour, sun to the north-west)
 *  - bark (logs) and grained rock (camp stones), both tiling
 * Sizes come from the caller so the phone tier can ask for small maps. The pixels of the noise-based maps are computed
 * by `../workers/maps` (in the build worker for the `...Async` versions); here they only become textures.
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
import { runJob } from '../workers/client';
import { barkData, normalData, stoneData, type MapPair } from '../workers/maps';

export { tiled } from '../workers/maps';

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
  return normalTexture(normalData(height, w, h, strength, wrap), w, h, wrap, anisotropy);
}

/** `normalMapFromHeight`, its pixels computed in the build worker. */
export async function normalMapFromHeightAsync(height: Float32Array, w: number, h: number, strength: number, wrap = true, anisotropy = 1): Promise<DataTexture> {
  return normalTexture(await runJob('normals', { height, w, h, strength, wrap }), w, h, wrap, anisotropy);
}

/** A normal map's bytes (`../workers/maps`) as a mipmapped texture, tiling when `wrap` is set. */
function normalTexture(data: Uint8Array, w: number, h: number, wrap: boolean, anisotropy: number): DataTexture {
  const texture = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType);
  texture.wrapS = texture.wrapT = wrap ? RepeatWrapping : ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/** A colour map's bytes (`../workers/maps`) as a texture: sRGB, tiling, mipmapped. */
function colorTexture(data: Uint8Array, w: number, h: number, anisotropy: number): DataTexture {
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

export interface SurfaceMaps {
  map: DataTexture;
  normal: DataTexture;
}

const surfaceMaps = ({ w, h, map, normal }: MapPair, anisotropy: number): SurfaceMaps => ({
  map: colorTexture(map, w, h, anisotropy),
  normal: normalTexture(normal, w, h, true, anisotropy),
});

/**
 * Tree bark: deep vertical furrows between flat plates, cracks across them, a few lichen spots.
 * u runs round the trunk, v along it; both tile.
 */
export function barkMaps(size: number, anisotropy: number): SurfaceMaps {
  return surfaceMaps(barkData(size), anisotropy);
}

/** `barkMaps`, its pixels computed in the build worker (`low`: after the jobs needed sooner). */
export async function barkMapsAsync(size: number, anisotropy: number, low = false): Promise<SurfaceMaps> {
  return surfaceMaps(await runJob('bark', size, low), anisotropy);
}

/** Granular rock for loose stones: a tiling grey-brown albedo variation and a pitted, cracked normal map. */
export function stoneMaps(size: number, anisotropy: number): SurfaceMaps {
  return surfaceMaps(stoneData(size), anisotropy);
}

/** `stoneMaps`, its pixels computed in the build worker (`low`: after the jobs needed sooner). */
export async function stoneMapsAsync(size: number, anisotropy: number, low = false): Promise<SurfaceMaps> {
  return surfaceMaps(await runJob('stone', size, low), anisotropy);
}
