import { withBase } from '../../lib/url';

let markup: Promise<string> | undefined;

/**
 * Standalone `<svg>` markup of the Gadsden snake, cut out of the shared sprite
 * (`public/sprites/gadsden.svg`, symbol `gadsden`). Fetched once and shared by the 3D scenes:
 * the hero rasterizes it onto the flag, the lion section extrudes its outlines.
 */
export function gadsdenMarkup(): Promise<string> {
  markup ??= fetch(withBase('sprites/gadsden.svg'))
    .then((res) => {
      if (!res.ok) throw new Error(`gadsden.svg: HTTP ${res.status}`);
      return res.text();
    })
    .then((text) => {
      const symbol = new DOMParser().parseFromString(text, 'image/svg+xml').querySelector('symbol#gadsden');
      if (!symbol) throw new Error('gadsden.svg: symbol #gadsden not found');
      const [x, y, w, h] = (symbol.getAttribute('viewBox') ?? '').split(/\s+/).map(Number);
      const body = [...symbol.childNodes].map((n) => new XMLSerializer().serializeToString(n)).join('');
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${body}</svg>`;
    });
  return markup;
}

/** Rasterizes SVG markup into a ready-to-draw image (vector-sharp at any drawn size). */
export async function loadSvgImage(svg: string): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}
