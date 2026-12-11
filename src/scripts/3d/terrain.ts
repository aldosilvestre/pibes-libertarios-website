/**
 * Salta terrain: one heightfield mesh sampled from `field.ts`, shaded entirely in the fragment stage
 * (strata, scrub and dust colours plus a rock bump) so a coarse grid still reads as rock up close.
 * MeshLambertMaterial keeps lights, sun shadows and fog; only the albedo and the normal are patched.
 *
 * Realism pass: strata weather into ledges on steep faces (in the bump and the albedo), ambient occlusion is baked per
 * vertex from the height grid (valleys, gullies and the carving's recesses darken), the cliff panel can carry
 * chisel marks, and bump strength / detail are uniforms (one program per feature set, not one per material).
 */
import { BufferAttribute, BufferGeometry, Color, Mesh, MeshLambertMaterial, Vector3 } from 'three';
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
  #ifdef ROCK_AO
  varying float vAO;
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
    #ifdef ROCK_LEDGES
    // weathered strata: every layer stands out as a rounded ledge with a shadowed lip under it. The profile is
    // continuous (no step for the screen-space bump to alias on) and fades with distance like the grain.
    float f = fract(p.y * 0.42 + mid * 1.4);
    #ifndef ROCK_LOW
    float ledge = smoothstep(0.0, 0.3, f) - smoothstep(0.7, 1.0, f);
    gRockHeight += steep * ledge * 0.3 * detail; // phones: colour only, the coarse bump would only add noise
    #endif
    rock *= mix(1.0, 0.8 + 0.2 * smoothstep(0.0, 0.18, f), steep * min(1.0, detail * 1.5));
    #endif
    vec3 soil = mix(pale * 0.85, scrub, smoothstep(0.35, 0.8, mid));
    soil = mix(soil, ochre * 0.75, smoothstep(0.55, 0.2, big) * 0.5);
    float rockMask = smoothstep(0.14, 0.4, slope + (mid - 0.5) * 0.25);
    vec3 col = mix(soil, rock, rockMask);
    col *= 1.0 - detail * 0.25 + detail * 0.32 * fine;
    col *= 1.0 - 0.1 * smoothstep(0.55, 1.0, 1.0 - fbm3(p.xz * 0.35));
    #ifdef ROCK_CHISEL
    {
      // tool marks: parallel point-chisel grooves, each patch cut from its own direction; smooth, and only where
      // they are larger than a few pixels (detail fades with distance), so they never shimmer
      vec2 q = vec2(p.z, p.y * 1.1 + p.x * 0.5);
      vec2 cell = floor(q * 0.3);
      float a = h21(cell) * 3.1416;
      float groove = 0.5 + 0.5 * sin(dot(q, vec2(cos(a), sin(a))) * 7.0 + h21(cell + 7.0) * 6.28 + vn(q * 0.8) * 2.0);
      gRockHeight += groove * 0.22 * detail;
      col *= 0.95 + 0.05 * groove;
    }
    #endif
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

/** A point light that only the material using it sees: a raking "lamp" swept over the lion relief. */
export interface SweepLight {
  uSweepView: { value: Vector3 };
  uSweepColor: { value: Color };
  uSweepRange: { value: number };
}

export interface RockOptions {
  bump: number;
  detail?: number;
  /** Per-vertex `aTint` (1 = carved sandstone). */
  tint?: boolean;
  low?: boolean;
  /** Per-vertex `aAO` ambient occlusion. */
  ao?: boolean;
  /** Strata ledges on steep faces. */
  ledges?: boolean;
  /** Chisel marks (dressed stone). */
  chisel?: boolean;
  sweep?: SweepLight;
}

/** Rock material whose albedo and bump come from `ROCK_GLSL` (terrain, summit crown, cliff panel). */
export function createRockMaterial(options: RockOptions): MeshLambertMaterial {
  const material = new MeshLambertMaterial();
  const flags = { ROCK_TINT: options.tint, ROCK_LOW: options.low, ROCK_AO: options.ao, ROCK_LEDGES: options.ledges, ROCK_CHISEL: options.chisel, ROCK_SWEEP: !!options.sweep };
  material.defines = Object.fromEntries(Object.entries(flags).filter(([, on]) => on).map(([k]) => [k, '']));
  const uniforms = { uBump: { value: options.bump }, uDetail: { value: options.detail ?? 1 }, ...options.sweep };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNrm;
        #ifdef ROCK_TINT
        attribute float aTint;
        varying float vTint;
        #endif
        #ifdef ROCK_AO
        attribute float aAO;
        varying float vAO;
        #endif`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vWPos = (modelMatrix * vec4(position, 1.0)).xyz;
        vWNrm = normalize(mat3(modelMatrix) * normal);
        #ifdef ROCK_TINT
        vTint = aTint;
        #endif
        #ifdef ROCK_AO
        vAO = aAO;
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        ${ROCK_GLSL}
        uniform float uBump;
        uniform float uDetail;
        #ifdef ROCK_SWEEP
        uniform vec3 uSweepView;
        uniform vec3 uSweepColor;
        uniform float uSweepRange;
        #endif`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb = rockAlbedo(vWPos, normalize(vWNrm), uDetail, length(vViewPosition));
        #ifdef ROCK_TINT
        // the carving itself is paler, warm sandstone: it reads against the darker dressed panel
        diffuseColor.rgb = mix(diffuseColor.rgb * 0.8, lin(vec3(0.95, 0.68, 0.40)) * (0.75 + 0.5 * gRockHeight), vTint * 0.75);
        #endif
        #ifdef ROCK_AO
        diffuseColor.rgb *= mix(vec3(0.6, 0.53, 0.58), vec3(1.0), vAO);
        #endif`,
      )
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = rockBump(-vViewPosition, normal, faceDirection, uBump);')
      .replace(
        '#include <opaque_fragment>',
        `#ifdef ROCK_SWEEP
        {
          vec3 toLight = uSweepView + vViewPosition; // light position minus fragment position, in view space
          float d2 = dot(toLight, toLight);
          float ndl = max(dot(normal, toLight * inversesqrt(d2)), 0.0);
          outgoingLight += diffuseColor.rgb * uSweepColor * ndl / (1.0 + d2 / (uSweepRange * uSweepRange));
        }
        #endif
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => `rock:${Object.keys(material.defines ?? {}).join(',')}`;
  return material;
}

/**
 * Ambient occlusion of a regular height grid (`nx` × `nz` samples, `cell` apart): for every sample, how high the
 * surroundings rise around it (mean sine of the elevation angle towards 8 directions at each radius, in cells).
 * 1 = open, lower = enclosed. Build time only.
 */
export function gridOcclusion(heights: Float32Array, nx: number, nz: number, cell: number, radii: number[]): Float32Array {
  const out = new Float32Array(nx * nz);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071]];
  const samples = dirs.length * radii.length;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const h0 = heights[j * nx + i];
      let occlusion = 0;
      for (const r of radii) {
        for (const [dx, dz] of dirs) {
          const x = Math.min(nx - 1, Math.max(0, Math.round(i + dx * r)));
          const z = Math.min(nz - 1, Math.max(0, Math.round(j + dz * r)));
          const rise = (heights[z * nx + x] - h0) / (r * cell);
          if (rise > 0) occlusion += rise / Math.sqrt(1 + rise * rise);
        }
      }
      out[j * nx + i] = Math.max(0, 1 - (occlusion / samples) * 1.6);
    }
  }
  return out;
}

const segmentsFor = (tier: Tier) => (tier === 'high' ? 210 : 110);

/**
 * Height of the terrain MESH at (x, z): the triangulated grid, not the smooth `heightAt` it samples, so decals laid
 * on the ground (the camp's glow) sit exactly on what is drawn.
 */
export function meshHeightAt(x: number, z: number, tier: Tier): number {
  const segments = segmentsFor(tier);
  const cell = TERRAIN.size / segments;
  const fx = (x - TERRAIN.x0) / cell;
  const fz = (z - TERRAIN.z0) / cell;
  const i = Math.min(segments - 1, Math.max(0, Math.floor(fx)));
  const j = Math.min(segments - 1, Math.max(0, Math.floor(fz)));
  const tx = fx - i;
  const tz = fz - j;
  const at = (di: number, dj: number) => heightAt(TERRAIN.x0 + (i + di) * cell, TERRAIN.z0 + (j + dj) * cell);
  // the quad is split along its b–c diagonal (see the index below): (a, c, b) and (b, c, d)
  if (tx + tz <= 1) return at(0, 0) + (at(1, 0) - at(0, 0)) * tx + (at(0, 1) - at(0, 0)) * tz;
  return at(1, 1) + (at(0, 1) - at(1, 1)) * (1 - tx) + (at(1, 0) - at(1, 1)) * (1 - tz);
}

export function createTerrain(tier: Tier): Mesh {
  const high = tier === 'high';
  const segments = segmentsFor(tier);
  const n = segments + 1;
  const cell = TERRAIN.size / segments;
  const positions = new Float32Array(n * n * 3);
  const normals = new Float32Array(n * n * 3);
  const heights = new Float32Array(n * n);

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = TERRAIN.x0 + i * cell;
      const z = TERRAIN.z0 + j * cell;
      const o = (j * n + i) * 3;
      const h = heightAt(x, z);
      heights[j * n + i] = h;
      positions[o] = x;
      positions[o + 1] = h;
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
  geometry.setAttribute('aAO', new BufferAttribute(gridOcclusion(heights, n, n, cell, high ? [1, 2, 4] : [1, 2]), 1));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();

  const mesh = new Mesh(geometry, createRockMaterial({ bump: high ? 4 : 3, low: !high, ao: true, ledges: true }));
  mesh.receiveShadow = high;
  mesh.castShadow = high;
  return mesh;
}
