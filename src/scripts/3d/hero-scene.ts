/**
 * Hero stop: the giant Gadsden serpent coiled on the rocky crown of the summit.
 *
 *  - body = one tube swept along a spline (coil that spirals up, S-shaped neck ready to strike, thin tail),
 *    with a radius profile, a dorsal "up" frame and UVs that keep the scales square at any thickness
 *  - skin = canvas texture (brand yellow, cream belly, dark dorsal diamonds, scale shading) + scale bump map
 *  - head, eyes, forked tongue and a rattle are separate meshes; the neck, tongue and rattle move in `update`
 *  - the coil is built from the ground height of the summit crown (`summitHeight`) so it really rests on the rock
 *  - tier 'low' (phones): fewer rings and radial segments, smaller textures, no shadows
 */
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  SphereGeometry,
  SRGBColorSpace,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three';
import { CROWN_RADIUS, SUMMIT, summitHeight } from './field';
import { lerp, smoothstep } from './noise';
import { createRockMaterial } from './terrain';
import type { Tier } from './runtime';

export interface StopObject {
  group: Group;
  update(time: number, reduced: boolean): void;
}

/** Detailed patch of the summit (the coarse terrain cannot resolve the crown the serpent rests on). */
function createSummit(tier: Tier): Mesh {
  const cell = tier === 'high' ? 0.4 : 0.8;
  const n = Math.round((CROWN_RADIUS * 2) / cell) + 1;
  const positions = new Float32Array(n * n * 3);
  const normals = new Float32Array(n * n * 3);
  const eps = cell;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = SUMMIT.x - CROWN_RADIUS + i * cell;
      const z = SUMMIT.z - CROWN_RADIUS + j * cell;
      const d = Math.hypot(x - SUMMIT.x, z - SUMMIT.z);
      const k = (j * n + i) * 3;
      // the rim sinks a little below the coarse terrain so the two surfaces never cross visibly
      positions.set([x, summitHeight(x, z) - 0.35 * smoothstep(CROWN_RADIUS - 4, CROWN_RADIUS, d), z], k);
      const dx = summitHeight(x + eps, z) - summitHeight(x - eps, z);
      const dz = summitHeight(x, z + eps) - summitHeight(x, z - eps);
      const inv = 1 / Math.hypot(dx, 2 * eps, dz);
      normals.set([-dx * inv, 2 * eps * inv, -dz * inv], k);
    }
  }
  const index = new Uint32Array((n - 1) * (n - 1) * 6);
  let o = 0;
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      index.set([a, a + n, a + 1, a + 1, a + n, a + n + 1], o);
      o += 6;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  const material = createRockMaterial({ bump: 12, low: tier !== 'high' });
  material.polygonOffset = true;
  material.polygonOffsetFactor = -2;
  material.polygonOffsetUnits = -2;
  const mesh = new Mesh(geometry, material);
  mesh.castShadow = tier === 'high';
  mesh.receiveShadow = tier === 'high';
  return mesh;
}

const COLS = 24; // scales across the circumference
const ROWS = 12; // scale rows per texture tile

/** Brand-yellow rattlesnake skin and its bump map: both tile along the body. */
function createSkin(tier: Tier): { map: CanvasTexture; bump: CanvasTexture } {
  const W = tier === 'high' ? 576 : 384;
  const H = (W * 5) / 8;
  const cw = W / COLS;
  const ch = H / ROWS;

  const scaleShape = (g: CanvasRenderingContext2D, x: number, y: number) => {
    g.beginPath();
    g.moveTo(x, y - ch * 0.6);
    g.bezierCurveTo(x + cw * 0.66, y - ch * 0.25, x + cw * 0.5, y + ch * 0.35, x, y + ch * 0.6);
    g.bezierCurveTo(x - cw * 0.5, y + ch * 0.35, x - cw * 0.66, y - ch * 0.25, x, y - ch * 0.6);
    g.closePath();
  };
  const eachScale = (fn: (x: number, y: number) => void) => {
    for (let r = 0; r < ROWS; r++)
      for (let c = -1; c <= COLS; c++)
        for (const wrap of [-H, 0, H]) fn((c + (r % 2) * 0.5 + 0.5) * cw, (r + 0.5) * ch + wrap);
  };

  const color = document.createElement('canvas');
  color.width = W;
  color.height = H;
  const g = color.getContext('2d')!;
  g.fillStyle = '#f0c819';
  g.fillRect(0, 0, W, H);
  // belly (u near 0 / 1): pale cream with a soft edge
  const belly = g.createLinearGradient(0, 0, W, 0);
  for (const [stop, a] of [[0, 1], [0.1, 1], [0.17, 0], [0.83, 0], [0.9, 1], [1, 1]] as const) belly.addColorStop(stop, `rgba(244, 232, 176, ${a})`);
  g.fillStyle = belly;
  g.fillRect(0, 0, W, H);
  // dorsal diamonds (u = 0.5): dark core, cream outline; repeated twice per tile
  for (const cy of [H * 0.25, H * 0.75]) {
    const diamond = (sx: number, sy: number) => {
      g.beginPath();
      g.moveTo(W * 0.5, cy - sy);
      g.bezierCurveTo(W * 0.5 + sx, cy - sy * 0.4, W * 0.5 + sx, cy + sy * 0.4, W * 0.5, cy + sy);
      g.bezierCurveTo(W * 0.5 - sx, cy + sy * 0.4, W * 0.5 - sx, cy - sy * 0.4, W * 0.5, cy - sy);
      g.closePath();
    };
    diamond(W * 0.2, H * 0.27);
    g.fillStyle = '#f5e9a0';
    g.fill();
    diamond(W * 0.16, H * 0.22);
    g.fillStyle = '#35200a';
    g.fill();
    // flank spots between the diamonds
    for (const side of [-1, 1]) {
      g.beginPath();
      g.ellipse(W * 0.5 + side * W * 0.27, cy + H * 0.25 * (cy < H / 2 ? 1 : -1), W * 0.035, H * 0.05, 0, 0, Math.PI * 2);
      g.fillStyle = 'rgba(60, 36, 8, .75)';
      g.fill();
    }
  }
  // scale shading on top: bright centre, dark edge, thin outline
  eachScale((x, y) => {
    scaleShape(g, x, y);
    const fill = g.createRadialGradient(x - cw * 0.08, y - ch * 0.18, 0, x, y, ch * 0.62);
    fill.addColorStop(0, 'rgba(255, 252, 220, .34)');
    fill.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
    fill.addColorStop(1, 'rgba(40, 22, 0, .5)');
    g.fillStyle = fill;
    g.fill();
    g.strokeStyle = 'rgba(40, 24, 0, .5)';
    g.lineWidth = Math.max(1, cw * 0.05);
    g.stroke();
  });

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = W;
  bumpCanvas.height = H;
  const b = bumpCanvas.getContext('2d')!;
  b.fillStyle = '#000';
  b.fillRect(0, 0, W, H);
  eachScale((x, y) => {
    scaleShape(b, x, y);
    const fill = b.createRadialGradient(x, y - ch * 0.05, 0, x, y, ch * 0.6);
    fill.addColorStop(0, '#fff');
    fill.addColorStop(1, '#1a1a1a');
    b.fillStyle = fill;
    b.fill();
  });

  const make = (canvas: HTMLCanvasElement, srgb: boolean) => {
    const texture = new CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.anisotropy = tier === 'high' ? 8 : 2;
    if (srgb) texture.colorSpace = SRGBColorSpace;
    return texture;
  };
  return { map: make(color, true), bump: make(bumpCanvas, false) };
}

interface Ring {
  point: Vector3;
  tangent: Vector3;
  normal: Vector3;
  binormal: Vector3;
  radius: number;
  v: number;
}

/** Radius along the body (0 = tail tip, 1 = base of the head). */
function bodyRadius(s: number): number {
  const thick = 0.1 + 0.46 * smoothstep(0, 0.3, s) ** 0.8;
  return thick * (1 - 0.34 * smoothstep(0.86, 0.99, s));
}

/** Swept tube along `curve` between sample indices [from, to], relative to `origin`. */
function buildTube(rings: Ring[], from: number, to: number, radial: number, origin: Vector3): BufferGeometry {
  const count = to - from + 1;
  const positions = new Float32Array(count * (radial + 1) * 3);
  const normals = new Float32Array(positions.length);
  const uvs = new Float32Array(count * (radial + 1) * 2);
  const vOffset = rings[from].v;
  for (let i = 0; i < count; i++) {
    const ring = rings[from + i];
    for (let j = 0; j <= radial; j++) {
      const angle = (j / radial - 0.5) * Math.PI * 2; // dorsal side at u = 0.5
      const nx = Math.cos(angle);
      const ny = Math.sin(angle);
      const o = (i * (radial + 1) + j) * 3;
      for (let k = 0; k < 3; k++) {
        const dir = ring.normal.getComponent(k) * nx + ring.binormal.getComponent(k) * ny;
        normals[o + k] = dir;
        positions[o + k] = ring.point.getComponent(k) - origin.getComponent(k) + dir * ring.radius;
      }
      uvs.set([j / radial, ring.v - vOffset], (i * (radial + 1) + j) * 2);
    }
  }
  const index: number[] = [];
  for (let i = 0; i < count - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const b = a + radial + 1;
      index.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  return geometry;
}

/** Azimuth (radians, in the x / z plane) the serpent faces: towards the hero camera, a little off-axis. */
const HEADING = Math.atan2(0.43, -0.9) + 0.8;

/** Spline through the coil (spiralling up the summit), neck and tail, in coordinates relative to the summit. */
function bodyCurve(): { curve: CatmullRomCurve3; neckStart: Vector3 } {
  const points: Vector3[] = [];
  const stepsPerTurn = 20;
  const turns = 2.5;
  const dir = -1; // winding direction
  const theta0 = HEADING - Math.PI; // the coil ends facing the camera
  const r0 = 3.7;
  const r1 = 2.2;
  const pitch = 1.04;
  const lift = 0.52;
  // Tail: tip raised, coming down to the first loop.
  for (const [dTheta, r, above] of [[-0.62, 5.4, 1.9], [-0.38, 4.8, 1.05], [-0.18, 4.2, 0.7]] as const) {
    const a = theta0 + dir * dTheta;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    points.push(new Vector3(x, summitHeight(SUMMIT.x + x, SUMMIT.z + z) + above, z));
  }
  for (let k = 0; k <= turns * stepsPerTurn; k++) {
    const turn = k / stepsPerTurn;
    const a = theta0 + dir * turn * Math.PI * 2;
    const r = lerp(r0, r1, (turn / turns) ** 0.9);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    points.push(new Vector3(x, summitHeight(SUMMIT.x + x, SUMMIT.z + z) + lift + pitch * turn, z));
  }
  const coilEnd = points[points.length - 1].clone();

  // Neck: up out of the last loop, then an S that ends facing the viewer, head tipped down.
  const f = new Vector3(Math.cos(HEADING), 0, Math.sin(HEADING));
  const y = coilEnd.y;
  const neck = [
    new Vector3(coilEnd.x * 0.62, y + 0.9, coilEnd.z * 0.62),
    new Vector3(coilEnd.x * 0.3, y + 2.3, coilEnd.z * 0.3),
    new Vector3(-f.x * 0.75, y + 3.5, -f.z * 0.75),
    new Vector3(f.x * 0.1, y + 4.7, f.z * 0.1),
    new Vector3(f.x * 1.7, y + 5.2, f.z * 1.7),
    new Vector3(f.x * 3.1, y + 4.7, f.z * 3.1),
  ];
  points.push(...neck);
  return { curve: new CatmullRomCurve3(points, false, 'centripetal'), neckStart: coilEnd };
}

function createHead(material: MeshStandardMaterial, tier: Tier): Group {
  const head = new Group();
  const geometry = new SphereGeometry(1, tier === 'high' ? 32 : 18, tier === 'high' ? 22 : 12);
  const p = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    let y = p.getY(i);
    const z = p.getZ(i);
    const width = 0.5 * (0.5 + 0.5 * smoothstep(0.95, -0.25, z));
    const tall = 0.32 * (0.72 + 0.28 * smoothstep(1, -0.4, z));
    y *= y > 0 ? 0.82 : 0.7;
    p.setXYZ(i, x * width, y * tall, z * 0.85);
    uv.setXY(i, 0.14 + (x * width + 0.5) * 0.22, z * 0.85 * 0.64 + 0.3);
  }
  geometry.computeVertexNormals();
  const skull = new Mesh(geometry, material);
  head.add(skull);

  // Eyes: amber with a vertical slit pupil.
  const eyeMaterial = new MeshStandardMaterial({ color: 0xf2a516, roughness: 0.25, emissive: 0x6b3a00, emissiveIntensity: 0.6 });
  const slitMaterial = new MeshBasicMaterial({ color: 0x050403 });
  const eyeGeometry = new SphereGeometry(0.095, 14, 10);
  const slitGeometry = new SphereGeometry(0.05, 10, 8);
  for (const side of [-1, 1]) {
    const eye = new Mesh(eyeGeometry, eyeMaterial);
    eye.position.set(side * 0.3, 0.1, 0.34);
    const slit = new Mesh(slitGeometry, slitMaterial);
    slit.scale.set(0.3, 1.6, 0.5);
    slit.position.set(side * 0.37, 0.1, 0.4);
    head.add(eye, slit);
  }
  // Mouth line along the jaw.
  const mouthMaterial = new MeshBasicMaterial({ color: 0x2a1604 });
  for (const side of [-1, 1]) {
    const line = new CatmullRomCurve3([
      new Vector3(side * 0.04, -0.07, 0.8),
      new Vector3(side * 0.2, -0.09, 0.45),
      new Vector3(side * 0.36, -0.05, 0),
      new Vector3(side * 0.42, -0.02, -0.4),
    ]);
    head.add(new Mesh(new TubeGeometry(line, 14, 0.018, 5), mouthMaterial));
  }
  return head;
}

function createTongue(): Group {
  const tongue = new Group();
  const material = new MeshStandardMaterial({ color: 0xc4141f, roughness: 0.5, emissive: 0x5a0508 });
  const stem = new Mesh(new CylinderGeometry(0.018, 0.018, 0.34, 6).rotateX(Math.PI / 2).translate(0, 0, 0.17), material);
  tongue.add(stem);
  for (const side of [-1, 1]) {
    const fork = new Mesh(new CylinderGeometry(0.012, 0.004, 0.2, 5).rotateX(Math.PI / 2).translate(0, 0, 0.1), material);
    fork.position.z = 0.33;
    fork.rotation.y = side * 0.4;
    tongue.add(fork);
  }
  return tongue;
}

function createRattle(): Group {
  const rattle = new Group();
  const material = new MeshStandardMaterial({ color: 0xe6d6a8, roughness: 0.5 });
  const profile = [new Vector2(0.02, 0), new Vector2(0.12, 0.04), new Vector2(0.14, 0.16), new Vector2(0.1, 0.27), new Vector2(0.04, 0.3)];
  const bead = new LatheGeometry(profile, 14);
  for (let i = 0; i < 7; i++) {
    const segment = new Mesh(bead, material);
    const s = 0.7 + 0.5 * Math.sin((i / 6) * Math.PI);
    segment.scale.set(s, 1, s);
    segment.position.y = i * 0.21;
    rattle.add(segment);
  }
  return rattle;
}

export function createSerpentStop(tier: Tier): StopObject & { summit: Mesh } {
  const high = tier === 'high';
  const group = new Group();
  const summit = createSummit(tier);

  const { curve, neckStart } = bodyCurve();
  const samples = high ? 560 : 260;
  const radial = high ? 16 : 9;
  curve.arcLengthDivisions = samples;
  const total = curve.getLength();
  const rings: Ring[] = [];
  const worldUp = new Vector3(0, 1, 0);
  let previousNormal = new Vector3(0, 1, 0);
  let v = 0;
  for (let i = 0; i <= samples; i++) {
    const s = i / samples;
    const point = curve.getPointAt(s);
    const tangent = curve.getTangentAt(s);
    // dorsal "up" frame: world up where the body is roughly horizontal, carried over where it climbs
    const normal = Math.abs(tangent.dot(worldUp)) < 0.9 ? worldUp.clone().addScaledVector(tangent, -tangent.dot(worldUp)) : previousNormal.clone().addScaledVector(tangent, -tangent.dot(previousNormal));
    normal.normalize();
    previousNormal = normal;
    const radius = bodyRadius(s);
    if (i > 0) v += ((total / samples) * COLS) / (ROWS * 1.25 * Math.PI * 2 * (radius + rings[i - 1].radius) * 0.5);
    rings.push({ point, tangent, normal, binormal: new Vector3().crossVectors(tangent, normal), radius, v });
  }
  // Split at the end of the coil: the neck pivots there.
  let split = 0;
  let best = Infinity;
  rings.forEach((r, i) => {
    const d = r.point.distanceTo(neckStart);
    if (d < best) {
      best = d;
      split = i;
    }
  });

  const skin = createSkin(tier);
  // emissive = the skin colour at low strength: the brand yellow stays yellow in shade and under orange light
  const material = new MeshStandardMaterial({ map: skin.map, bumpMap: skin.bump, bumpScale: 2.4, roughness: 0.42, metalness: 0.02, emissive: 0xffffff, emissiveMap: skin.map, emissiveIntensity: 0.28 });
  const origin = new Vector3();
  const coil = new Mesh(buildTube(rings, 0, split, radial, origin), material);
  const neckPivot = new Group();
  neckPivot.position.copy(rings[split].point);
  const neck = new Mesh(buildTube(rings, split, samples, radial, rings[split].point), material);
  neckPivot.add(neck);
  for (const m of [coil, neck]) {
    m.castShadow = high;
    m.receiveShadow = high;
  }

  // Head sits on the last ring, facing along the neck's end tangent.
  const last = rings[samples];
  const headGroup = createHead(material, tier);
  headGroup.scale.setScalar(1.55);
  headGroup.position.copy(last.point).sub(rings[split].point);
  const forward = last.tangent.clone();
  headGroup.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), forward);
  headGroup.translateZ(0.5);
  headGroup.traverse((o) => {
    (o as Mesh).castShadow = high;
  });
  const tongue = createTongue();
  tongue.position.set(0, -0.06, 0.82);
  headGroup.add(tongue);
  neckPivot.add(headGroup);

  // Rattle at the raised tail tip, pointing away from the body.
  const rattle = createRattle();
  const tip = rings[0];
  rattle.position.copy(tip.point);
  rattle.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), tip.tangent.clone().negate());
  rattle.translateY(-0.02);

  // The group sits at the summit's x / z; heights are absolute, so the summit patch goes to the scene separately.
  group.add(coil, neckPivot, rattle);

  const neckBase = neckPivot.rotation.clone();
  return {
    group,
    summit,
    update(time, reduced) {
      if (reduced) {
        neckPivot.rotation.copy(neckBase);
        tongue.scale.z = 0.001;
        rattle.rotation.z = 0;
        return;
      }
      // slow sway of the raised neck, a tongue flick every few seconds, a shiver in the rattle
      neckPivot.rotation.set(neckBase.x + Math.sin(time * 0.7 + 1) * 0.035, neckBase.y + Math.sin(time * 0.45) * 0.07, neckBase.z + Math.sin(time * 0.6) * 0.02);
      const cycle = (time % 3.1) / 3.1;
      tongue.scale.z = cycle < 0.16 ? Math.sin((cycle / 0.16) * Math.PI) ** 0.6 : 0.001;
      rattle.rotation.z = Math.sin(time * 38) * 0.05;
      rattle.rotation.x = Math.sin(time * 31) * 0.04;
    },
  };
}
