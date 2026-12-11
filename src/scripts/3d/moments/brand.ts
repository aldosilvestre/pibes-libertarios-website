/**
 * The PL brand mark as vector outlines, traced from `src/assets/brand/pl-logo.png` (yellow P + snake, grey L)
 * so the 3D logo and the posts constellation need no extra asset.
 */
import plLogoUrl from '../../../assets/brand/pl-logo.png?url';
import type { Tier } from '../runtime';
import { contours, outlines, simplify, type Outline } from './trace';

export interface BrandOutlines {
  /** P and snake (yellow parts of the mark). */
  yellow: Outline[];
  /** The L (grey part of the mark). */
  grey: Outline[];
  /** Field size in pixels; outlines are in these pixel units (y down). */
  width: number;
  height: number;
}

let cache: Promise<BrandOutlines> | undefined;

/** Light 3 × 3 blur so the iso-lines come out smooth. */
function soften(field: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(field.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const xx = Math.min(w - 1, Math.max(0, x + i));
          const yy = Math.min(h - 1, Math.max(0, y + j));
          sum += field[yy * w + xx] * (i === 0 && j === 0 ? 4 : i === 0 || j === 0 ? 2 : 1);
        }
      }
      out[y * w + x] = sum / 16;
    }
  }
  return out;
}

export function brandOutlines(tier: Tier): Promise<BrandOutlines> {
  cache ??= (async () => {
    const image = new Image();
    image.src = plLogoUrl;
    await image.decode();
    const width = tier === 'high' ? 400 : 240;
    const height = Math.round((width * image.naturalHeight) / image.naturalWidth);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(image, 0, 0, width, height);
    const pixels = g.getImageData(0, 0, width, height).data;
    const yellow = new Float32Array(width * height);
    const grey = new Float32Array(width * height);
    for (let i = 0; i < yellow.length; i++) {
      const r = pixels[i * 4];
      const gg = pixels[i * 4 + 1];
      const b = pixels[i * 4 + 2];
      const a = pixels[i * 4 + 3] / 255;
      const chroma = Math.min(1, Math.max(0, (Math.min(r, gg) - b) / 110));
      yellow[i] = a * chroma;
      grey[i] = a * (1 - chroma);
    }
    const trace = (field: Float32Array) =>
      outlines(
        contours(soften(field, width, height), width, height, 0.5).map((l) => simplify(l, tier === 'high' ? 0.3 : 0.5)),
        tier === 'high' ? 2.5 : 3,
      );
    return { yellow: trace(yellow), grey: trace(grey), width, height };
  })();
  return cache;
}
