/**
 * Sky dome made of four layers that all follow the camera and are drawn at the far plane:
 *   1. physical sky (three's Sky addon: Rayleigh / Mie scattering, sun disc) for the golden hour
 *   2. twilight gradient that fades in over it for the blue hour (the physical model goes black below the horizon)
 *   3. stars, brighter as the dusk deepens
 *   4. streaky high clouds lit from the low sun, sampled from a small baked noise texture
 */
import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  Group,
  LinearFilter,
  Mesh,
  Points,
  PerspectiveCamera,
  RepeatWrapping,
  RGBAFormat,
  ShaderMaterial,
  SphereGeometry,
  UnsignedByteType,
  Vector2,
  Vector3,
} from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import type { AtmosphereState } from './atmosphere';
import { SUN_HORIZONTAL } from './atmosphere';
import { createNoise, createRandom, smoothstep } from './noise';
import type { Tier } from './runtime';

/** Vertex stage shared by the layers: place the dome around the camera and pin it to the far plane. */
const DOME_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position.z = gl_Position.w;
  }
`;

const TWILIGHT_FRAGMENT = /* glsl */ `
  varying vec3 vDir;
  uniform vec2 uSunH;
  uniform float uMix;
  void main() {
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);
    float az = max(dot(normalize(d.xz + 1e-4), uSunH), 0.0);
    vec3 col = mix(vec3(0.36, 0.22, 0.40), vec3(0.18, 0.14, 0.36), smoothstep(0.0, 0.2, h));
    col = mix(col, vec3(0.022, 0.034, 0.12), smoothstep(0.12, 0.9, h));
    float low = 1.0 - smoothstep(0.0, 0.3, h);
    col += vec3(0.95, 0.36, 0.28) * pow(az, 2.2) * low;
    col += vec3(1.0, 0.5, 0.26) * pow(az, 14.0) * (1.0 - smoothstep(0.0, 0.12, h)) * 0.32;
    gl_FragColor = vec4(col, uMix);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const SUN_FRAGMENT = /* glsl */ `
  varying vec3 vDir;
  uniform vec3 uSun;
  uniform vec3 uColor;
  uniform float uIntensity;
  void main() {
    vec3 d = normalize(vDir);
    float c = max(dot(d, normalize(uSun)), 0.0);
    float disc = smoothstep(0.99996, 0.99999, c) * uIntensity;
    float halo = pow(c, 220.0) * 0.9 + pow(c, 24.0) * 0.06;
    gl_FragColor = vec4(uColor * (disc + halo * uIntensity * 0.12), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const STAR_VERTEX = /* glsl */ `
  attribute float aSeed;
  uniform float uTime;
  uniform float uPixel;
  varying float vAlpha;
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position.z = gl_Position.w;
    float twinkle = 0.72 + 0.28 * sin(uTime * (1.2 + aSeed * 2.0) + aSeed * 60.0);
    vAlpha = twinkle * smoothstep(0.015, 0.22, normalize(position).y) * (0.35 + 0.65 * aSeed);
    gl_PointSize = (1.1 + aSeed * 1.9) * uPixel;
  }
`;
const STAR_FRAGMENT = /* glsl */ `
  uniform float uStars;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, d) * vAlpha * uStars;
    gl_FragColor = vec4(vec3(1.0, 0.95, 0.88) * 1.4, a);
  }
`;

const CLOUD_FRAGMENT = /* glsl */ `
  varying vec3 vDir;
  uniform sampler2D tNoise;
  uniform vec3 uSun;
  uniform vec3 uLit;
  uniform vec3 uShade;
  uniform float uOpacity;
  uniform float uTime;
  uniform float uDetail;
  void main() {
    vec3 d = normalize(vDir);
    if (d.y <= 0.0) discard;
    // project onto a plane high above the camera, stretched so the clouds form long horizontal streaks
    vec2 uv = d.xz / (d.y + 0.16) * vec2(0.16, 0.34) + vec2(uTime * 0.0025, 0.0);
    float n = texture2D(tNoise, uv).r * 0.62 + texture2D(tNoise, uv * 2.9 + 0.37).r * 0.38 * uDetail;
    float cover = smoothstep(0.50, 0.80, n);
    // cheap lighting: a second tap towards the sun; thinner towards the sun means lit edge
    vec2 toSun = normalize(uSun.xz + 1e-4) * 0.02;
    float n2 = texture2D(tNoise, uv + toSun).r * 0.62 + texture2D(tNoise, (uv + toSun) * 2.9 + 0.37).r * 0.38 * uDetail;
    float lit = clamp(0.5 + (n - n2) * 9.0, 0.0, 1.0);
    float sunDot = max(dot(d, normalize(uSun)), 0.0);
    vec3 col = mix(uShade, uLit, lit);
    col += uLit * pow(sunDot, 6.0) * 0.9;
    float horizon = smoothstep(0.0, 0.2, d.y);
    gl_FragColor = vec4(col, cover * uOpacity * horizon);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Seamlessly tiling fractal value noise, baked once on the CPU (the only texture of the sky). */
function createCloudNoise(size: number): DataTexture {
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
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const WHITE = new Color(1, 1, 1);

export interface SkyRig {
  group: Group;
  sunDirection: Vector3;
  /** Follows the camera and applies the blended atmosphere. */
  update(camera: PerspectiveCamera, atmosphere: AtmosphereState, time: number): void;
  /** Pixel ratio changed: star size is in device pixels. */
  setPixelRatio(ratio: number): void;
}

export function createSky(tier: Tier): SkyRig {
  const group = new Group();
  const sunDirection = new Vector3();

  const sky = new Sky();
  sky.scale.setScalar(900);
  const skyUniforms = sky.material.uniforms;
  skyUniforms.mieDirectionalG.value = 0.7;
  // Keep the physical sky's HDR radiance near the sun below what bloom can turn into a white-out; the ceiling follows
  // the atmosphere (`glare`), lower where the camera looks into the sun.
  const glare = { value: 2.4 };
  sky.material.onBeforeCompile = (shader) => {
    shader.uniforms.uGlare = glare;
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform float uGlare;\nvoid main() {')
      .replace('#include <tonemapping_fragment>', 'gl_FragColor.rgb = min(gl_FragColor.rgb, vec3(uGlare));\n#include <tonemapping_fragment>');
  };
  group.add(sky);

  skyUniforms.showSunDisc.value = 0; // drawn by the `sun` layer below, with a controllable (bloom-friendly) brightness
  skyUniforms.cloudCoverage.value = 0; // clouds come from the baked-noise layer

  const twilight = new Mesh(
    new SphereGeometry(800, 24, 12),
    new ShaderMaterial({
      vertexShader: DOME_VERTEX,
      fragmentShader: TWILIGHT_FRAGMENT,
      uniforms: { uSunH: { value: new Vector2(SUN_HORIZONTAL.x, SUN_HORIZONTAL.z) }, uMix: { value: 0 } },
      side: BackSide,
      transparent: true,
      depthWrite: false,
      fog: false,
    }),
  );
  twilight.renderOrder = -10;
  group.add(twilight);

  // Stars: random directions on the sphere, one draw call.
  const random = createRandom(5);
  const count = tier === 'high' ? 1800 : 700;
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const y = random() * 1.05 - 0.05;
    const r = Math.sqrt(1 - Math.min(1, y * y));
    const a = random() * Math.PI * 2;
    positions.set([Math.cos(a) * r * 800, y * 800, Math.sin(a) * r * 800], i * 3);
    seeds[i] = random();
  }
  const starGeometry = new BufferGeometry();
  starGeometry.setAttribute('position', new BufferAttribute(positions, 3));
  starGeometry.setAttribute('aSeed', new BufferAttribute(seeds, 1));
  const starMaterial = new ShaderMaterial({
    vertexShader: STAR_VERTEX,
    fragmentShader: STAR_FRAGMENT,
    uniforms: { uTime: { value: 0 }, uPixel: { value: 1 }, uStars: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    fog: false,
  });
  const stars = new Points(starGeometry, starMaterial);
  stars.renderOrder = -9;
  stars.frustumCulled = false;
  group.add(stars);

  const sunMaterial = new ShaderMaterial({
    vertexShader: DOME_VERTEX,
    fragmentShader: SUN_FRAGMENT,
    uniforms: { uSun: { value: sunDirection }, uColor: { value: new Color(1, 0.72, 0.42) }, uIntensity: { value: 8 } },
    side: BackSide,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const sun = new Mesh(new SphereGeometry(750, 24, 12), sunMaterial);
  sun.renderOrder = -9.5;
  group.add(sun);

  const cloudMaterial = new ShaderMaterial({
    vertexShader: DOME_VERTEX,
    fragmentShader: CLOUD_FRAGMENT,
    uniforms: {
      tNoise: { value: createCloudNoise(tier === 'high' ? 256 : 128) },
      uSun: { value: sunDirection },
      uLit: { value: new Color() },
      uShade: { value: new Color() },
      uOpacity: { value: 0 },
      uTime: { value: 0 },
      uDetail: { value: tier === 'high' ? 1 : 0 },
    },
    side: BackSide,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  const clouds = new Mesh(new SphereGeometry(700, 24, 12), cloudMaterial);
  clouds.renderOrder = -8;
  group.add(clouds);

  return {
    group,
    sunDirection,
    update(camera, atmosphere, time) {
      group.position.copy(camera.position);
      const elevation = (atmosphere.sunElevation * Math.PI) / 180;
      const c = Math.cos(elevation);
      sunDirection.set(SUN_HORIZONTAL.x * c, Math.sin(elevation), SUN_HORIZONTAL.z * c);

      skyUniforms.sunPosition.value.copy(sunDirection);
      skyUniforms.turbidity.value = atmosphere.turbidity;
      skyUniforms.rayleigh.value = atmosphere.rayleigh;
      skyUniforms.mieCoefficient.value = atmosphere.mie;
      glare.value = atmosphere.glare;
      (twilight.material as ShaderMaterial).uniforms.uMix.value = atmosphere.dusk;
      sunMaterial.uniforms.uColor.value.copy(atmosphere.sunColor).lerp(WHITE, 0.35);
      sunMaterial.uniforms.uIntensity.value = 9 * smoothstep(-1.2, 1.2, atmosphere.sunElevation);
      starMaterial.uniforms.uStars.value = atmosphere.stars;
      starMaterial.uniforms.uTime.value = time;
      stars.visible = atmosphere.stars > 0.01;
      const u = cloudMaterial.uniforms;
      u.uLit.value.copy(atmosphere.cloudLit);
      u.uShade.value.copy(atmosphere.cloudShade);
      u.uOpacity.value = atmosphere.clouds;
      u.uTime.value = time;
    },
    setPixelRatio(ratio) {
      starMaterial.uniforms.uPixel.value = ratio;
    },
  };
}
