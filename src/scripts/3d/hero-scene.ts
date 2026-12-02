/**
 * Hero 3D scene: the yellow Gadsden flag as a waving cloth on a pole.
 *
 *  - cloth = subdivided plane, displaced by a travelling wave patched into the vertex shader of a
 *    MeshLambertMaterial (so lights and fog still work); normals come from the wave's derivatives
 *  - flag texture = brand-yellow canvas + the snake from the shared sprite + "NO ME PISES"
 *  - soft light: hemisphere fill + warm key + cool rim; pointer and scroll add parallax
 *  - tier 'low' (phones): fewer segments, smaller texture, no pole detail, no pointer tracking
 */
import {
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
} from 'three';
import { gadsdenMarkup, loadSvgImage } from './gadsden';
import type { SceneFactory, SceneHandle, StageContext } from './stage';

const FLAG_W = 4.4;
const FLAG_H = 2.9;
// Pole: 0.55 above the flag's top edge (finial on top) and 0.7 below its bottom edge.
const POLE_TOP = FLAG_H / 2 + 0.55;
const POLE_BOTTOM = -FLAG_H / 2 - 0.7;
const POLE_H = POLE_TOP - POLE_BOTTOM;
const BRAND_YELLOW = '#FDF111';
const FOV = 30;

/** GLSL patch: the wave is zero at the pole (u = 0) and grows towards the free edge. */
const WAVE_GLSL = /* glsl */ `
  uniform float uTime;
  uniform float uAmp;
  const float FLAG_W = ${FLAG_W.toFixed(3)};

  float waveEnvelope(float x) {
    float u = clamp((x + FLAG_W * 0.5) / FLAG_W, 0.0, 1.0);
    return smoothstep(0.0, 0.3, u) * (0.3 + 0.7 * u);
  }
  // z displacement and its x / y slopes (the envelope's own slope is small and ignored)
  vec3 waveField(vec3 p) {
    float p1 = p.x * 1.7 - uTime * 2.1 + p.y * 0.9;
    float p2 = p.x * 3.4 - uTime * 3.3 - p.y * 1.7;
    float e = waveEnvelope(p.x) * uAmp;
    float z = e * (0.30 * sin(p1) + 0.07 * sin(p2));
    float dx = e * (0.30 * 1.7 * cos(p1) + 0.07 * 3.4 * cos(p2));
    float dy = e * (0.30 * 0.9 * cos(p1) - 0.07 * 1.7 * cos(p2));
    return vec3(z, dx, dy);
  }
`;

async function createFlagTexture(ctx: StageContext): Promise<CanvasTexture> {
  const [markup] = await Promise.all([
    gadsdenMarkup(),
    document.fonts.load('700 100px Montserrat').catch(() => []), // brand font for the lettering
  ]);
  const snake = await loadSvgImage(markup);

  const w = ctx.tier === 'high' ? 1536 : 1024;
  const h = Math.round((w * FLAG_H) / FLAG_W);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d')!;

  g.fillStyle = BRAND_YELLOW;
  g.fillRect(0, 0, w, h);
  // Sleeve where the cloth wraps the pole, and a thin hem all around.
  g.fillStyle = 'rgba(14, 14, 12, .14)';
  g.fillRect(0, 0, w * 0.035, h);
  g.strokeStyle = 'rgba(14, 14, 12, .35)';
  g.lineWidth = h * 0.006;
  g.strokeRect(h * 0.02, h * 0.02, w - h * 0.04, h - h * 0.04);

  const snakeH = h * 0.74;
  const snakeW = (snakeH * snake.width) / snake.height;
  g.drawImage(snake, (w - snakeW) / 2, h * 0.035, snakeW, snakeH);

  g.fillStyle = '#0E0E0C';
  g.font = `700 ${Math.round(h * 0.1)}px Montserrat, system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if ('letterSpacing' in g) (g as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${h * 0.012}px`;
  g.fillText('NO ME PISES', w / 2, h * 0.9);

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = Math.min(ctx.tier === 'high' ? 8 : 2, ctx.renderer.capabilities.getMaxAnisotropy());
  return texture;
}

export const createScene: SceneFactory = async (ctx): Promise<SceneHandle> => {
  const high = ctx.tier === 'high';
  const texture = await createFlagTexture(ctx);

  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 50);
  const rig = new Group(); // everything that tilts with the pointer
  scene.add(rig);

  const uniforms = { uTime: { value: 0 }, uAmp: { value: 1 } };
  const clothMaterial = new MeshLambertMaterial({ map: texture, side: DoubleSide });
  clothMaterial.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms); // shared references: updating `uniforms` updates the shader
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${WAVE_GLSL}`)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = normalize(vec3(-waveField(position).yz, 1.0));')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.z += waveField(position).x;');
  };
  const cloth = new Mesh(new PlaneGeometry(FLAG_W, FLAG_H, high ? 72 : 30, high ? 48 : 20), clothMaterial);
  cloth.position.set(FLAG_W / 2, 0, 0); // pole at x = 0
  cloth.frustumCulled = false; // vertices move in the shader, the CPU bounds do not know it
  rig.add(cloth);

  const metal = new MeshStandardMaterial({ color: 0xe9e5d3, roughness: 0.4, metalness: 0.2 });
  const pole = new Mesh(new CylinderGeometry(0.05, 0.06, POLE_H, high ? 20 : 8), metal);
  pole.position.set(-0.03, (POLE_TOP + POLE_BOTTOM) / 2, 0);
  const finial = new Mesh(
    new SphereGeometry(0.11, high ? 24 : 10, high ? 16 : 8),
    new MeshStandardMaterial({ color: new Color(BRAND_YELLOW), roughness: 0.35, metalness: 0.3 }),
  );
  finial.position.set(-0.03, pole.position.y + POLE_H / 2 + 0.08, 0);
  rig.add(pole, finial);
  rig.position.x = -FLAG_W / 2; // centre pole + cloth on the origin

  const hemi = new HemisphereLight(0xfff6c8, 0x23221b, 1.7);
  const key = new DirectionalLight(0xffffff, 2.4);
  key.position.set(-2.5, 3, 4);
  const rim = new DirectionalLight(0xfdf111, 1.1);
  rim.position.set(4, -1, -2);
  scene.add(hemi, key, rim);

  // Pointer (mouse / pen only) and scroll parallax, smoothed in update().
  const target = { x: 0, y: 0 };
  const smooth = { x: 0, y: 0, scroll: 0 };
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    target.x = (e.clientX / innerWidth) * 2 - 1;
    target.y = (e.clientY / innerHeight) * 2 - 1;
  };
  if (high) addEventListener('pointermove', onPointer, { passive: true });
  /** 0 while the panel is at or below the viewport top, → 1 as it scrolls out of the top (works when the panel is stacked below the copy). */
  const scrolled = () => MathUtils.clamp(-ctx.host.getBoundingClientRect().top / innerHeight, 0, 1);
  if (!ctx.reduced) smooth.scroll = scrolled(); // no easing-in from 0 when reloaded mid-page

    return {
    scene,
    camera,
    update(time, dt) {
      if (ctx.reduced) smooth.x = smooth.y = smooth.scroll = 0; // static pose, also when the setting flips at runtime
      uniforms.uTime.value = time;
      uniforms.uAmp.value = ctx.reduced ? 0.55 : 1; // calmer static pose
      const k = 1 - Math.exp(-dt * 4); // frame-rate independent smoothing (0 when dt = 0)
      const live = ctx.reduced ? 0 : 1;
      smooth.x += (target.x * live - smooth.x) * k;
      smooth.y += (target.y * live - smooth.y) * k;
      smooth.scroll += ((live ? scrolled() : 0) - smooth.scroll) * k;
      rig.rotation.y = -0.42 + smooth.x * 0.3 + smooth.scroll * 0.35;
      rig.rotation.x = 0.06 + smooth.y * 0.14;
      rig.rotation.z = -0.04 + live * Math.sin(time * 0.5) * 0.012;
      rig.position.y = smooth.scroll * 0.5;
    },
    resize(width, height) {
      // The flag + pole fill the upper part of the panel; the DOM logo sits in the rest (see hero.css).
      const aspect = width / height;
      const used = aspect > 1 ? 0.74 : 0.66; // fraction of the panel height reserved for the flag
      const spanW = FLAG_W + 0.8;
      const spanH = POLE_TOP + 0.8 - POLE_BOTTOM; // + room for the finial and the tilt
      const visibleH = Math.max(spanW / aspect, spanH / used);
      const centerY = (POLE_TOP + 0.8 + POLE_BOTTOM) / 2;
      const y = centerY - (0.5 - used / 2) * visibleH; // content centre lands at `used / 2` from the top
      camera.aspect = aspect;
      camera.position.set(0, y, visibleH / 2 / Math.tan(MathUtils.degToRad(FOV / 2)));
      camera.lookAt(0, y, 0);
      camera.updateProjectionMatrix();
    },
    dispose() {
      removeEventListener('pointermove', onPointer);
    },
  };
};
