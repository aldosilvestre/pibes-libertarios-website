/**
 * Life on the ground: cardón cacti (the icon of the Salta hills) and dry scrub, scattered with a seeded
 * generator on gentle, low ground away from the stops. Each kind is one InstancedMesh (one draw call).
 */
import { Color, CylinderGeometry, Group, IcosahedronGeometry, InstancedMesh, MeshLambertMaterial, Object3D, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CAMP, CLIFF, SUMMIT, heightAt } from './field';
import { createRandom } from './noise';
import type { Tier } from './runtime';

/** Ribbed cylinder: the flutes along a cardón's trunk. */
function ribbed(radiusTop: number, radiusBottom: number, height: number, ribs = 9): BufferGeometry {
  const geometry = new CylinderGeometry(radiusTop, radiusBottom, height, 14, 3);
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const k = 1 + 0.09 * Math.cos(Math.atan2(z, x) * ribs);
    p.setX(i, x * k);
    p.setZ(i, z * k);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function cactusGeometry(): BufferGeometry {
  const parts = [ribbed(0.2, 0.26, 4.2).translate(0, 2.1, 0)];
  // two arms: out horizontally from the trunk, then up
  for (const [side, height, rise] of [[1, 1.7, 1.5], [-1, 2.5, 1.1]] as const) {
    parts.push(ribbed(0.13, 0.13, 0.9, 7).rotateZ(Math.PI / 2).translate(side * 0.55, height, 0));
    parts.push(ribbed(0.12, 0.13, rise, 7).translate(side * 1.0, height + rise / 2, 0));
  }
  return mergeGeometries(parts)!;
}

export function createScatter(tier: Tier): Group {
  const high = tier === 'high';
  const group = new Group();
  const random = createRandom(13);
  const dummy = new Object3D();
  const color = new Color();

  const cactusCount = high ? 240 : 90;
  const scrubCount = high ? 800 : 240;
  const cacti = new InstancedMesh(cactusGeometry(), new MeshLambertMaterial({ color: 0xffffff }), cactusCount);
  const scrub = new InstancedMesh(new IcosahedronGeometry(0.55, 1).scale(1, 0.62, 1), new MeshLambertMaterial({ color: 0xffffff }), scrubCount);

  /** Random spot on gentle, low ground that keeps clear of the places the camera lingers. */
  const spot = (maxHeight: number): { x: number; y: number; z: number } => {
    for (let tries = 0; tries < 40; tries++) {
      const x = -300 + random() * 380;
      const z = -340 + random() * 420;
      const y = heightAt(x, z);
      const slope = Math.hypot(heightAt(x + 2, z) - y, heightAt(x, z + 2) - y) / 2;
      const nearSummit = Math.hypot(x - SUMMIT.x, z - SUMMIT.z) < 22;
      const nearCamp = Math.hypot(x - CAMP.x, z - CAMP.z) < 7;
      const nearCliff = Math.hypot((x - CLIFF.x - 12) * 0.8, z - CLIFF.z) < 38;
      if (y < maxHeight && slope < 0.5 && !nearSummit && !nearCamp && !nearCliff) return { x, y, z };
    }
    return { x: 0, y: -50, z: 0 }; // hidden below the terrain
  };

  for (let i = 0; i < cactusCount; i++) {
    const { x, y, z } = spot(30);
    dummy.position.set(x, y - 0.15, z);
    dummy.rotation.set((random() - 0.5) * 0.12, random() * Math.PI * 2, (random() - 0.5) * 0.12);
    dummy.scale.setScalar(0.7 + random() * 0.9);
    dummy.updateMatrix();
    cacti.setMatrixAt(i, dummy.matrix);
    cacti.setColorAt(i, color.setHSL(0.22 + random() * 0.05, 0.28 + random() * 0.12, 0.26 + random() * 0.1));
  }
  for (let i = 0; i < scrubCount; i++) {
    const { x, y, z } = spot(44);
    dummy.position.set(x, y - 0.1, z);
    dummy.rotation.set(0, random() * Math.PI * 2, 0);
    dummy.scale.set(0.6 + random() * 1.3, 0.6 + random() * 1.1, 0.6 + random() * 1.3);
    dummy.updateMatrix();
    scrub.setMatrixAt(i, dummy.matrix);
    scrub.setColorAt(i, color.setHSL(0.14 + random() * 0.08, 0.35 + random() * 0.2, 0.22 + random() * 0.14));
  }
  cacti.castShadow = high;
  scrub.castShadow = false;
  group.add(cacti, scrub);
  return group;
}
