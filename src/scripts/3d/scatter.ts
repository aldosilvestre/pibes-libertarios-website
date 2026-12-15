/**
 * Life on the ground: cardón cacti (the icon of the Salta hills) and dry scrub, scattered with a seeded
 * generator on gentle, low ground away from the stops. Each kind is one InstancedMesh (one draw call).
 *
 * Cardones: a thick fluted trunk with a rounded, woolly crown and candelabra arms that leave the trunk, elbow and
 * grow upwards; the flutes are real geometry (12 ribs on the high tier). Spines are far too fine to model at this
 * distance, so the shader paints the woolly areoles along the rib crests and adds the golden halo spines make when
 * the low sun is behind them. Scrub: clumps of a few lumps with darker insides and sun-bleached tips.
 * Budget: a crest and a groove per rib (≈ 600 triangles a cardón on the high tier, ≈ 350 on the low one), low-poly
 * scrub lumps. Tier 'low': one cactus shape with 8 ribs and fewer rings, Lambert shading.
 */
import {
  BufferAttribute,
  Color,
  CubicBezierCurve3,
  type Curve,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  LineCurve3,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Object3D,
  TubeGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { CAMP, CLIFF, cityWeight, heightAt, river, RIVER_WIDTH, zonesAt, type Zones } from './field';
import { SCENE_PARS, sceneUniforms } from './moments/shared';
import { createNoise, createRandom } from './noise';
import type { Tier } from './runtime';

interface Detail {
  ribs: number;
  perRib: number;
  rows: number;
}

/**
 * Fluted branch along `curve`: the radius `radius(t)` is modulated by `ribs` rounded crests with narrow grooves and
 * closes in a dome at the end. `aRib` = (crest −1..1, nearness to the tip 0..1) for the shader.
 */
function ribbedBranch(curve: Curve<Vector3>, radius: (t: number) => number, detail: Detail): BufferGeometry {
  const radial = detail.ribs * detail.perRib;
  const tube = new TubeGeometry(curve, detail.rows, 1, radial, false);
  const position = tube.attributes.position;
  const rib = new Float32Array(position.count * 2);
  const centre = new Vector3();
  const p = new Vector3();
  const previous = new Vector3();
  for (let i = 0; i <= detail.rows; i++) {
    const t = i / detail.rows;
    curve.getPointAt(t, centre);
    // blunt, rounded crown: the last ring closes a short way past the one before it, not a full step away
    if (i === detail.rows) centre.lerp(curve.getPointAt((i - 1) / detail.rows, previous), 0.55);
    const r = radius(t) * (i === detail.rows ? 0 : i === detail.rows - 1 ? 0.84 : 1);
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j;
      const crest = Math.cos((j / radial) * Math.PI * 2 * detail.ribs);
      const flute = 1 + 0.12 * (2 * (0.5 + 0.5 * crest) ** 0.6 - 1);
      p.fromBufferAttribute(position, k).sub(centre).multiplyScalar(r * flute).add(centre);
      position.setXYZ(k, p.x, p.y, p.z);
      rib[k * 2] = crest;
      rib[k * 2 + 1] = Math.max(0, (t - 0.8) / 0.2);
    }
  }
  tube.computeVertexNormals();
  tube.setAttribute('aRib', new BufferAttribute(rib, 2));
  return tube;
}

/** One cardón: trunk plus arms given as [azimuth, height of the branch, rise, reach]. */
function cactusGeometry(trunk: number, arms: ReadonlyArray<readonly [number, number, number, number]>, detail: Detail): BufferGeometry {
  const R = 0.3;
  const parts = [ribbedBranch(new LineCurve3(new Vector3(0, -0.4, 0), new Vector3(0, trunk, 0)), (t) => R * (1.06 - 0.12 * t), detail)];
  for (const [azimuth, h, rise, reach] of arms) {
    const dir = new Vector3(Math.cos(azimuth), 0, Math.sin(azimuth));
    const curve = new CubicBezierCurve3(
      dir.clone().multiplyScalar(0.12).setY(h),
      dir.clone().multiplyScalar(reach * 0.85).setY(h - 0.12),
      dir.clone().multiplyScalar(reach).setY(h + 0.35),
      dir.clone().multiplyScalar(reach).setY(h + rise),
    );
    parts.push(ribbedBranch(curve, (t) => R * 0.72 * (1 - 0.1 * t), { ...detail, ribs: detail.ribs - 2, rows: Math.max(4, detail.rows - 2) }));
  }
  const geometry = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  return geometry;
}

/** Woolly areoles on the rib crests, dark grooves, a pale crown of young spines and the back-lit spine halo. */
function cactusMaterial(high: boolean): Material {
  const material = high ? new MeshStandardMaterial({ color: 0xffffff, roughness: 0.62 }) : new MeshLambertMaterial({ color: 0xffffff });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sceneUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aRib;\nvarying vec2 vRib;\nvarying float vY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRib = aRib;\nvY = position.y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${SCENE_PARS}\nvarying vec2 vRib;\nvarying float vY;`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float crest = smoothstep(0.6, 0.98, vRib.x);
          float groove = smoothstep(-0.2, -0.95, vRib.x);
          diffuseColor.rgb *= 1.0 - 0.4 * groove;
          float areole = smoothstep(0.3, 0.04, abs(fract(vY * 5.0) - 0.5));
          vec3 wool = vec3(0.55, 0.5, 0.38);
          diffuseColor.rgb = mix(diffuseColor.rgb, wool, crest * areole * 0.8);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.42, 0.26), smoothstep(0.2, 1.0, vRib.y) * 0.65);
        }`,
      )
      .replace(
        '#include <opaque_fragment>',
        `{
          vec3 V = normalize(vViewPosition);
          float rim = pow(1.0 - clamp(dot(normal, V), 0.0, 1.0), 2.5);
          float back = clamp(-dot(V, uSunView), 0.0, 1.0);
          outgoingLight += vec3(1.0, 0.8, 0.48) * rim * (uSkyColor * 0.1 + uSunColor * 0.045 * back);
        }
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => `cardon:${high ? 'pbr' : 'lambert'}`;
  return material;
}

/** A scrub clump: a few noisy lumps, darker inside and underneath, lighter at the sunny tips (vertex colours). */
function scrubGeometry(lumps: number, detail: number, seed: number): BufferGeometry {
  const random = createRandom(seed);
  const noise = createNoise(seed);
  const parts: BufferGeometry[] = [];
  for (let l = 0; l < lumps; l++) {
    const r = 0.38 + random() * 0.24;
    // shared vertices: smooth normals make soft foliage, not faceted rocks
    const g = mergeVertices(new IcosahedronGeometry(r, detail).deleteAttribute('normal').deleteAttribute('uv'));
    const ox = (random() - 0.5) * 0.55;
    const oz = (random() - 0.5) * 0.55;
    const position = g.attributes.position;
    const colors = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      const k = 1 + 0.28 * noise(x * 4 + l * 7, z * 4 + y * 3);
      position.setXYZ(i, x * k + ox, y * k * 0.7 + r * 0.45, z * k + oz);
      const light = 0.55 + 0.45 * Math.max(0, y / r) + 0.1 * noise(x * 9, z * 9);
      colors.set([light, light * 0.97, light * 0.86], i * 3);
    }
    g.setAttribute('color', new BufferAttribute(colors, 3));
    g.computeVertexNormals();
    parts.push(g);
  }
  const geometry = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  return geometry;
}

/** `pause` hands the main thread back between the steps of the build (geometry, cardones, scrub). */
export async function createScatter(tier: Tier, pause: () => Promise<void> | void = () => {}): Promise<Group> {
  const high = tier === 'high';
  const group = new Group();
  const random = createRandom(13);
  const dummy = new Object3D();
  const color = new Color();

  // a crest and a groove per rib: the flutes read through the normals at a fraction of the triangles
  const detail: Detail = high ? { ribs: 10, perRib: 2, rows: 7 } : { ribs: 8, perRib: 2, rows: 5 };
  const shapes = high
    ? [
        cactusGeometry(5.4, [[0.3, 1.9, 2.0, 0.95], [3.4, 2.7, 1.5, 0.85]], detail),
        cactusGeometry(6.2, [[0.9, 2.2, 2.3, 1.0], [3.1, 3.0, 1.7, 0.9], [4.9, 2.6, 1.9, 0.85]], detail),
      ]
    : [cactusGeometry(5.4, [[0.3, 1.9, 2.0, 0.95], [3.4, 2.7, 1.5, 0.85]], detail)];
  const cactusCount = high ? 240 : 90;
  const cactusMat = cactusMaterial(high);
  const cacti = shapes.map((shape) => new InstancedMesh(shape, cactusMat, Math.round(cactusCount / shapes.length)));
  const scrubCount = high ? 640 : 240;
  const scrub = new InstancedMesh(scrubGeometry(2, high ? 1 : 0, 17), new MeshLambertMaterial({ color: 0xffffff, vertexColors: true }), scrubCount);

  await pause();
  const zones: Zones = { city: 0, valley: 0, quebrada: 0, camp: 0 };
  /**
   * Random spot on gentle, low ground that keeps clear of the places the camera lingers, the river and the valles'
   * fields (the flat floor there is farmland). `valley` = the spot's share of the valles (for the scrub's colour).
   */
  const spot = (maxHeight: number): { x: number; y: number; z: number; valley: number } => {
    for (let tries = 0; tries < 40; tries++) {
      const x = -300 + random() * 380;
      const z = -340 + random() * 420;
      const y = heightAt(x, z);
      const slope = Math.hypot(heightAt(x + 2, z) - y, heightAt(x, z + 2) - y) / 2;
      const inCity = cityWeight(x, z) > 0.02; // the paved square and the painted city round it
      const nearCamp = Math.hypot(x - CAMP.x, z - CAMP.z) < 7;
      const nearCliff = x > CLIFF.x - 40 && x < CLIFF.x + 30 && Math.abs(z - CLIFF.z) < 34; // the carving and its view
      if (y >= maxHeight || slope >= 0.5 || inCity || nearCamp || nearCliff) continue;
      if (river(x, z).dist < RIVER_WIDTH + 3) continue;
      zonesAt(x, z, zones);
      if (zones.valley > 0.5 && y < 11 && slope < 0.18) continue; // fields
      return { x, y, z, valley: zones.valley };
    }
    return { x: 0, y: -50, z: 0, valley: 0 }; // hidden below the terrain
  };

  for (const mesh of cacti) {
    for (let i = 0; i < mesh.count; i++) {
      let { x, y, z, valley } = spot(30);
      // cardones belong to the dry hills and the quebrada: few in the green valles
      for (let again = 0; again < 3 && valley > 0.6 && random() < 0.75; again++) ({ x, y, z, valley } = spot(30));
      dummy.position.set(x, y - 0.15, z);
      dummy.rotation.set((random() - 0.5) * 0.1, random() * Math.PI * 2, (random() - 0.5) * 0.1);
      dummy.scale.setScalar(0.7 + random() * 0.9);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, color.setHSL(0.2 + random() * 0.06, 0.26 + random() * 0.12, 0.25 + random() * 0.1));
    }
    mesh.castShadow = high;
    group.add(mesh);
    await pause();
  }
  for (let i = 0; i < scrubCount; i++) {
    if (i % 160 === 159) await pause();
    const { x, y, z, valley } = spot(44);
    dummy.position.set(x, y - 0.1, z);
    dummy.rotation.set(0, random() * Math.PI * 2, 0);
    dummy.scale.set(0.6 + random() * 1.3, 0.6 + random() * 1.1, 0.6 + random() * 1.3);
    dummy.updateMatrix();
    scrub.setMatrixAt(i, dummy.matrix);
    // dry olive scrub; greener in the valles
    scrub.setColorAt(i, color.setHSL(0.15 + random() * 0.1 + valley * 0.06, 0.3 + random() * 0.2, 0.2 + random() * 0.12));
  }
  scrub.castShadow = false;
  group.add(scrub);
  return group;
}
