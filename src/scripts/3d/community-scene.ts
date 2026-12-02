/**
 * Community stop: a campfire in a clearing, with the Gadsden flag planted next to it.
 *
 *  - flames, sparks and smoke are instanced billboards animated entirely in the vertex shader (no per-frame JS
 *    per particle): additive for fire, normal blending for smoke
 *  - a flickering point light (physical candela, inverse-square) lights logs, stones, flag and ground; its
 *    strength follows the atmosphere's `fire` value so it is off during the rest of the flight
 *  - tepee of charred logs, ring of stones and three sitting logs; one draw call per kind (stones are instanced)
 *  - the flag reuses the wave patch of the old hero cloth: vertex displacement inside a MeshLambertMaterial,
 *    texture rasterized from `public/sprites/gadsden.svg` plus the lettering
 *  - tier 'low' (phones): a third of the particles, no smoke, smaller flag texture
 */
import {
  AdditiveBlending,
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
  Vector3,
} from 'three';
import { CAMP, heightAt } from './field';
import { gadsdenMarkup, loadSvgImage } from './gadsden';
import { createRandom } from './noise';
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

export async function createCampStop(tier: Tier, maxAnisotropy: number): Promise<StopObject & { light: PointLight; setFire(amount: number, time: number): void }> {
  const high = tier === 'high';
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

  const light = new PointLight(0xff7a2a, 0, 46, 2);
  light.position.y = 1.2;
  group.add(light);

  // --- logs, stones, sitting logs ---------------------------------------------------------------------------
  const charcoal = new MeshStandardMaterial({ color: 0x241913, roughness: 0.95, emissive: 0xff4a0c, emissiveIntensity: 0.22 });
  const log = new CylinderGeometry(0.15, 0.19, 2.1, 9);
  // Tepee: every log leans its top towards the centre (rotation about the tangent axis).
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    const mesh = new Mesh(log, charcoal);
    mesh.position.set(Math.cos(a) * 0.6, 0.92, Math.sin(a) * 0.6);
    mesh.quaternion.setFromAxisAngle(new Vector3(-Math.sin(a), 0, Math.cos(a)), 0.5);
    mesh.castShadow = high;
    group.add(mesh);
  }
  const wood = new MeshLambertMaterial({ color: 0x6b4a33 });
  const bench = new CylinderGeometry(0.3, 0.32, 2.9, 10);
  for (const [angle, radius, tilt] of [[1.7, 4.3, 0.15], [3.1, 4.8, -0.2], [4.55, 4.1, 0.3]] as const) {
    const mesh = new Mesh(bench, wood);
    mesh.position.set(Math.cos(angle) * radius, 0.28, Math.sin(angle) * radius);
    mesh.rotation.set(0, -angle + Math.PI / 2 + tilt, Math.PI / 2);
    mesh.castShadow = high;
    mesh.receiveShadow = high;
    group.add(mesh);
  }
  const stones = new InstancedMesh(new IcosahedronGeometry(0.38, 1), new MeshLambertMaterial({ color: 0x8a766a }), 16);
  const dummy = new Object3D();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + random() * 0.15;
    dummy.position.set(Math.cos(a) * 1.35, 0.14, Math.sin(a) * 1.35);
    dummy.scale.set(0.8 + random() * 0.6, 0.55 + random() * 0.3, 0.8 + random() * 0.6);
    dummy.rotation.set(random() * 3, random() * 3, random() * 3);
    dummy.updateMatrix();
    stones.setMatrixAt(i, dummy.matrix);
    stones.setColorAt(i, new Color().setHSL(0.06 + random() * 0.04, 0.2, 0.3 + random() * 0.18));
  }
  stones.castShadow = high;
  group.add(stones);

  // --- the flag ---------------------------------------------------------------------------------------------
  const flagTexture = await createFlagTexture(tier, maxAnisotropy);
  const flag = createFlag(flagTexture, high);
  flag.group.position.set(-3.7, 0, 0.5);
  flag.group.rotation.y = 0.88;
  group.add(flag.group);

  const flameUniforms = [flames, sparks, smoke].filter(Boolean).map((m) => (m as Mesh).material as ShaderMaterial);
  let fire = 0;
  const setFire = (amount: number, time: number) => {
    fire = amount;
    const flicker = 0.84 + 0.1 * Math.sin(time * 9.1) + 0.06 * Math.sin(time * 15.7 + 1.3);
    light.intensity = amount * 150 * flicker;
    (halo.material as ShaderMaterial).uniforms.uStrength.value = amount * (0.85 + 0.15 * flicker);
    for (const material of flameUniforms) material.uniforms.uStrength.value = amount;
    particles.visible = amount > 0.01; // the light stays in the scene (intensity 0): toggling lights would recompile every material
  };

  return {
    group,
    light,
    setFire,
    update(time, reduced) {
      if (fire <= 0.01) return;
      for (const material of flameUniforms) material.uniforms.uTime.value = time;
      flag.uniforms.uTime.value = time;
      flag.uniforms.uAmp.value = reduced ? 0.55 : 1; // calmer static pose
    },
  };
}
