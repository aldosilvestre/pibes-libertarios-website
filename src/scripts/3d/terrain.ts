/**
 * Salta terrain: one heightfield mesh sampled from `field.ts`, shaded entirely in the fragment stage
 * (strata, scrub and dust colours plus a rock bump) so a coarse grid still reads as rock up close.
 * MeshLambertMaterial keeps lights, sun shadows and fog; only the albedo and the normal are patched.
 */
import { BufferAttribute, BufferGeometry, Mesh, MeshLambertMaterial } from 'three';
import type { Tier } from './runtime';
import { heightAt } from './field';

export const TERRAIN = { x0: -400, z0: -450, size: 640 } as const;

/**
 * Shared GLSL for rock: hash, value noise and the albedo / bump of Salta stone.
 * Noise is sampled once on the horizontal plane (flat ground) and once along the wall (steep faces), blended by the
 * slope; that avoids the vertical streaks planar mapping gives on cliffs without a three-way triplanar lookup.
 * The bump is screen-space (derivatives of the same height), so it costs no extra noise taps.
 */
export const ROCK_GLSL = /* glsl */ `
  varying vec3 vWPos;
  varying vec3 vWNrm;
  #ifdef ROCK_TINT
  varying float vTint;
  #endif
  float gRockHeight;
  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm3(vec2 p) { return vn(p) * 0.5 + vn(p * 2.03 + 7.1) * 0.3 + vn(p * 4.1 + 3.3) * 0.2; }
  vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
  // Same noise field on the ground plane and on a vertical plane facing the wall.
  float vnWall(vec3 p, vec3 n, float scale, float steep) {
    float ground = vn(p.xz * scale);
    if (steep < 0.02) return ground;
    vec2 wall = vec2(dot(p.xz, normalize(vec2(-n.z, n.x) + 1e-4)), p.y * 1.5) * scale;
    return mix(ground, vn(wall), steep);
  }

  // Albedo of Salta rock: banded red / ochre strata, dusty soil and dry scrub on the gentle ground.
  vec3 rockAlbedo(vec3 p, vec3 n, float detailIn, float viewDist) {
    float detail = detailIn / (1.0 + viewDist * 0.012); // fine grain fades with distance instead of shimmering
    float slope = 1.0 - clamp(n.y, 0.0, 1.0);
    float steep = smoothstep(0.3, 0.7, slope);
    float big = fbm3(p.xz * 0.012 + 3.0);
    #ifdef ROCK_LOW
    float mid = vnWall(p, n, 0.09, steep);
    #else
    float mid = vnWall(p, n, 0.09, steep) * 0.65 + vnWall(p, n, 0.21, steep) * 0.35;
    #endif
    float fine = vnWall(p, n, 0.8, steep);
    gRockHeight = fine * detail;
    // strata follow height; the noise bends them so they read as folded layers
    float band = sin(p.y * 0.55 + big * 6.0 + mid * 2.0) * 0.5 + 0.5;
    float band2 = sin(p.y * 2.1 + mid * 4.0 + fine) * 0.5 + 0.5;
    vec3 red = lin(vec3(0.60, 0.27, 0.18));
    vec3 ochre = lin(vec3(0.78, 0.55, 0.30));
    vec3 pale = lin(vec3(0.84, 0.70, 0.50));
    vec3 plum = lin(vec3(0.42, 0.29, 0.34));
    vec3 scrub = lin(vec3(0.46, 0.44, 0.24));
    vec3 rock = mix(red, ochre, smoothstep(0.3, 0.7, band));
    rock = mix(rock, pale, smoothstep(0.78, 0.96, band2) * 0.22);
    rock = mix(rock, plum, smoothstep(0.4, 0.85, big) * 0.6);
    vec3 soil = mix(pale * 0.85, scrub, smoothstep(0.35, 0.8, mid));
    soil = mix(soil, ochre * 0.75, smoothstep(0.55, 0.2, big) * 0.5);
    float rockMask = smoothstep(0.14, 0.4, slope + (mid - 0.5) * 0.25);
    vec3 col = mix(soil, rock, rockMask);
    col *= 1.0 - detail * 0.25 + detail * 0.32 * fine;
    col *= 1.0 - 0.1 * smoothstep(0.55, 1.0, 1.0 - fbm3(p.xz * 0.35));
    return col;
  }

  // Screen-space bump (same maths as three's bump map) from the height computed in rockAlbedo.
  vec3 rockBump(vec3 viewPos, vec3 normal, float faceDirection, float strength) {
    vec2 dHdxy = vec2(dFdx(gRockHeight), dFdy(gRockHeight)) * strength / (1.0 + length(viewPos) * 0.018);
    vec3 sx = normalize(dFdx(viewPos));
    vec3 sy = normalize(dFdy(viewPos));
    vec3 r1 = cross(sy, normal);
    vec3 r2 = cross(normal, sx);
    float det = dot(sx, r1) * faceDirection;
    vec3 grad = sign(det) * (dHdxy.x * r1 + dHdxy.y * r2);
    return normalize(abs(det) * normal - grad);
  }
`;

/** Lambert material whose albedo and bump come from `ROCK_GLSL` (also used by the summit and the cliff panel). */
export function createRockMaterial(options: { bump: number; detail?: number; tint?: boolean; low?: boolean }): MeshLambertMaterial {
  const material = new MeshLambertMaterial();
  const detail = options.detail ?? 1;
  material.defines = { ...(options.tint ? { ROCK_TINT: '' } : {}), ...(options.low ? { ROCK_LOW: '' } : {}) };
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNrm;
        #ifdef ROCK_TINT
        attribute float aTint;
        varying float vTint;
        #endif`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vWPos = (modelMatrix * vec4(position, 1.0)).xyz;
        vWNrm = normalize(mat3(modelMatrix) * normal);
        #ifdef ROCK_TINT
        vTint = aTint;
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${ROCK_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb = rockAlbedo(vWPos, normalize(vWNrm), ${detail.toFixed(2)}, length(vViewPosition));
        #ifdef ROCK_TINT
        // the carving itself is paler, warm sandstone: it reads against the darker dressed panel
        diffuseColor.rgb = mix(diffuseColor.rgb * 0.8, lin(vec3(0.95, 0.68, 0.40)) * (0.75 + 0.5 * gRockHeight), vTint * 0.75);
        #endif`,
      )
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\nnormal = rockBump(-vViewPosition, normal, faceDirection, ${options.bump.toFixed(2)});`);
  };
  return material;
}

export function createTerrain(tier: Tier): Mesh {
  const segments = tier === 'high' ? 210 : 110;
  const n = segments + 1;
  const cell = TERRAIN.size / segments;
  const positions = new Float32Array(n * n * 3);
  const normals = new Float32Array(n * n * 3);

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = TERRAIN.x0 + i * cell;
      const z = TERRAIN.z0 + j * cell;
      const o = (j * n + i) * 3;
      positions[o] = x;
      positions[o + 1] = heightAt(x, z);
      positions[o + 2] = z;
      // central differences of the height function: smoother than face normals
      const dx = heightAt(x + cell, z) - heightAt(x - cell, z);
      const dz = heightAt(x, z + cell) - heightAt(x, z - cell);
      const inv = 1 / Math.hypot(dx, 2 * cell, dz);
      normals[o] = -dx * inv;
      normals[o + 1] = 2 * cell * inv;
      normals[o + 2] = -dz * inv;
    }
  }
  const index = new Uint32Array(segments * segments * 6);
  let k = 0;
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      index.set([a, c, b, b, c, d], k);
      k += 6;
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();

  const mesh = new Mesh(geometry, createRockMaterial({ bump: tier === 'high' ? 4 : 3, low: tier !== 'high' }));
  mesh.receiveShadow = tier === 'high';
  mesh.castShadow = tier === 'high';
  return mesh;
}
