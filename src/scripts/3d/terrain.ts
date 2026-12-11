/**
 * Salta terrain: one heightfield mesh sampled from `field.ts`, shaded entirely in the fragment stage
 * (strata, scrub and dust colours plus a rock bump) so a coarse grid still reads as rock up close.
 * MeshLambertMaterial keeps lights, sun shadows and fog; only the albedo and the normal are patched.
 *
 * Realism pass: strata weather into ledges on steep faces (in the bump and the albedo), ambient occlusion is baked per
 * vertex from the height grid (valleys, gullies and the carving's recesses darken), the cliff panel can carry
 * chisel marks, and bump strength / detail are uniforms (one program per feature set, not one per material).
 *
 * Places (S12): every vertex carries how much it belongs to the valles and to the quebrada and how close the river is
 * (`aZone`, from `field.ts`), and the shader blends three grounds by it, so the land changes continuously under the
 * flight (never a fade):
 *  - cerros (the city's outskirts and the camp): the banded red / ochre rock, dusty soil and dry scrub of before
 *  - valles: green and gold patchwork of alfalfa, vineyard rows, stubble, tobacco and ploughed parcels on the flat
 *    floor, hedges and acequias along their edges, olive scrub and ochre earth on the hills
 *  - quebrada: tilted beds of red, brick, ochre, cream, grey-green and purple sandstone (Quebrada de las Conchas),
 *    weathered into ledges, over red sand and gravel
 *  - the river's banks are wet and darker, green in the valles, gravel in the quebrada
 */
import { BufferAttribute, BufferGeometry, Color, Mesh, MeshLambertMaterial, Vector2, Vector3, type Texture } from 'three';
import type { Tier } from './runtime';
import { heightAt, river, RIVER_WIDTH, zonesAt, type Zones } from './field';
import { smoothstep } from './noise';

export const TERRAIN = { x0: -400, z0: -450, size: 640 } as const;

/**
 * Shared GLSL for rock: hash, value noise and the albedo / bump of Salta stone.
 * Noise is sampled once on the horizontal plane (flat ground) and once along the wall (steep faces), blended by the
 * slope; that avoids the vertical streaks planar mapping gives on cliffs without a three-way triplanar lookup.
 * The bump is screen-space (derivatives of the same height), so it costs no extra noise taps. Derivatives are taken
 * before any branch (they are undefined inside non-uniform control flow).
 */
export const ROCK_GLSL = /* glsl */ `
  varying vec3 vWPos;
  varying vec3 vWNrm;
  #ifdef ROCK_ZONE
  varying vec3 vZone;
  #else
  uniform vec3 uZone;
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

  struct RockTerms { float detail; float slope; float steep; float big; float mid; float fine; };

  // Cerros: banded red / ochre strata, dusty soil and dry scrub on the gentle ground.
  vec3 cerrosAlbedo(vec3 p, RockTerms t, float w) {
    // strata follow height; the noise bends them so they read as folded layers
    float band = sin(p.y * 0.55 + t.big * 6.0 + t.mid * 2.0) * 0.5 + 0.5;
    float band2 = sin(p.y * 2.1 + t.mid * 4.0 + t.fine) * 0.5 + 0.5;
    vec3 red = lin(vec3(0.60, 0.27, 0.18));
    vec3 ochre = lin(vec3(0.78, 0.55, 0.30));
    vec3 pale = lin(vec3(0.84, 0.70, 0.50));
    vec3 plum = lin(vec3(0.42, 0.29, 0.34));
    vec3 scrub = lin(vec3(0.46, 0.44, 0.24));
    vec3 rock = mix(red, ochre, smoothstep(0.3, 0.7, band));
    rock = mix(rock, pale, smoothstep(0.78, 0.96, band2) * 0.22);
    rock = mix(rock, plum, smoothstep(0.4, 0.85, t.big) * 0.6);
    #ifdef ROCK_LEDGES
    // weathered strata: every layer stands out as a rounded ledge with a shadowed lip under it. The profile is
    // continuous (no step for the screen-space bump to alias on) and fades with distance like the grain.
    float f = fract(p.y * 0.42 + t.mid * 1.4);
    #ifndef ROCK_LOW
    float ledge = smoothstep(0.0, 0.3, f) - smoothstep(0.7, 1.0, f);
    gRockHeight += w * t.steep * ledge * 0.3 * t.detail; // phones: colour only, the coarse bump would only add noise
    #endif
    rock *= mix(1.0, 0.8 + 0.2 * smoothstep(0.0, 0.18, f), t.steep * min(1.0, t.detail * 1.5));
    #endif
    vec3 soil = mix(pale * 0.85, scrub, smoothstep(0.35, 0.8, t.mid));
    soil = mix(soil, ochre * 0.75, smoothstep(0.55, 0.2, t.big) * 0.5);
    float rockMask = smoothstep(0.14, 0.4, t.slope + (t.mid - 0.5) * 0.25);
    return mix(soil, rock, rockMask);
  }

  // Valles: olive scrub and grass on the hills, ochre earth where it is steep, and on the flat floor a patchwork of
  // parcels (alfalfa, vineyards in rows, stubble, tobacco, ploughed earth) with hedges and acequias along the edges.
  vec3 vallesAlbedo(vec3 p, RockTerms t, float w, vec2 q, float rowsAA) {
    vec3 grass = lin(vec3(0.44, 0.5, 0.24));
    vec3 olive = lin(vec3(0.42, 0.42, 0.26));
    vec3 dry = lin(vec3(0.68, 0.6, 0.38));
    vec3 earth = lin(vec3(0.6, 0.45, 0.31));
    vec3 hill = mix(grass, olive, smoothstep(0.3, 0.75, t.mid));
    hill = mix(hill, dry, smoothstep(0.55, 0.2, t.big) * 0.55);
    vec3 rock = mix(earth, lin(vec3(0.56, 0.52, 0.44)), smoothstep(0.3, 0.7, t.mid));
    vec3 col = mix(hill, rock, smoothstep(0.32, 0.62, t.slope + (t.mid - 0.5) * 0.2));
    float farm = (1.0 - smoothstep(0.07, 0.18, t.slope)) * (1.0 - smoothstep(10.0, 14.0, p.y));
    if (farm > 0.01) {
      vec2 size = vec2(38.0, 24.0);
      vec2 cell = floor(q / size);
      vec2 f = fract(q / size);
      float kind = h21(cell + 11.0);
      float tone = h21(cell + 37.0);
      vec3 field;
      if (kind < 0.3) field = mix(lin(vec3(0.34, 0.5, 0.15)), lin(vec3(0.45, 0.58, 0.2)), tone); // alfalfa
      else if (kind < 0.58) {
        // vineyard: rows of green canopy over bare soil; where the rows shrink below a pixel, their average
        float r = abs(fract(q.x / 2.6) - 0.5) * 2.0;
        float canopy = 1.0 - smoothstep(0.42 - rowsAA, 0.42 + rowsAA, r);
        canopy = mix(canopy, 0.56, smoothstep(0.2, 0.5, rowsAA));
        field = mix(lin(vec3(0.52, 0.4, 0.29)), mix(lin(vec3(0.28, 0.4, 0.13)), lin(vec3(0.46, 0.47, 0.17)), tone), canopy);
        gRockHeight += w * farm * canopy * 0.35 * t.detail;
      }
      else if (kind < 0.76) field = mix(lin(vec3(0.72, 0.6, 0.31)), lin(vec3(0.8, 0.68, 0.4)), tone); // stubble, wheat
      else if (kind < 0.9) field = mix(lin(vec3(0.22, 0.38, 0.12)), lin(vec3(0.3, 0.45, 0.16)), tone); // tobacco
      else field = mix(lin(vec3(0.54, 0.41, 0.3)), lin(vec3(0.62, 0.48, 0.35)), tone); // ploughed
      field *= 0.88 + 0.22 * t.mid;
      vec2 e = min(f, 1.0 - f) * size;
      float edge = 1.0 - smoothstep(0.5, 1.6, min(e.x, e.y));
      field = mix(field, lin(vec3(0.2, 0.28, 0.13)), edge * 0.75);
      col = mix(col, field, farm);
    }
    return col;
  }

  // One bed of the quebrada's sandstone, by a random kind.
  vec3 bedColour(float k) {
    vec3 c = lin(vec3(0.55, 0.35, 0.28));                    // red
    c = mix(c, lin(vec3(0.64, 0.43, 0.31)), step(0.22, k));  // brick
    c = mix(c, lin(vec3(0.72, 0.58, 0.42)), step(0.4, k));   // ochre
    c = mix(c, lin(vec3(0.79, 0.74, 0.63)), step(0.56, k));  // cream
    c = mix(c, lin(vec3(0.55, 0.56, 0.49)), step(0.68, k));  // grey-green
    c = mix(c, lin(vec3(0.5, 0.37, 0.35)), step(0.8, k));    // purple
    c = mix(c, lin(vec3(0.5, 0.29, 0.23)), step(0.92, k));   // deep red
    return c;
  }

  // Quebrada: tilted beds of sandstone (they dip towards the north-east), weathered into ledges, over red sand.
  float quebradaBeds(vec3 p, RockTerms t) {
    float b = p.y * 0.42 + dot(p.xz, vec2(0.16, -0.11)) + t.big * 3.0 + t.mid * 0.7;
    return b + 0.3 * sin(b * 0.83 + 1.7); // beds of uneven thickness, as laid down
  }
  vec3 quebradaAlbedo(vec3 p, RockTerms t, float w, float b, float bedsAA) {
    float bed = floor(b);
    float f = fract(b);
    vec3 rock = mix(bedColour(h21(vec2(bed, 3.7))), bedColour(h21(vec2(bed + 1.0, 3.7))), smoothstep(0.9 - bedsAA, 1.0, f));
    // weathering evens the beds out: each one stained by its neighbours, dust and varnish over all of them
    rock = mix(lin(vec3(0.63, 0.47, 0.37)), rock, 0.72 + 0.2 * t.mid);
    // beds thinner than a few pixels (far away, or seen edge on): their average, so they never shimmer
    rock = mix(rock, lin(vec3(0.64, 0.48, 0.38)), smoothstep(0.18, 0.5, bedsAA));
    // fine laminations inside each bed (only where they are large enough to see) and grain
    rock *= 1.0 + 0.07 * sin(b * 17.0 + t.mid * 3.0) * min(1.0, t.detail * 1.4) * (1.0 - smoothstep(0.015, 0.05, bedsAA));
    rock *= 0.9 + 0.18 * t.mid;
    float ledge = smoothstep(0.0, 0.28, f) - smoothstep(0.72, 1.0, f);
    #ifndef ROCK_LOW
    gRockHeight += w * t.steep * ledge * 0.35 * t.detail;
    #endif
    rock *= mix(1.0, 0.76 + 0.24 * smoothstep(0.0, 0.2, f), t.steep * min(1.0, t.detail * 1.5));
    vec3 sand = mix(lin(vec3(0.7, 0.5, 0.37)), lin(vec3(0.6, 0.41, 0.31)), smoothstep(0.3, 0.8, t.mid));
    sand = mix(sand, lin(vec3(0.47, 0.44, 0.3)), smoothstep(0.62, 0.86, t.big) * 0.35); // scrub
    float rockMask = smoothstep(0.12, 0.36, t.slope + (t.mid - 0.5) * 0.25);
    return mix(sand, rock, rockMask);
  }

  // Albedo of the ground: the three places blended by zone (x valles, y quebrada, z nearness of the river).
  vec3 rockAlbedo(vec3 p, vec3 n, float detailIn, float viewDist, vec3 zone) {
    RockTerms t;
    t.detail = detailIn / (1.0 + viewDist * 0.012); // fine grain fades with distance instead of shimmering
    t.slope = 1.0 - clamp(n.y, 0.0, 1.0);
    t.steep = smoothstep(0.3, 0.7, t.slope);
    t.big = fbm3(p.xz * 0.012 + 3.0);
    #ifdef ROCK_LOW
    t.mid = vnWall(p, n, 0.09, t.steep);
    #else
    t.mid = vnWall(p, n, 0.09, t.steep) * 0.65 + vnWall(p, n, 0.21, t.steep) * 0.35;
    #endif
    t.fine = vnWall(p, n, 0.8, t.steep);
    gRockHeight = t.fine * t.detail;
    // derivatives first, outside every branch
    vec2 q = mat2(0.8660254, -0.5, 0.5, 0.8660254) * p.xz; // the parcels run 30° off the axes (see valley.ts)
    float rowsAA = fwidth(q.x / 2.6) * 1.5;
    float b = quebradaBeds(p, t);
    float bedsAA = min(0.5, fwidth(b) * 1.5);

    float wv = zone.x;
    float wq = zone.y;
    float wc = max(0.0, 1.0 - wv - wq);
    vec3 col = vec3(0.0);
    if (wc > 0.003) col += wc * cerrosAlbedo(p, t, wc);
    if (wv > 0.003) col += wv * vallesAlbedo(p, t, wv, q, rowsAA);
    if (wq > 0.003) col += wq * quebradaAlbedo(p, t, wq, b, bedsAA);
    col /= max(wc + (wv > 0.003 ? wv : 0.0) + (wq > 0.003 ? wq : 0.0), 1e-3);

    // the river's banks: green in the valles, gravel in the quebrada, wet and darker at the water's edge
    float wet = zone.z;
    if (wet > 0.003) {
      col = mix(col, lin(vec3(0.3, 0.42, 0.17)), smoothstep(0.15, 0.6, wet) * wv * 0.75);
      col = mix(col, lin(vec3(0.6, 0.57, 0.52)), smoothstep(0.45, 0.85, wet) * wq * 0.5);
      col *= 1.0 - 0.38 * smoothstep(0.7, 0.98, wet);
    }

    col *= 1.0 - t.detail * 0.25 + t.detail * 0.32 * t.fine;
    col *= 1.0 - 0.1 * smoothstep(0.55, 1.0, 1.0 - fbm3(p.xz * 0.35));
    #ifdef ROCK_CHISEL
    {
      // tool marks: parallel point-chisel grooves, each patch cut from its own direction; smooth, and only where
      // they are larger than a few pixels (detail fades with distance), so they never shimmer
      vec2 c = vec2(p.z, p.y * 1.1 + p.x * 0.5);
      vec2 cell = floor(c * 0.3);
      float a = h21(cell) * 3.1416;
      float groove = 0.5 + 0.5 * sin(dot(c, vec2(cos(a), sin(a))) * 7.0 + h21(cell + 7.0) * 6.28 + vn(c * 0.8) * 2.0);
      gRockHeight += groove * 0.22 * t.detail;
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

/**
 * A carved relief laid on a planar panel (the lion, `./lion-scene`): its detail normals, cavities and mask in a
 * texture (rg = normal along `u` / `v` of the panel, b = ambient occlusion, a = the carving), placed by the panel's
 * frame in world space.
 */
export interface CarveMap {
  map: Texture;
  /** World position of the texture's centre. */
  origin: Vector3;
  /** Unit vectors of the panel: right (texture u), up (texture v), out of the stone. */
  u: Vector3;
  v: Vector3;
  n: Vector3;
  /** World size of the texture along u and v. */
  size: [number, number];
}

export interface RockOptions {
  bump: number;
  detail?: number;
  /**
   * Which place's ground: 'vertex' = per-vertex `aZone` (the terrain), or fixed weights [valles, quebrada]
   * (everything else is cerros). Default: cerros.
   */
  zone?: 'vertex' | readonly [valley: number, quebrada: number];
  low?: boolean;
  /** Per-vertex `aAO` ambient occlusion. */
  ao?: boolean;
  /** Strata ledges on steep faces. */
  ledges?: boolean;
  /** Chisel marks (dressed stone). */
  chisel?: boolean;
  sweep?: SweepLight;
  carve?: CarveMap;
}

/** GLSL for a carved relief (`CarveMap`): weathered sandstone with desert varnish, dust and lichen. */
const CARVE_GLSL = /* glsl */ `
  uniform sampler2D uCarve;
  uniform vec3 uCarveOrigin;
  uniform vec3 uCarveU;
  uniform vec3 uCarveV;
  uniform vec3 uCarveN;
  uniform vec2 uCarveSize;
  vec4 gCarve;
  vec3 gCarveNormal;
  float gCarveIn;
  vec4 carveSample(vec3 p) {
    vec3 r = p - uCarveOrigin;
    vec2 uv = vec2(dot(r, uCarveU) / uCarveSize.x, dot(r, uCarveV) / uCarveSize.y) + 0.5;
    gCarveIn = step(0.0, uv.x) * step(0.0, uv.y) * step(uv.x, 1.0) * step(uv.y, 1.0);
    return mix(vec4(0.5, 0.5, 1.0, 0.0), texture2D(uCarve, clamp(uv, 0.0, 1.0)), gCarveIn);
  }
`;

/** Rock material whose albedo and bump come from `ROCK_GLSL` (terrain, canyon towers, cliff panel). */
export function createRockMaterial(options: RockOptions): MeshLambertMaterial {
  const material = new MeshLambertMaterial();
  const vertexZone = options.zone === 'vertex';
  const flags = {
    ROCK_ZONE: vertexZone,
    ROCK_LOW: options.low,
    ROCK_AO: options.ao,
    ROCK_LEDGES: options.ledges,
    ROCK_CHISEL: options.chisel,
    ROCK_SWEEP: !!options.sweep,
    ROCK_CARVE: !!options.carve,
  };
  material.defines = Object.fromEntries(Object.entries(flags).filter(([, on]) => on).map(([k]) => [k, '']));
  const fixed = Array.isArray(options.zone) ? options.zone : [0, 0];
  const carve = options.carve;
  const uniforms = {
    uBump: { value: options.bump },
    uDetail: { value: options.detail ?? 1 },
    uZone: { value: new Vector3(fixed[0], fixed[1], 0) },
    ...options.sweep,
    ...(carve && {
      uCarve: { value: carve.map },
      uCarveOrigin: { value: carve.origin },
      uCarveU: { value: carve.u },
      uCarveV: { value: carve.v },
      uCarveN: { value: carve.n },
      uCarveSize: { value: new Vector2(carve.size[0], carve.size[1]) },
    }),
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNrm;
        #ifdef ROCK_ZONE
        attribute vec3 aZone;
        varying vec3 vZone;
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
        #ifdef ROCK_ZONE
        vZone = aZone;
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
        #endif
        #ifdef ROCK_CARVE
        ${CARVE_GLSL}
        #endif`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        #ifdef ROCK_ZONE
        vec3 zone = vZone;
        #else
        vec3 zone = uZone;
        #endif
        diffuseColor.rgb = rockAlbedo(vWPos, normalize(vWNrm), uDetail, length(vViewPosition), zone);
        #ifdef ROCK_CARVE
        {
          gCarve = carveSample(vWPos);
          vec2 nxy = gCarve.rg * 2.0 - 1.0;
          gCarveNormal = normalize(uCarveU * nxy.x + uCarveV * nxy.y + uCarveN * sqrt(max(0.0, 1.0 - dot(nxy, nxy))));
          float head = gCarve.a;
          vec3 p = vWPos;
          // the carving is cut from one thick bed of pale salmon sandstone: fine laminations, iron mottling. Its raised
          // surfaces are freshly weathered (paler); the sunk panel round it has darkened with age and desert varnish,
          // so the figure stands off its ground as real reliefs do
          float lam = dot(p - uCarveOrigin, uCarveV) * 1.6 + vn(p.zy * 0.25) * 2.0;
          vec3 stone = mix(lin(vec3(0.78, 0.58, 0.45)), lin(vec3(0.72, 0.5, 0.38)), smoothstep(0.3, 0.8, vn(p.zy * 0.11 + 4.0)));
          stone *= 1.0 + 0.035 * sin(lam * 6.2832) + 0.06 * (vn(p.zy * 1.7) - 0.5);
          vec3 ground = mix(lin(vec3(0.55, 0.37, 0.28)), lin(vec3(0.47, 0.31, 0.25)), smoothstep(0.35, 0.75, vn(p.zy * 0.35 + 2.0)));
          // the dressed panel round it: the strata of the wall only faintly showing through its varnish
          diffuseColor.rgb = mix(diffuseColor.rgb, ground, gCarveIn * 0.72);
          diffuseColor.rgb = mix(diffuseColor.rgb, stone, head * 0.94);
          // dust settles on what faces up, the wind keeps the overhangs clean
          float up = gCarveNormal.y;
          diffuseColor.rgb = mix(diffuseColor.rgb, lin(vec3(0.8, 0.66, 0.5)), smoothstep(0.25, 0.85, up) * 0.45 * (0.6 + 0.4 * vn(p.zy * 0.6)));
          // desert varnish: dark streaks run down the stone from the top of the panel and from ledges
          float streak = smoothstep(0.55, 0.85, vn(vec2(dot(p - uCarveOrigin, uCarveU) * 0.9, dot(p - uCarveOrigin, uCarveV) * 0.05)));
          float fromTop = smoothstep(-4.0, 22.0, dot(p - uCarveOrigin, uCarveV));
          diffuseColor.rgb *= 1.0 - 0.42 * streak * fromTop * (1.0 - smoothstep(0.3, 0.8, up));
          // lichen: small grey-green and orange crusts, more where it is sheltered and faces up
          float lichen = smoothstep(0.78, 0.9, vn(p.zy * 0.9 + 9.0)) * smoothstep(0.62, 0.8, vn(p.zy * 0.13));
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(lin(vec3(0.55, 0.57, 0.47)), lin(vec3(0.72, 0.5, 0.24)), step(0.5, vn(p.zy * 0.4))), lichen * 0.6);
          // cavities: soot-dark recesses (the mouth, the eye, between the locks)
          diffuseColor.rgb *= mix(0.32, 1.0, gCarve.b);
        }
        #endif
        #ifdef ROCK_AO
        diffuseColor.rgb *= mix(vec3(0.6, 0.53, 0.58), vec3(1.0), vAO);
        #endif`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        #ifdef ROCK_CARVE
        normal = normalize(mix(normal, normalize((viewMatrix * vec4(gCarveNormal, 0.0)).xyz), gCarveIn));
        #endif
        normal = rockBump(-vViewPosition, normal, faceDirection, uBump);`,
      )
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

/** Lets the browser paint between chunks of the terrain build. */
const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function createTerrain(tier: Tier): Promise<Mesh> {
  const high = tier === 'high';
  const segments = segmentsFor(tier);
  const n = segments + 1;
  const cell = TERRAIN.size / segments;
  // one sample more on every side, so every vertex gets central differences for its normal
  const m = n + 2;
  const grid = new Float32Array(m * m);
  const positions = new Float32Array(n * n * 3);
  const normals = new Float32Array(n * n * 3);
  const heights = new Float32Array(n * n);
  const zone = new Float32Array(n * n * 3);
  const zones: Zones = { city: 0, valley: 0, quebrada: 0, camp: 0 };

  // heights (in chunks of rows, so the page keeps painting) and the places each vertex belongs to
  for (let j = 0; j < m; j++) {
    for (let i = 0; i < m; i++) grid[j * m + i] = heightAt(TERRAIN.x0 + (i - 1) * cell, TERRAIN.z0 + (j - 1) * cell);
    if (j % 48 === 47) await yieldToBrowser();
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = TERRAIN.x0 + i * cell;
      const z = TERRAIN.z0 + j * cell;
      const k = j * n + i;
      const g = (j + 1) * m + i + 1;
      const h = grid[g];
      heights[k] = h;
      positions.set([x, h, z], k * 3);
      // central differences of the height function: smoother than face normals
      const dx = grid[g + 1] - grid[g - 1];
      const dz = grid[g + m] - grid[g - m];
      const inv = 1 / Math.hypot(dx, 2 * cell, dz);
      normals.set([-dx * inv, 2 * cell * inv, -dz * inv], k * 3);
      zonesAt(x, z, zones);
      const wet = 1 - smoothstep(RIVER_WIDTH - 1, RIVER_WIDTH + 12, river(x, z).dist);
      zone.set([zones.valley, zones.quebrada, wet], k * 3);
    }
    if (j % 64 === 63) await yieldToBrowser();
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
  geometry.setAttribute('aZone', new BufferAttribute(zone, 3));
  geometry.setAttribute('aAO', new BufferAttribute(gridOcclusion(heights, n, n, cell, high ? [1, 2, 4] : [1, 2]), 1));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();

  const mesh = new Mesh(geometry, createRockMaterial({ bump: high ? 4 : 3, low: !high, ao: true, ledges: true, zone: 'vertex' }));
  mesh.receiveShadow = high;
  mesh.castShadow = high;
  return mesh;
}
