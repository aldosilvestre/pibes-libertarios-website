/**
 * Community stop: a campfire in a clearing, with the Gadsden flag planted next to it.
 *
 *  - flames, sparks and smoke are instanced billboards animated entirely in the vertex shader (no per-frame JS
 *    per particle): additive for fire, normal blending for smoke
 *  - a flickering point light (physical candela, inverse-square) lights logs, stones, flag and ground; its
 *    strength follows the atmosphere's `fire` value so it is off during the rest of the flight
 *  - tepee of logs burnt black towards the fire with glowing cracks in the char, three sitting logs with bark and
 *    sawn end grain, a ring of split boulders and a bed of embers; one instanced draw call per kind
 *  - bark and stone surfaces are procedural maps (`./moments/textures`, baked in the build worker), a warm pool of
 *    light lies on the ground
 *  - the flag reuses the wave patch of the old hero cloth: vertex displacement inside a MeshLambertMaterial,
 *    texture rasterized from `public/sprites/gadsden.svg` plus the lettering
 *  - tier 'low' (phones): a third of the particles, no smoke, smaller flag texture and maps, fewer segments
 */
import {
  AdditiveBlending,
  BufferAttribute,
  type BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  PointLight,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  type Texture,
  Vector3,
} from 'three';
import { CAMP, heightAt } from './field';
import { gadsdenMarkup, loadSvgImage } from './gadsden';
import { barkMapsAsync, stoneMapsAsync } from './moments/textures';
import { meshHeightAt } from './terrain';
import { createNoise, createRandom } from './noise';
import type { Tier } from './runtime';
import type { StopObject } from './hero-scene';

const BRAND_YELLOW = '#FDF111';
const FLAG_W = 3.1;
const FLAG_H = 2.05;

/** Instanced camera-facing quads with a random 4-vector per instance (`aSeed`). */
function billboards(count: number, material: ShaderMaterial, seed: number): Mesh {
  const geometry = new InstancedBufferGeometry();
  geometry.copy(new PlaneGeometry(1, 1));
  geometry.instanceCount = count;
  const random = createRandom(seed);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = random();
  geometry.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 4));
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

const BILLBOARD_VERTEX = /* glsl */ `
  attribute vec4 aSeed;
  uniform float uTime;
  uniform float uWind;
  varying vec2 vUv;
  varying float vLife;
  varying float vSeed;

  // Returns the particle centre (local space) and its life in [0, 1).
  vec3 particle(out float life) {
    PARTICLE_BODY
  }

  void main() {
    float life;
    vec3 c = particle(life);
    vec4 mv = modelViewMatrix * vec4(c, 1.0);
    float size = PARTICLE_SIZE;
    mv.xy += position.xy * size * PARTICLE_STRETCH;
    gl_Position = projectionMatrix * mv;
    vUv = position.xy + 0.5;
    vLife = life;
    vSeed = aSeed.z;
  }
`;

function particleMaterial(options: { body: string; size: string; fragment: string; additive: boolean; stretch?: string }): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: BILLBOARD_VERTEX.replace('PARTICLE_BODY', options.body).replace('PARTICLE_SIZE', options.size).replace('PARTICLE_STRETCH', options.stretch ?? 'vec2(1.0)'),
    fragmentShader: options.fragment,
    uniforms: { uTime: { value: 0 }, uWind: { value: 1 }, uStrength: { value: 1 } },
    transparent: true,
    depthWrite: false,
    ...(options.additive ? { blending: AdditiveBlending } : {}),
    fog: false,
  });
}

const FLAME_BODY = /* glsl */ `
    float speed = 0.55 + aSeed.x * 0.4;
    life = fract(uTime * speed + aSeed.y);
    float ang = aSeed.z * 6.2832;
    float r0 = aSeed.w * 0.62 * (1.0 - life * 0.8);
    vec3 c = vec3(cos(ang) * r0, 0.12 + pow(life, 0.85) * (1.75 + aSeed.x * 1.15), sin(ang) * r0);
    c.x += sin(uTime * 2.3 + aSeed.x * 31.0 + life * 5.0) * 0.17 * life;
    c.z += cos(uTime * 1.9 + aSeed.y * 27.0 + life * 4.0) * 0.17 * life;
    return c;
`;
const FLAME_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying float vLife;
  uniform float uStrength;
  void main() {
    // teardrop: wide at the bottom of the quad, pointed at the top
    vec2 q = (vUv - 0.5) * 2.0;
    float d = length(vec2(q.x / mix(1.0, 0.3, vUv.y), q.y * 0.92));
    float soft = pow(max(0.0, 1.0 - d), 1.5);
    vec3 col = mix(vec3(1.0, 0.7, 0.28), vec3(1.0, 0.36, 0.06), smoothstep(0.0, 0.35, vLife));
    col = mix(col, vec3(0.55, 0.07, 0.02), smoothstep(0.3, 0.95, vLife));
    float alpha = soft * smoothstep(0.0, 0.1, vLife) * (1.0 - smoothstep(0.5, 1.0, vLife)) * 0.85 * uStrength;
    gl_FragColor = vec4(col * 1.2, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const SPARK_BODY = /* glsl */ `
    float t = fract(uTime * (0.3 + aSeed.x * 0.25) + aSeed.y);
    life = t;
    float age = t * (2.6 + aSeed.z * 2.0);
    float ang = aSeed.w * 6.2832;
    vec3 v = vec3(cos(ang) * (0.5 + aSeed.x * 0.9), 1.9 + aSeed.z * 2.2, sin(ang) * (0.5 + aSeed.y * 0.9));
    vec3 c = vec3(0.0, 0.5, 0.0) + v * age + vec3(uWind * 0.55 * age * age, -0.42 * age * age, 0.0);
    return c;
`;
const SPARK_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying float vLife;
  varying float vSeed;
  uniform float uTime;
  uniform float uStrength;
  void main() {
    float d = length(vUv - 0.5) * 2.0;
    float blink = 0.55 + 0.45 * sin(uTime * 18.0 + vSeed * 40.0);
    float alpha = smoothstep(1.0, 0.0, d) * (1.0 - vLife) * blink * uStrength;
    gl_FragColor = vec4(vec3(1.0, 0.62, 0.22) * 3.0, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const SMOKE_BODY = /* glsl */ `
    float speed = 0.07 + aSeed.x * 0.05;
    life = fract(uTime * speed + aSeed.y);
    vec3 c = vec3(0.0, 2.4 + life * 7.5, 0.0);
    c.x += (sin(aSeed.z * 20.0 + life * 3.0) * 0.7 + uWind * 1.6) * life * 2.2;
    c.z += cos(aSeed.w * 20.0 + life * 2.5) * 0.9 * life * 2.0;
    return c;
`;
const SMOKE_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying float vLife;
  uniform float uStrength;
  void main() {
    float d = length(vUv - 0.5) * 2.0;
    float alpha = pow(max(0.0, 1.0 - d), 1.4) * smoothstep(0.0, 0.15, vLife) * (1.0 - smoothstep(0.35, 1.0, vLife)) * 0.2 * uStrength;
    gl_FragColor = vec4(vec3(0.09, 0.075, 0.09), alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Wave patch for the flag cloth: zero at the pole (u = 0), growing towards the free edge. */
const WAVE_GLSL = /* glsl */ `
  uniform float uTime;
  uniform float uAmp;
  const float FLAG_W = ${FLAG_W.toFixed(3)};
  float waveEnvelope(float x) {
    float u = clamp(x / FLAG_W, 0.0, 1.0);
    return smoothstep(0.0, 0.3, u) * (0.3 + 0.7 * u);
  }
  // z displacement and its x / y slopes
  vec3 waveField(vec3 p) {
    float p1 = p.x * 2.1 - uTime * 2.6 + p.y * 0.9;
    float p2 = p.x * 4.1 - uTime * 3.9 - p.y * 1.7;
    float e = waveEnvelope(p.x) * uAmp;
    float z = e * (0.26 * sin(p1) + 0.06 * sin(p2));
    float dx = e * (0.26 * 2.1 * cos(p1) + 0.06 * 4.1 * cos(p2));
    float dy = e * (0.26 * 0.9 * cos(p1) - 0.06 * 1.7 * cos(p2));
    return vec3(z, dx, dy);
  }
`;

async function createFlagTexture(tier: Tier, maxAnisotropy: number): Promise<CanvasTexture> {
  const [markup] = await Promise.all([gadsdenMarkup(), document.fonts.load('700 100px Montserrat').catch(() => [])]);
  const snake = await loadSvgImage(markup);
  const w = tier === 'high' ? 1024 : 640;
  const h = Math.round((w * FLAG_H) / FLAG_W);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d')!;
  g.fillStyle = BRAND_YELLOW;
  g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(14, 14, 12, .14)'; // sleeve where the cloth wraps the pole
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
  texture.anisotropy = Math.min(tier === 'high' ? 8 : 2, maxAnisotropy);
  return texture;
}

function createFlag(texture: CanvasTexture, high: boolean): { group: Group; uniforms: { uTime: { value: number }; uAmp: { value: number } } } {
  const uniforms = { uTime: { value: 0 }, uAmp: { value: 1 } };
  const material = new MeshLambertMaterial({ map: texture, side: DoubleSide, emissive: 0xffffff, emissiveMap: texture, emissiveIntensity: 0.06 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms); // shared references: updating `uniforms` updates the shader
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${WAVE_GLSL}`)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = normalize(vec3(-waveField(position).yz, 1.0));')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.z += waveField(position).x;');
  };
  // The cloth's x runs from the pole (0) to the free edge; the plane is centred, so shift it.
  const cloth = new Mesh(new PlaneGeometry(FLAG_W, FLAG_H, high ? 40 : 18, high ? 26 : 12).translate(FLAG_W / 2, 0, 0), material);
  cloth.frustumCulled = false; // vertices move in the shader, the CPU bounds do not know it
  cloth.castShadow = high;

  const poleHeight = 6.4;
  const metal = new MeshStandardMaterial({ color: 0x5a4a3c, roughness: 0.6, metalness: 0.2 });
  const pole = new Mesh(new CylinderGeometry(0.06, 0.08, poleHeight, 10), metal);
  pole.position.set(-0.04, poleHeight / 2 - 0.6, 0);
  const finial = new Mesh(new SphereGeometry(0.13, 14, 10), new MeshStandardMaterial({ color: new Color(BRAND_YELLOW), roughness: 0.35, metalness: 0.3, emissive: 0x554f00 }));
  finial.position.set(-0.04, poleHeight - 0.5, 0);
  cloth.position.y = poleHeight - 0.5 - FLAG_H / 2 - 0.3;

  const group = new Group();
  group.add(cloth, pole, finial);
  return { group, uniforms };
}

/** The fire's flicker at `time` (light, glow and embers follow it). */
export const fireFlicker = (time: number): number => 0.84 + 0.1 * Math.sin(time * 9.1) + 0.06 * Math.sin(time * 15.7 + 1.3);

/** Strength of the fire's light at full fire (× the flicker). */
export const FIRE_LIGHT = 150;

/**
 * The fire's light, where the camp puts it (1.2 above the ground at the fire). The world adds it to the scene with the
 * first frame, off (intensity 0): a light added later would recompile every lit material.
 */
export function createFireLight(): PointLight {
  const light = new PointLight(0xff7a2a, 0, 46, 2);
  light.position.set(CAMP.x, heightAt(CAMP.x, CAMP.z) + 1.2, CAMP.z);
  return light;
}

/** `light`: the fire's light (`createFireLight`), already in the scene. Without one the camp adds its own. */
export async function createCampStop(
  tier: Tier,
  maxAnisotropy: number,
  fireLight?: PointLight,
): Promise<StopObject & { light: PointLight; setFire(amount: number, time: number, haze?: number): void }> {
  const high = tier === 'high';
  const aniso = Math.min(high ? 8 : 2, maxAnisotropy);
  // the maps' pixels are baked in the build worker while the rest is put together
  const barkReady = barkMapsAsync(high ? 256 : 128, aniso, true);
  const stoneReady = stoneMapsAsync(high ? 128 : 64, aniso, true);
  // awaited later: mark them handled now so a failed job is not reported as an unhandled rejection meanwhile
  barkReady.catch(() => {});
  stoneReady.catch(() => {});
  const base = heightAt(CAMP.x, CAMP.z);
  const group = new Group();
  group.position.set(CAMP.x, base, CAMP.z);
  const random = createRandom(29);

  // --- fire -----------------------------------------------------------------------------------------------
  const flameCount = high ? 150 : 56;
  const flames = billboards(flameCount, particleMaterial({ body: FLAME_BODY, size: 'mix(1.05, 0.3, life) * (0.8 + aSeed.z * 0.7)', fragment: FLAME_FRAGMENT, additive: true, stretch: 'vec2(1.0, 1.75)' }), 3);
  const sparks = billboards(high ? 70 : 26, particleMaterial({ body: SPARK_BODY, size: '0.035 + aSeed.w * 0.03', fragment: SPARK_FRAGMENT, additive: true }), 4);
  const smoke = high ? billboards(26, particleMaterial({ body: SMOKE_BODY, size: '1.5 + life * 4.2', fragment: SMOKE_FRAGMENT, additive: false }), 5) : undefined;
  const halo = new Mesh(
    new PlaneGeometry(9, 9),
    new ShaderMaterial({
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mv.xy += position.xy;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform float uStrength;
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float a = pow(max(0.0, 1.0 - d), 2.6) * 0.22 * uStrength;
          gl_FragColor = vec4(vec3(1.0, 0.45, 0.12) * 1.1, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      uniforms: { uStrength: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      fog: false,
    }),
  );
  halo.position.y = 1.3;
  halo.frustumCulled = false;
  // Everything that only matters while the camera is at the camp lives in one group that is hidden otherwise.
  const particles = new Group();
  particles.add(halo, flames, sparks);
  if (smoke) particles.add(smoke);
  group.add(particles);

  const light =
    fireLight ??
    (() => {
      const own = new PointLight(0xff7a2a, 0, 46, 2);
      own.position.y = 1.2;
      group.add(own);
      return own;
    })();

  // --- logs, stones, sitting logs, embers --------------------------------------------------------------------
  const bark = await barkReady;
  const emberUniforms = { uFire: { value: 0 }, uEmberTime: { value: 0 } };
  const dummy = new Object3D();
  // Tepee: every log leans its top towards the centre (rotation about the tangent axis); burnt towards the fire.
  const tepee = new InstancedMesh(logGeometry(0.15, 0.19, 2.1, high ? 14 : 9, high ? 8 : 4, 61), logMaterial(bark, 1, 2.1, emberUniforms), 6);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    dummy.position.set(Math.cos(a) * 0.6, 0.92, Math.sin(a) * 0.6);
    dummy.quaternion.setFromAxisAngle(new Vector3(-Math.sin(a), 0, Math.cos(a)), 0.5 + (random() - 0.5) * 0.08);
    dummy.scale.setScalar(0.9 + random() * 0.2);
    dummy.updateMatrix();
    tepee.setMatrixAt(i, dummy.matrix);
  }
  tepee.castShadow = high;
  group.add(tepee);
  const benches = new InstancedMesh(logGeometry(0.3, 0.32, 2.9, high ? 18 : 10, high ? 8 : 3, 67), logMaterial(bark, 0, 2.9, emberUniforms), 3);
  [[1.7, 4.3, 0.15], [3.1, 4.8, -0.2], [4.55, 4.1, 0.3]].forEach(([angle, radius, tilt], i) => {
    dummy.position.set(Math.cos(angle) * radius, 0.28, Math.sin(angle) * radius);
    dummy.rotation.set(0, -angle + Math.PI / 2 + tilt, Math.PI / 2);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    benches.setMatrixAt(i, dummy.matrix);
  });
  benches.castShadow = high;
  benches.receiveShadow = high;
  group.add(benches);

  // Ring of fire stones: irregular, split boulders with a grained, pitted surface.
  const stone = await stoneReady;
  const stones = new InstancedMesh(boulderGeometry(high ? 2 : 1, 71), new MeshStandardMaterial({ map: stone.map, normalMap: stone.normal, roughness: 0.88 }), 16);
  const tone = new Color();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + random() * 0.15;
    dummy.position.set(Math.cos(a) * 1.35, 0.1, Math.sin(a) * 1.35);
    dummy.scale.set(0.8 + random() * 0.6, 0.6 + random() * 0.3, 0.8 + random() * 0.6);
    dummy.rotation.set((random() - 0.5) * 0.5, random() * 6.28, (random() - 0.5) * 0.5);
    dummy.updateMatrix();
    stones.setMatrixAt(i, dummy.matrix);
    // sooty on some, sun-bleached on others
    stones.setColorAt(i, tone.setHSL(0.06 + random() * 0.04, 0.16 + random() * 0.08, 0.26 + random() * 0.2));
  }
  stones.castShadow = high;
  stones.receiveShadow = high;
  group.add(stones);

  // Bed of embers under the logs: glowing lumps of charcoal.
  const emberCount = high ? 26 : 12;
  const embers = new InstancedMesh(new IcosahedronGeometry(0.11, 0), new MeshStandardMaterial({ color: 0x120a07, roughness: 0.9, emissive: 0xff4a10, emissiveIntensity: 0 }), emberCount);
  for (let i = 0; i < emberCount; i++) {
    const a = random() * Math.PI * 2;
    const r = Math.sqrt(random()) * 0.62;
    dummy.position.set(Math.cos(a) * r, 0.06 + random() * 0.08, Math.sin(a) * r);
    dummy.rotation.set(random() * 3, random() * 3, random() * 3);
    dummy.scale.set(0.7 + random() * 0.9, 0.5 + random() * 0.4, 0.7 + random() * 0.9);
    dummy.updateMatrix();
    embers.setMatrixAt(i, dummy.matrix);
  }
  group.add(embers);

  // Warm pool of light on the ground round the fire (additive, follows the terrain).
  const glow = groundGlow(base, tier);
  particles.add(glow);

  // --- the flag ---------------------------------------------------------------------------------------------
  const flagTexture = await createFlagTexture(tier, maxAnisotropy);
  const flag = createFlag(flagTexture, high);
  flag.group.position.set(-3.7, 0, 0.5);
  flag.group.rotation.y = 0.88;
  group.add(flag.group);

  const flameUniforms = [flames, sparks, smoke].filter(Boolean).map((m) => (m as Mesh).material as ShaderMaterial);
  let fire = 0;
  /**
   * `haze`: how much of the fire's glow reaches the camera through the evening air (the scene's fog, which the
   * additive sprites do not get from three): seen from afar the fire is a faint spark, close by its full blaze.
   */
  const setFire = (amount: number, time: number, haze = 1) => {
    fire = amount;
    const flicker = fireFlicker(time);
    light.intensity = amount * FIRE_LIGHT * flicker;
    const seen = amount * haze;
    (halo.material as ShaderMaterial).uniforms.uStrength.value = seen * (0.85 + 0.15 * flicker);
    for (const material of flameUniforms) material.uniforms.uStrength.value = seen;
    (glow.material as ShaderMaterial).uniforms.uStrength.value = seen * flicker;
    (embers.material as MeshStandardMaterial).emissiveIntensity = amount * (1.2 + 0.6 * flicker);
    emberUniforms.uFire.value = amount * flicker;
    particles.visible = seen > 0.01; // the light stays in the scene (intensity 0): toggling lights would recompile every material
  };

  return {
    group,
    light,
    setFire,
    update({ time, reduced }) {
      if (fire <= 0.01) return;
      for (const material of flameUniforms) material.uniforms.uTime.value = time;
      emberUniforms.uEmberTime.value = time;
      flag.uniforms.uTime.value = time;
      flag.uniforms.uAmp.value = reduced ? 0.55 : 1; // calmer static pose
    },
  };
}

/* ── Camp props ─────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * A log: a cylinder roughened with noise (knots, uneven girth); `aCap` marks the sawn ends. The noise is a function of
 * angle and height, so the cap rims follow the bark exactly. One geometry per kind, drawn instanced.
 */
function logGeometry(radiusTop: number, radiusBottom: number, length: number, radial: number, rows: number, seed: number): BufferGeometry {
  const geometry = new CylinderGeometry(radiusTop, radiusBottom, length, radial, rows);
  const position = geometry.attributes.position;
  const cap = new Float32Array(position.count);
  for (const group of geometry.groups) {
    if (group.materialIndex === 0) continue;
    for (let i = group.start; i < group.start + group.count; i++) cap[geometry.index!.getX(i)] = 1;
  }
  const noise = createNoise(seed);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 1e-5) continue;
    const c = x / r;
    const s = z / r;
    const k = 1 + 0.07 * noise(c * 1.4 + y * 0.9, s * 1.4 + y * 0.9) + 0.035 * noise(c * 3 + y * 3.1, s * 3 - y * 2.7);
    position.setX(i, x * k);
    position.setZ(i, z * k);
  }
  geometry.computeVertexNormals();
  geometry.setAttribute('aCap', new BufferAttribute(cap, 1));
  geometry.clearGroups();
  return geometry;
}

/**
 * Bark with sawn end grain (growth rings) on the caps. `char` = 1: burnt black towards the top end, the cracks in the
 * char glowing with the fire (`uFire`) and flickering.
 */
function logMaterial(bark: { map: Texture; normal: Texture }, char: number, length: number, embers: { uFire: { value: number }; uEmberTime: { value: number } }): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ map: bark.map, normalMap: bark.normal, roughness: 0.93, emissive: char ? 0xff5212 : 0x000000 });
  const uniforms = { uChar: { value: char }, uLength: { value: length } };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, embers);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aCap;\nvarying float vCap;\nvarying vec3 vLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCap = aCap;\nvLocal = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vCap;
        varying vec3 vLocal;
        uniform float uChar;
        uniform float uLength;
        uniform float uFire;
        uniform float uEmberTime;
        float logHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float logNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(logHash(i), logHash(i + vec2(1, 0)), f.x), mix(logHash(i + vec2(0, 1)), logHash(i + vec2(1, 1)), f.x), f.y);
        }
        float gChar;`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        if (vCap > 0.5) {
          // sawn end: growth rings, darker heartwood, a ring of bark at the edge
          float r = length(vMapUv - 0.5) * 2.0;
          float wobble = logNoise(vMapUv * 9.0) * 0.08;
          float rings = 0.5 + 0.5 * sin((r + wobble) * 46.0);
          vec3 wood = mix(vec3(0.34, 0.2, 0.11), vec3(0.58, 0.4, 0.24), rings * 0.7 + 0.3 * r);
          wood = mix(wood, vec3(0.1, 0.07, 0.05), smoothstep(0.84, 0.96, r));
          diffuseColor.rgb = pow(wood, vec3(2.2));
        }
        float along = vLocal.y / uLength + 0.5;
        gChar = uChar * smoothstep(0.05, 0.6, along + (logNoise(vLocal.xz * 6.0 + vLocal.y * 2.0) - 0.5) * 0.35);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.016, 0.014, 0.013), gChar);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float crack = smoothstep(0.4, 0.12, texture2D(normalMap, vNormalMapUv).a);
          float flick = 0.6 + 0.4 * sin(uEmberTime * 6.0 + vLocal.y * 9.0 + vLocal.x * 13.0);
          totalEmissiveRadiance *= (crack * flick * 1.3 + gChar * 0.12) * gChar * uFire;
        }`,
      );
  };
  material.customProgramCacheKey = () => 'camp-log';
  return material;
}

/** Irregular boulder: a displaced icosphere, flattened underneath, with smooth normals and its sphere UVs. */
function boulderGeometry(detail: number, seed: number): BufferGeometry {
  const geometry = new IcosahedronGeometry(0.38, detail);
  const position = geometry.attributes.position;
  const noise = createNoise(seed);
  const p = new Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const d = p.clone().normalize();
    const k = 1 + 0.18 * noise(d.x * 1.6 + d.z, d.y * 1.6 - d.z) + 0.07 * noise(d.x * 4.3, d.y * 4.3 + d.z * 2) + 0.12 * Math.max(0, Math.abs(d.x) - 0.75);
    p.multiplyScalar(k);
    if (p.y < -0.08) p.y = -0.08 + (p.y + 0.08) * 0.35; // sits flat on the ground
    position.setXYZ(i, p.x, p.y, p.z);
  }
  geometry.computeVertexNormals();
  // the polyhedron's faces do not share vertices: average the normals of coincident vertices for a smooth stone
  const sums = new Map<string, Vector3>();
  const normal = geometry.attributes.normal;
  const key = (i: number) => `${position.getX(i).toFixed(4)},${position.getY(i).toFixed(4)},${position.getZ(i).toFixed(4)}`;
  for (let i = 0; i < position.count; i++) {
    const k = key(i);
    const sum = sums.get(k) ?? new Vector3();
    sums.set(k, sum.add(p.fromBufferAttribute(normal, i)));
  }
  for (let i = 0; i < position.count; i++) {
    const n = sums.get(key(i))!.clone().normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  return geometry;
}

/** Additive disc of warm light laid on the ground round the fire, following the terrain. */
function groundGlow(base: number, tier: Tier): Mesh {
  const radius = 6.5;
  const segments = tier === 'high' ? 24 : 14;
  const geometry = new PlaneGeometry(radius * 2, radius * 2, segments, segments).rotateX(-Math.PI / 2);
  const position = geometry.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    // on the drawn (triangulated) ground, a hair above it
    position.setY(i, meshHeightAt(CAMP.x + x, CAMP.z + z, tier) - base + 0.08);
  }
  const mesh = new Mesh(
    geometry,
    new ShaderMaterial({
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform float uStrength;
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float a = pow(max(0.0, 1.0 - d), 2.2) * 0.42 * uStrength;
          gl_FragColor = vec4(vec3(1.0, 0.42, 0.12), a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      uniforms: { uStrength: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      fog: false,
    }),
  );
  mesh.renderOrder = 1;
  return mesh;
}
