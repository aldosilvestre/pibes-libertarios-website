/**
 * Lion section 3D scene: the Gadsden snake extruded into a solid emblem (SVGLoader + ExtrudeGeometry),
 * floating over a dim lion silhouette inside the black circle.
 *
 *  - outlines come from the shared sprite (`public/sprites/gadsden.svg`): the black snake shapes become the
 *    yellow emblem, the green grass a thin base; holes in the snake are real holes
 *  - rotation follows the pinned scroll progress (it "straightens" to face the viewer like the 2D lion did)
 *    plus pointer parallax and a slow idle sway; reduced motion = one static, slightly turned pose
 *  - tier 'low' (phones): coarser curves, no bevel, no pointer tracking
 */
import {
  AmbientLight,
  type BufferGeometry,
  CanvasTexture,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  type Shape,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import lionMaskUrl from '../../assets/brand/lion-mask.png?url';
import { clamp, compact, sectionProgress } from '../frame';
import { gadsdenMarkup } from './gadsden';
import type { SceneFactory, SceneHandle, StageContext } from './stage';

const EMBLEM_W = 3.3; // world units across the snake artwork
const SVG_W = 508;
const SCALE = EMBLEM_W / SVG_W;
const LION = '#FADB24'; // same yellow as the CSS lion mark (--lion)
const FOV = 30;

/** Extrudes the sprite's outlines: [snake geometry, ground geometry], both centred on the snake's artwork. */
async function buildEmblem(ctx: StageContext): Promise<[BufferGeometry, BufferGeometry]> {
  const high = ctx.tier === 'high';
  const { paths } = new SVGLoader().parse(await gadsdenMarkup());
  const snake: Shape[] = [];
  const ground: Shape[] = [];
  for (const path of paths) (path.color.getHex() === 0x000000 ? snake : ground).push(...path.toShapes());

  const options = {
    curveSegments: high ? 4 : 2,
    bevelEnabled: high,
    bevelThickness: 2.5,
    bevelSize: 1,
    bevelSegments: 1,
  };
  const snakeGeometry = new ExtrudeGeometry(snake, { ...options, depth: 60 });
  const groundGeometry = new ExtrudeGeometry(ground, { ...options, depth: 22 });
  // Centre both on the snake's bounds so they keep their relative placement (grass ends up behind the coils).
  snakeGeometry.computeBoundingBox();
  const centre = snakeGeometry.boundingBox!.getCenter(new Vector3());
  snakeGeometry.translate(-centre.x, -centre.y, -centre.z);
  groundGeometry.translate(-centre.x, -centre.y, -centre.z);
  return [snakeGeometry, groundGeometry];
}

/** The CSS lion mask, tinted yellow, as a texture. */
async function createLionTexture(ctx: StageContext): Promise<CanvasTexture> {
  const img = new Image();
  img.src = lionMaskUrl;
  await img.decode();
  const w = ctx.tier === 'high' ? 512 : 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = Math.round((w * img.naturalHeight) / img.naturalWidth);
  const g = canvas.getContext('2d')!;
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  g.globalCompositeOperation = 'source-in'; // keep the mask's alpha, replace its colour
  g.fillStyle = LION;
  g.fillRect(0, 0, canvas.width, canvas.height);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

export const createScene: SceneFactory = async (ctx): Promise<SceneHandle> => {
  const high = ctx.tier === 'high';
  const [[snakeGeometry, groundGeometry], lionTexture] = await Promise.all([buildEmblem(ctx), createLionTexture(ctx)]);

  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 50);

  // Back plate: the lion silhouette, dim so the emblem in front stays the focus.
  const lion = new Mesh(
    new PlaneGeometry(3.7 * (894 / 1068), 3.7),
    new MeshBasicMaterial({ map: lionTexture, transparent: true, opacity: 0.3, depthWrite: false }),
  );
  lion.position.z = -0.9;

  const emblem = new Group();
  const snake = new Mesh(snakeGeometry, new MeshStandardMaterial({ color: LION, roughness: 0.38, metalness: 0.2 }));
  const grass = new Mesh(groundGeometry, new MeshStandardMaterial({ color: 0x2f7d34, roughness: 0.75, metalness: 0 }));
  for (const part of [snake, grass]) {
    part.scale.set(SCALE, -SCALE, SCALE); // SVG y points down
    emblem.add(part);
  }
  scene.add(lion, emblem);

  scene.add(new HemisphereLight(0xfff3b0, 0x101010, 1.1), new AmbientLight(0xffffff, 0.25));
  const key = new DirectionalLight(0xffffff, 3);
  key.position.set(-2.5, 3, 4);
  const rim = new DirectionalLight(0xfdf111, 2.2);
  rim.position.set(3, 1, -3);
  scene.add(key, rim);

  const section = ctx.host.closest<HTMLElement>('.lion-sec');
  const target = { x: 0, y: 0 };
  const smooth = { x: 0, y: 0, turn: 0 };
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    target.x = (e.clientX / innerWidth) * 2 - 1;
    target.y = (e.clientY / innerHeight) * 2 - 1;
  };
  if (high) addEventListener('pointermove', onPointer, { passive: true });

  /** 0 → 1 along the section: pinned progress on desktop, travel through the viewport when stacked. */
  const progress = () => {
    if (!section) return 1;
    if (!compact.matches) return clamp(sectionProgress(section) * 1.35);
    const r = ctx.host.getBoundingClientRect();
    return clamp((innerHeight - r.top) / (innerHeight + r.height) * 1.6 - 0.1);
  };

  smooth.turn = progress(); // start at the current scroll position instead of spinning in from the back

  return {
    scene,
    camera,
    update(time, dt) {
      const live = ctx.reduced ? 0 : 1;
      if (ctx.reduced) smooth.x = smooth.y = 0; // static pose, also when the setting flips at runtime
      const k = 1 - Math.exp(-dt * 4);
      smooth.x += (target.x * live - smooth.x) * k;
      smooth.y += (target.y * live - smooth.y) * k;
      const p = ctx.reduced ? 1 : progress();
      smooth.turn += (p - smooth.turn) * (ctx.reduced ? 1 : k);
      // Starts turned away and ends facing the viewer; the idle sway keeps it alive afterwards.
      emblem.rotation.y = -0.38 - (1 - smooth.turn) * Math.PI * 1.15 + smooth.x * 0.4 + live * Math.sin(time * 0.7) * 0.1;
      emblem.rotation.x = 0.06 + smooth.y * 0.2;
      emblem.position.y = live * Math.sin(time * 0.9) * 0.04;
      lion.position.x = -smooth.x * 0.15;
      lion.position.y = -smooth.y * 0.1;
      key.position.x = -2.5 + smooth.x * 3;
    },
    resize(width, height) {
      const aspect = width / height;
      const visibleH = Math.max(4.1 / aspect, 4.1);
      camera.aspect = aspect;
      camera.position.set(0, 0, visibleH / 2 / Math.tan(MathUtils.degToRad(FOV / 2)));
      camera.updateProjectionMatrix();
    },
    dispose() {
      removeEventListener('pointermove', onPointer);
    },
  };
};
