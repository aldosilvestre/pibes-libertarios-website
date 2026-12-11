/**
 * Manifesto moment: the PL mark as a solid 3D emblem floating in the open part of the manifesto view, with a
 * swarm of golden motes ("ideas") that gathers round it as the camera arrives.
 *
 *  - geometry: the brand outlines (see `./brand`) extruded with a small bevel; the yellow P + snake stand in front,
 *    the grey L sits behind, as in the artwork. One mesh, one draw call (caps / sides coloured per vertex)
 *  - material: lacquered metal with sky reflections on the high tier, a back-lit rim and a soft brand-colour glow so
 *    it stays yellow against the setting sun; plain satin on the phone tier
 *  - placement: computed from the manifesto stop camera on every resize, beside the copy panel on wide screens; on
 *    narrow ones in the middle of the view, which the flight frames in the space the section leaves under its copy
 *    (`STOPS` in `../flight`, odd/tasks/mobile-polish.md S2)
 *  - motion: rises, grows and turns in with the camera's nearness to the stop (never a fade, S14: it starts as a speck
 *    under its spot, and the motes fly in from afar growing from specks), hovers, leans towards the pointer / tilt and
 *    with the scroll speed; reduced motion = the finished pose, no hover
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Path,
  Points,
  ShaderMaterial,
  Shape,
  Vector3,
  type PerspectiveCamera,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRandom, smoothstep } from '../noise';
import type { Tier } from '../runtime';
import { brandOutlines } from './brand';
import type { SceneInput } from './input';
import { SCENE_PARS, SKIN_LIGHT, sceneUniforms } from './shared';
import type { Outline } from './trace';
import { nearness, ndcScale, placeInView, stopView } from './view';

export interface MomentFrame {
  time: number;
  dt: number;
  reduced: boolean;
  camera: PerspectiveCamera;
  input: SceneInput;
}

export interface Moment {
  group: Group;
  /** Re-place for the current camera field of view / aspect (after the flight's resize). */
  layout(camera: PerspectiveCamera, pixelRatio: number): void;
  update(frame: MomentFrame): void;
}

const MANIFESTO_STOP = 1;
const YELLOW = new Color('#fdf111');
const YELLOW_SIDE = new Color('#c99a06');
const GREY = new Color('#e2e2de');
const GREY_SIDE = new Color('#8d8d88');

/** Brand outlines → three shapes, 1 unit tall, centred on the origin. */
function toShapes(list: Outline[], width: number, height: number): Shape[] {
  const s = 1 / height;
  const path = <T extends Path>(target: T, points: number[]): T => {
    for (let i = 0; i < points.length; i += 2) {
      const x = (points[i] - width / 2) * s;
      const y = (height / 2 - points[i + 1]) * s;
      if (i === 0) target.moveTo(x, y);
      else target.lineTo(x, y);
    }
    target.closePath();
    return target;
  };
  return list.map((o) => {
    const shape = path(new Shape(), o.outer.points);
    for (const hole of o.holes) shape.holes.push(path(new Path(), hole.points));
    return shape;
  });
}

/** Extruded part, centred on `z`, with caps and sides coloured per vertex. */
function extrude(shapes: Shape[], depth: number, z: number, cap: Color, side: Color, segments: number): BufferGeometry {
  const parts = shapes.map((shape, i) => {
    const g = new ExtrudeGeometry(shape, {
      depth,
      steps: 1,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.007,
      bevelOffset: -0.0035,
      bevelSegments: segments,
    });
    g.translate(0, 0, z - depth / 2 + (i % 3) * 0.004); // tiny stagger: touching parts never z-fight
    return g;
  });
  const geometry = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  geometry.clearGroups();
  const normal = geometry.attributes.normal;
  const colors = new Float32Array(normal.count * 3);
  const c = new Color();
  for (let i = 0; i < normal.count; i++) {
    c.copy(side).lerp(cap, Math.abs(normal.getZ(i)) ** 1.5);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  geometry.deleteAttribute('uv');
  return geometry;
}

const MOTE_VERTEX = /* glsl */ `
  attribute vec3 aStart;
  attribute vec4 aSeed;
  uniform float uGather;
  uniform float uTime;
  uniform float uPixel;
  varying float vAlpha;
  void main() {
    float delay = aSeed.x * 0.5;
    float g = clamp( ( uGather - delay ) / ( 1.0 - delay ), 0.0, 1.0 );
    g = g * g * ( 3.0 - 2.0 * g );
    // home: an orbit round the mark (radii in position.xy, depth in position.z)
    float a = aSeed.z * 6.2832 + uTime * ( 0.08 + aSeed.y * 0.12 );
    vec3 home = vec3( cos( a ) * position.x, sin( a ) * position.y, position.z );
    home.y += sin( uTime * ( 0.7 + aSeed.w ) + aSeed.z * 9.0 ) * 0.04;
    vec3 p = mix( aStart, home, g );
    vec4 mv = modelViewMatrix * vec4( p, 1.0 );
    gl_Position = projectionMatrix * mv;
    // no fade (S14): a mote arrives by flying in from afar and growing from a speck to its size
    gl_PointSize = uPixel * ( 2.0 + aSeed.w * 3.0 ) * clamp( 40.0 / -mv.z, 0.6, 2.5 ) * g;
    vAlpha = 0.45 + 0.55 * pow( 0.5 + 0.5 * sin( uTime * ( 1.5 + aSeed.y * 3.0 ) + aSeed.x * 40.0 ), 2.0 );
  }
`;
const MOTE_FRAGMENT = /* glsl */ `
  varying float vAlpha;
  void main() {
    float d = length( gl_PointCoord - 0.5 ) * 2.0;
    float a = pow( max( 0.0, 1.0 - d ), 2.0 ) * vAlpha;
    gl_FragColor = vec4( vec3( 1.0, 0.78, 0.32 ) * 2.4, a );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export async function createLogoMoment(tier: Tier, envMap: Texture | null): Promise<Moment> {
  const high = tier === 'high';
  const brand = await brandOutlines(tier);
  const segments = high ? 3 : 1;
  const geometry = mergeGeometries([
    extrude(toShapes(brand.yellow, brand.width, brand.height), 0.12, 0.02, YELLOW, YELLOW_SIDE, segments),
    extrude(toShapes(brand.grey, brand.width, brand.height), 0.09, -0.1, GREY, GREY_SIDE, segments),
  ])!;
  geometry.computeBoundingSphere();
  const logoWidth = brand.width / brand.height;

  // a lit emblem: the glow carries the brand colours against the low sun behind it (and blooms on the high tier)
  const glow = { value: 0.9 };
  const material = new MeshStandardMaterial({
    vertexColors: true,
    roughness: high ? 0.28 : 0.45,
    metalness: high ? 0.55 : 0.1,
    envMap,
    envMapIntensity: 1.1,
    fog: false,
  });
  material.defines = { SKIN_WRAP: '0.0', SKIN_RIM: '1.6' };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sceneUniforms, { uGlow: glow });
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${SCENE_PARS}\nuniform float uGlow;`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * uGlow;')
      .replace('#include <opaque_fragment>', `${SKIN_LIGHT}\n#include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => 'pl-logo';
  const mesh = new Mesh(geometry, material);

  // Motes: home on an orbit round the mark, start scattered wide.
  const random = createRandom(71);
  const count = high ? 360 : 140;
  const home = new Float32Array(count * 3);
  const start = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const r = 0.95 + random() * 0.55;
    home.set([r * logoWidth * 0.62, r * 0.72, (random() - 0.5) * 0.7], i * 3);
    const theta = random() * Math.PI * 2;
    const phi = Math.acos(random() * 2 - 1);
    const d = 3 + random() * 5;
    start.set([Math.sin(phi) * Math.cos(theta) * d, Math.cos(phi) * d * 0.6 - 1.5, Math.sin(phi) * Math.sin(theta) * d], i * 3);
    seeds.set([random(), random(), random(), random()], i * 4);
  }
  const moteGeometry = new BufferGeometry();
  moteGeometry.setAttribute('position', new BufferAttribute(home, 3));
  moteGeometry.setAttribute('aStart', new BufferAttribute(start, 3));
  moteGeometry.setAttribute('aSeed', new BufferAttribute(seeds, 4));
  const moteUniforms = { uGather: { value: 0 }, uTime: { value: 0 }, uPixel: { value: 1 } };
  const motes = new Points(
    moteGeometry,
    new ShaderMaterial({
      vertexShader: MOTE_VERTEX,
      fragmentShader: MOTE_FRAGMENT,
      uniforms: moteUniforms,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      fog: false,
    }),
  );
  motes.frustumCulled = false;

  // anchor: placed and turned to the stop camera on resize; pivot: the animated pose inside it
  const group = new Group();
  const pivot = new Group();
  pivot.add(mesh);
  group.add(pivot, motes);
  group.visible = false;

  const view = stopView(MANIFESTO_STOP);
  const base = new Vector3();
  let size = 1;
  let lean = 0;

  return {
    group,
    layout(camera, pixelRatio) {
      const wide = matchMedia('(min-width: 901px)').matches;
      // wide: in the open sky right of the copy panel; narrow: on the view's axis (the flight puts it under the panel)
      const [x, y, distance, ndcWidth] = wide ? [0.74, 0.56, 46, 0.36] : [0, 0, 34, 0.72];
      placeInView(base, view, camera, x, y, distance);
      size = (ndcWidth * ndcScale(camera, distance).x) / logoWidth;
      group.position.copy(base);
      group.scale.setScalar(size);
      group.lookAt(view.eye);
      moteUniforms.uPixel.value = pixelRatio;
    },
    update({ time, dt, reduced, camera, input }) {
      const p = nearness(camera, view.eye, 4, 50);
      group.visible = p > 0.002;
      if (!group.visible) return;
      const e = smoothstep(0, 1, p);
      const hover = reduced ? 0 : 1;
      lean = reduced ? 0 : lean + (input.scroll * 0.35 - lean) * (1 - Math.exp(-dt * 3));
      pivot.position.set(0, -(1 - e) * 1.6 + Math.sin(time * 0.8) * 0.05 * hover, 0);
      pivot.rotation.set(
        -input.look.y * input.steer * 0.18 + Math.sin(time * 0.5) * 0.03 * hover,
        // turned a little off the camera at rest, so the extruded depth and the bevels read
        -0.32 + (1 - e) ** 2 * 2.6 + input.look.x * input.steer * 0.32 + lean + Math.sin(time * 0.37) * 0.06 * hover,
        0,
      );
      pivot.scale.setScalar(Math.max(0.001, e));
      moteUniforms.uGather.value = p;
      moteUniforms.uTime.value = time;
    },
  };
}
