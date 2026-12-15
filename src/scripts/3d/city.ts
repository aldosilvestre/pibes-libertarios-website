/**
 * Plaza 9 de Julio, Salta Capital: the hero stop (odd/tasks/threejs-gsap.md S11, S14). The painted city stands round
 * the serpent as image layers at increasing distances, so every real camera move (pointer sway, the intro descent, the
 * climb out at the start of the flight) slides them against each other: the parallax comes from the geometry.
 *
 *  - layers, far to near: the sky and the cerro San Bernardo (opaque), the row of colonial facades, the Catedral on
 *    the left (the north side of the square), the Cabildo on the right (the south side), and the plaza itself (Arenales
 *    monument, palms, lapachos, lamps) just behind the serpent. Each layer is an arc of a vertical cylinder centred on
 *    the hero eye: seen from there the painting is exactly as drawn, and while the flight turns round near the eye it
 *    stays face on (a flat card would show its edge). The painted bases sink a little into the pavement
 *  - images: the files the static hero's own `<img>` elements (`.hero-plaza img`) picked for the screen (half,
 *    three-quarter or full size): the city waits for each one to load there and then reads the same URL, which the
 *    browser serves from its memory cache, so it never downloads a second copy (odd/tasks/load-time.md S4). Not the
 *    `<img>` itself: with `srcset` its natural size is the density-corrected one, not the file's, and WebGL would
 *    allocate the texture at the wrong size. High tier: anisotropic filtering. They are uploaded
 *    premultiplied, so the mipmaps never bleed the black behind the cut-outs into dark fringes, and the shader takes the
 *    alpha back out and decodes sRGB itself (hence `NoColorSpace` on the textures) before the light is applied
 *  - light: every layer takes some of the sun's warmth and the atmosphere's haze (more with depth), both read from the
 *    flight's blended atmosphere, so the paint sits in the same golden hour as the 3D scene
 *  - no fades (S14): the city leaves the picture only by the camera's motion. The flight climbs out over the square
 *    (the near layers slide out under the frame) and banks round towards the cerros (the rest slide out at the side);
 *    the painted cerro ends where real ranges rise in front of it. Far from the plaza the layers are switched off, but
 *    only while they are outside the camera's frustum, so nothing ever pops
 *  - the pavement under the square is a real surface: lit, fogged, and shadowed on the high tier
 *  - nothing is allocated per frame; `dispose` frees the textures (the stage's traversal frees them too)
 */
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  ClampToEdgeWrapping,
  Color,
  Frustum,
  Group,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  MirroredRepeatWrapping,
  NoColorSpace,
  RepeatWrapping,
  ShaderMaterial,
  SRGBColorSpace,
  Texture,
  Vector3,
  Vector4,
  type PerspectiveCamera,
  type WebGLRenderer,
} from 'three';
import type { AtmosphereState } from './atmosphere';
import { PLAZA } from './field';
import type { StopView } from './moments/view';
import { createNoise, createRandom } from './noise';
import type { Tier } from './runtime';

type LayerId = 'sky' | 'catedral' | 'facades' | 'cabildo' | 'plaza';

interface LayerSpec {
  id: LayerId;
  /** Radius of the layer's arc round the hero eye, in world units. */
  depth: number;
  /** Bearing of the image's centre from the hero view axis, degrees (+ = right). */
  angle: number;
  /** World height of the image; its width (along the arc) follows the image's aspect. */
  height: number;
  /** Horizontal stretch (the far hills only, so they cover every screen shape). */
  stretch?: number;
  /** The image repeated side by side (the row of facades). */
  repeat?: number;
  /** Mirrored continuation past the image's left and right edges, in image widths (the far hills only). */
  extend?: readonly [number, number];
  /** Mirrored continuation above the image's top, in image heights (more painted sky over the far hills). */
  extendTop?: number;
  /** Bottom edge of the image relative to the pavement (negative: the painted base sinks into it). */
  base: number;
  /** Atmospheric haze at the hero stop, 0..1. */
  haze: number;
  /** Soft edges as fractions of the layer: left, right, bottom, top (the far layer melts into the 3D sky round it). */
  feather?: readonly [number, number, number, number];
  /** How far the paint turns to the atmosphere's colour towards its soft sides and top (the far layer), 0..1. */
  edgeHaze?: number;
}

/**
 * Far to near. Tuned for the hero framing in `flight.ts` (STOPS[0]): the subject on the right of wide screens. The
 * far layer ends on the left at ≈ −54°, where the ranges outside the hero's level view (`field.ts`) rise in front of it.
 */
const LAYERS: readonly LayerSpec[] = [
  { id: 'sky', depth: 260, angle: -12, height: 102, stretch: 1.4, extend: [0.25, 0.2], extendTop: 0.45, base: -3.2, haze: 0.14, feather: [0.05, 0.04, 0, 0.22], edgeHaze: 0.75 },
  { id: 'facades', depth: 150, angle: -14, height: 15, repeat: 3, base: -0.7, haze: 0.08 },
  { id: 'catedral', depth: 125, angle: -10, height: 29, base: -1.1, haze: 0.07 },
  { id: 'cabildo', depth: 95, angle: 15, height: 21, base: -0.6, haze: 0.05 },
  // its painted pavement melts into the real one in front of it
  { id: 'plaza', depth: 58, angle: 6, height: 20, base: -0.5, haze: 0.02, feather: [0.07, 0.06, 0.1, 0] },
];

/** Paved ground, in the hero view's frame: depth range from the eye, half its width there, slab texture repeat. */
const PAVEMENT = { near: -26, far: 255, nearHalf: 44, farHalf: 230, tile: 9 } as const;

/** Beyond this distance from the hero eye the layers are switched off (only ever while out of the frustum). */
const ZONE = 70;
/** Within this distance of the hero eye (the hero hold and its intro descent) the layers are on even in view. */
const HOME = 20;

/** How much of the sun's colour warms the paint, and the overall gain that keeps it bright through ACES. */
const WARMTH = 0.16;
const GAIN = 1.3;

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 uTex; // texture u = x + layer u * y (repeats, mirrored sides); texture v = layer v * z (mirrored top)
  uniform vec4 uFeather;
  uniform vec3 uLight;
  uniform vec3 uHaze;
  uniform float uHazeAmount;
  uniform float uEdgeHaze;
  varying vec2 vUv;
  void main() {
    // premultiplied, sRGB-encoded texels: filtered without fringes, then un-premultiplied and decoded here
    vec4 texel = texture2D(map, vec2(uTex.x + vUv.x * uTex.y, vUv.y * uTex.z));
    vec4 f = max(uFeather, vec4(1e-4));
    float edge = smoothstep(0.0, f.x, vUv.x) * smoothstep(0.0, f.y, 1.0 - vUv.x) * smoothstep(0.0, f.z, vUv.y) * smoothstep(0.0, f.w, 1.0 - vUv.y);
    float alpha = texel.a * edge;
    if (alpha < 0.004) discard;
    // towards a soft edge the paint takes the atmosphere's colour first, so it meets the real sky without a seam
    vec4 g = f * 2.5;
    float inner = min(min(smoothstep(0.0, g.x, vUv.x), smoothstep(0.0, g.y, 1.0 - vUv.x)), smoothstep(0.0, g.w, 1.0 - vUv.y));
    vec3 color = sRGBTransferEOTF(vec4(texel.rgb / max(texel.a, 1e-3), 1.0)).rgb;
    color = mix(color * uLight, uHaze, max(uHazeAmount, (1.0 - inner) * uEdgeHaze));
    gl_FragColor = vec4(color, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface Layer {
  mesh: Mesh;
  material: ShaderMaterial;
  haze: number;
  /** Boxes round short runs of the arc: a tight test of whether any of it is in view (a sphere round a wide arc is not). */
  chunks: Box3[];
}

/** Boxes round runs of `per` arc segments (bottom and top vertices), world space. Build time only. */
function arcChunks(geometry: BufferGeometry, per = 4): Box3[] {
  const position = geometry.attributes.position;
  const columns = position.count / 2;
  const out: Box3[] = [];
  const p = new Vector3();
  for (let start = 0; start < columns - 1; start += per) {
    const box = new Box3();
    for (let i = start; i <= Math.min(columns - 1, start + per); i++) {
      box.expandByPoint(p.fromBufferAttribute(position, i * 2));
      box.expandByPoint(p.fromBufferAttribute(position, i * 2 + 1));
    }
    out.push(box);
  }
  return out;
}

export interface City {
  group: Group;
  /** Lights the layers from the blended atmosphere and switches them on / off round the plaza (see `ZONE`). */
  update(camera: PerspectiveCamera, atmosphere: AtmosphereState, reduced: boolean): void;
  dispose(): void;
}

/** The static hero's `<img>` per layer (src/components/Hero.astro). */
function heroImages(): Map<LayerId, HTMLImageElement> {
  const out = new Map<LayerId, HTMLImageElement>();
  for (const img of document.querySelectorAll<HTMLImageElement>('.hero-plaza img[data-layer]')) {
    out.set(img.dataset.layer as LayerId, img);
  }
  return out;
}

/** Resolves with the file the hero's `<img>` loaded (its `currentSrc`), once it is there; null if it failed. */
function heroFile(img: HTMLImageElement): Promise<string | null> {
  img.loading = 'eager'; // a lazy layer the page has not asked for yet (opened further down) loads now
  const file = () => (img.naturalWidth > 0 && img.currentSrc ? img.currentSrc : null);
  if (img.complete) return Promise.resolve(file());
  return new Promise((resolve) => {
    img.addEventListener('load', () => resolve(file()), { once: true });
    img.addEventListener('error', () => resolve(null), { once: true });
  });
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  return img.decode().then(
    () => img,
    () => null, // a layer that cannot load is simply left out
  );
}

/** Light stone slabs in courses, with grout and a little wear; tiles `PAVEMENT.tile` world units per repeat. */
function pavementTexture(size: number, anisotropy: number): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const random = createRandom(29);
  const noise = createNoise(31);
  const courses = 8;
  const slab = size / courses;
  g.fillStyle = '#a09080'; // grout
  g.fillRect(0, 0, size, size);
  for (let row = 0; row < courses; row++) {
    const shift = row % 2 ? slab / 2 : 0;
    for (let col = -1; col < courses; col++) {
      const x = col * slab + shift;
      const tone = 0.9 + random() * 0.12;
      const warm = random() * 8;
      g.fillStyle = `rgb(${Math.round(206 * tone + warm)}, ${Math.round(196 * tone + warm * 0.5)}, ${Math.round(182 * tone)})`;
      g.fillRect(x + 1.5, row * slab + 1.5, slab - 3, slab - 3);
    }
  }
  // wear: soft blotches, darker where feet do not reach
  const image = g.getImageData(0, 0, size, size);
  const d = image.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = 1 + 0.07 * noise((x / size) * 6, (y / size) * 6) + 0.04 * noise((x / size) * 31, (y / size) * 31);
      const o = (y * size + x) * 4;
      d[o] = Math.min(255, d[o] * k);
      d[o + 1] = Math.min(255, d[o + 1] * k);
      d[o + 2] = Math.min(255, d[o + 2] * k);
    }
  }
  g.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

/**
 * Arc of a vertical cylinder round `centre` (level), facing it: `radius` away, `width` long along the arc with the
 * point `offset` along it at bearing `bearing` (radians from `forward`, + = towards `right`), `height` tall from `y`.
 */
function arcGeometry(
  centre: Vector3,
  forward: Vector3,
  right: Vector3,
  radius: number,
  bearing: number,
  width: number,
  offset: number,
  y: number,
  height: number,
): BufferGeometry {
  const segments = Math.max(6, Math.ceil(((width / radius) * 180) / Math.PI / 2)); // a column every ≈ 2°
  const positions = new Float32Array((segments + 1) * 2 * 3);
  const uvs = new Float32Array((segments + 1) * 2 * 2);
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const a = bearing + (u * width - offset) / radius;
    const x = centre.x + (forward.x * Math.cos(a) + right.x * Math.sin(a)) * radius;
    const z = centre.z + (forward.z * Math.cos(a) + right.z * Math.sin(a)) * radius;
    positions.set([x, y, z, x, y + height, z], i * 6);
    uvs.set([u, 0, u, 1], i * 4);
  }
  const index: number[] = [];
  for (let i = 0; i < segments; i++) {
    const b0 = i * 2;
    const t0 = b0 + 1;
    const b1 = b0 + 2;
    const t1 = b0 + 3;
    index.push(b0, b1, t1, b0, t1, t0); // counter-clockwise seen from the centre
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}

/** Lets the browser paint between texture uploads. */
const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function createCity(tier: Tier, renderer: WebGLRenderer, view: StopView): Promise<City> {
  const high = tier === 'high';
  const anisotropy = high ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 1;
  const group = new Group();

  // The hero view's level frame: forward (eye → subject) and right.
  const forward = new Vector3(view.target.x - view.eye.x, 0, view.target.z - view.eye.z).normalize();
  const right = new Vector3(-forward.z, 0, forward.x);
  const point = new Vector3();
  const at = (depth: number, side: number, y: number, out: Vector3) =>
    out.set(view.eye.x + forward.x * depth + right.x * side, y, view.eye.z + forward.z * depth + right.z * side);

  // --- pavement: a trapezoid that widens with the view, in world coordinates, the slabs in courses along the view ----
  const paving = pavementTexture(high ? 512 : 256, anisotropy);
  const corners: Array<[number, number]> = [
    [PAVEMENT.near, -PAVEMENT.nearHalf],
    [PAVEMENT.near, PAVEMENT.nearHalf],
    [PAVEMENT.far, -PAVEMENT.farHalf],
    [PAVEMENT.far, PAVEMENT.farHalf],
  ];
  const positions = new Float32Array(12);
  const uvs = new Float32Array(8);
  corners.forEach(([depth, side], i) => {
    at(depth, side, PLAZA.height, point).toArray(positions, i * 3);
    uvs.set([side / PAVEMENT.tile, depth / PAVEMENT.tile], i * 2);
  });
  const floor = new BufferGeometry();
  floor.setAttribute('position', new BufferAttribute(positions, 3));
  floor.setAttribute('uv', new BufferAttribute(uvs, 2));
  floor.setIndex([0, 1, 2, 2, 1, 3]);
  floor.computeVertexNormals();
  // the low sun barely reaches a level floor: a warm bounce (emissive from the same map) keeps it the sunlit stone the
  // painted pavement shows
  const bounce = { emissive: 0xffc890, emissiveMap: paving, emissiveIntensity: 0.46 };
  const pavement = new Mesh(
    floor,
    high ? new MeshStandardMaterial({ map: paving, roughness: 0.92, ...bounce }) : new MeshLambertMaterial({ map: paving, ...bounce }),
  );
  pavement.receiveShadow = high;
  group.add(pavement);

  // --- painted layers ---------------------------------------------------------------------------------------------
  const hero = heroImages();
  const images = await Promise.all(
    LAYERS.map(({ id }) => {
      const img = hero.get(id);
      return img ? heroFile(img).then((url) => (url ? loadImage(url) : null)) : Promise.resolve(null);
    }),
  );
  const light = { value: new Color(1, 1, 1) };
  const haze = { value: new Color(1, 1, 1) };
  const layers: Layer[] = [];
  for (let i = 0; i < LAYERS.length; i++) {
    const spec = LAYERS[i];
    const image = images[i];
    if (!image || !image.naturalWidth) continue;
    const texture = new Texture(image);
    texture.colorSpace = NoColorSpace; // decoded in the shader, after the alpha is taken out
    texture.premultiplyAlpha = true;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.anisotropy = anisotropy;
    texture.wrapS = spec.repeat ? RepeatWrapping : spec.extend ? MirroredRepeatWrapping : ClampToEdgeWrapping;
    texture.wrapT = spec.extendTop ? MirroredRepeatWrapping : ClampToEdgeWrapping;
    texture.needsUpdate = true;

    const repeat = spec.repeat ?? 1;
    const [left, rightExtra] = spec.extend ?? [0, 0];
    const span = repeat + left + rightExtra; // image widths along the arc
    const tall = 1 + (spec.extendTop ?? 0); // image heights up the arc
    const imageWidth = spec.height * (image.naturalWidth / image.naturalHeight) * (spec.stretch ?? 1);
    const [left0, right0, bottom0, top0] = spec.feather ?? [0, 0, 0, 0];
    const material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        map: { value: texture },
        uTex: { value: new Vector3(-left, span, tall) },
        uFeather: { value: new Vector4(left0, right0, bottom0, top0) },
        uLight: light,
        uHaze: haze,
        uHazeAmount: { value: spec.haze },
        uEdgeHaze: { value: spec.edgeHaze ?? 0 },
      },
      transparent: true,
      depthWrite: false,
      fog: false,
    });
    // the centre of the (first) image sits at the layer's bearing
    const geometry = arcGeometry(
      view.eye,
      forward,
      right,
      spec.depth,
      (spec.angle * Math.PI) / 180,
      imageWidth * span,
      imageWidth * (left + repeat / 2),
      PLAZA.height + spec.base,
      spec.height * tall,
    );
    const mesh = new Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    layers.push({ mesh, material, haze: spec.haze, chunks: arcChunks(geometry) });
    group.add(mesh);
    renderer.initTexture(texture); // upload now, between yields, not on the first frame that shows it
    await yieldToBrowser();
  }

  const tint = new Color();
  const WHITE = new Color(1, 1, 1);
  const heroFog = 0.0036; // ATMOSPHERES[0].fogDensity: the haze amounts are tuned for it
  const frustum = new Frustum();
  const viewProjection = new Matrix4();
  const inView = (layer: Layer): boolean => {
    for (const box of layer.chunks) if (frustum.intersectsBox(box)) return true;
    return false;
  };

  return {
    group,
    update(camera, atmosphere, reduced) {
      // Round the plaza the layers are on; far from it they are off. The switch waits until a layer is outside the
      // frustum (a cut in reduced motion switches at once: the whole picture changes anyway). Back on the hero shot
      // they are always on: the camera may have come back with a layer still in view (a jump after a reload or a
      // resize, a slow frame), and the plaza must never stay empty there.
      const distance = camera.position.distanceTo(view.eye);
      const near = distance < ZONE;
      const home = distance < HOME;
      viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(viewProjection);
      let shown = false;
      for (const layer of layers) {
        if (layer.mesh.visible !== near && (reduced || home || !inView(layer))) layer.mesh.visible = near;
        shown ||= layer.mesh.visible;
      }
      if (!shown) return;

      // light: white warmed by the sun's hue, a gain that keeps the paint bright through the tone mapping
      const s = atmosphere.sunColor;
      const peak = Math.max(s.r, s.g, s.b, 1e-4);
      tint.setRGB(s.r / peak, s.g / peak, s.b / peak);
      light.value.copy(WHITE).lerp(tint, WARMTH).multiplyScalar(GAIN);
      haze.value.copy(atmosphere.fogColor);
      const thicker = Math.min(2, atmosphere.fogDensity / heroFog);
      for (const layer of layers) layer.material.uniforms.uHazeAmount.value = Math.min(0.6, layer.haze * thicker);
    },
    dispose() {
      for (const layer of layers) (layer.material.uniforms.map.value as Texture).dispose();
      paving.dispose();
    },
  };
}
