/**
 * Posts moment ("Ideas que se comparten"): fireflies drifting through the whole posts view, so they show in every gap
 * the cards leave, and the PL mark drawn as a constellation in the sky above, its lines drawing themselves in as the
 * camera arrives (ideas passed from one point to the next).
 *
 *  - fireflies: one `Points` draw call; positions are laid out inside the posts stop camera's view on every resize,
 *    the drift, blink and fade happen in the vertex shader
 *  - constellation: stars sampled along the traced brand outlines (`./brand`) + one `LineSegments` draw call
 *  - nearness to the posts stop brings everything in without a fade (S14, S15: the constellation keeps its look, only
 *    its entrance is a drawing): the fireflies rise into the view growing from specks, the constellation's lines are
 *    drawn star to star like a pen stroke and each star grows from a point as the line reaches it; reduced motion = the
 *    finished, still picture
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Group,
  LineSegments,
  Points,
  ShaderMaterial,
  Vector3,
  type PerspectiveCamera,
} from 'three';
import { createRandom } from '../noise';
import type { Tier } from '../runtime';
import { brandOutlines } from './brand';
import type { Moment, MomentFrame } from './logo';
import { nearness, ndcScale, placeInView, stopView } from './view';

const POSTS_STOP = 3;

const FIREFLY_VERTEX = /* glsl */ `
  attribute vec4 aSeed;
  uniform float uTime;
  uniform float uShow;
  uniform float uPixel;
  varying float vAlpha;
  void main() {
    vec3 p = position;
    float t = uTime * ( 0.25 + aSeed.x * 0.35 );
    p += vec3( sin( t + aSeed.y * 20.0 ), sin( t * 1.3 + aSeed.z * 17.0 ) * 0.6, cos( t * 0.9 + aSeed.w * 13.0 ) ) * ( 0.6 + aSeed.w );
    // no fade (S14): they rise out of the grass below the view and grow from specks as the camera arrives
    float show = clamp( ( uShow - aSeed.w * 0.35 ) / 0.65, 0.0, 1.0 );
    p.y -= ( 1.0 - show ) * ( 9.0 + aSeed.z * 6.0 );
    vec4 mv = modelViewMatrix * vec4( p, 1.0 );
    gl_Position = projectionMatrix * mv;
    float pulse = pow( max( 0.0, sin( uTime * ( 0.8 + aSeed.y * 1.4 ) + aSeed.z * 40.0 ) ), 3.0 );
    vAlpha = 0.2 + 0.8 * pulse; // their own blinking light
    gl_PointSize = uPixel * ( 5.0 + aSeed.x * 6.0 ) * clamp( 24.0 / -mv.z, 0.6, 2.4 ) * show;
  }
`;
const FIREFLY_FRAGMENT = /* glsl */ `
  varying float vAlpha;
  void main() {
    float d = length( gl_PointCoord - 0.5 ) * 2.0;
    float core = pow( max( 0.0, 1.0 - d * 2.2 ), 2.0 );
    float halo = pow( max( 0.0, 1.0 - d ), 2.5 ) * 0.35;
    gl_FragColor = vec4( vec3( 0.95, 1.0, 0.42 ) * 2.6, ( core + halo ) * vAlpha );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const STAR_VERTEX = /* glsl */ `
  attribute float aOrder;
  attribute float aSeed;
  uniform float uTime;
  uniform float uDraw;
  uniform float uPixel;
  varying float vAlpha;
  void main() {
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    gl_Position = projectionMatrix * mv;
    // a star lights as the drawing line reaches it: it grows from a point to its size (no fade)
    float on = smoothstep( aOrder - 0.03, aOrder, uDraw );
    vAlpha = 0.6 + 0.4 * sin( uTime * ( 1.0 + aSeed * 2.5 ) + aSeed * 50.0 );
    gl_PointSize = uPixel * ( 2.0 + aSeed * 3.0 ) * on;
  }
`;
const STAR_FRAGMENT = /* glsl */ `
  varying float vAlpha;
  void main() {
    float d = length( gl_PointCoord - 0.5 ) * 2.0;
    gl_FragColor = vec4( vec3( 1.0, 0.93, 0.62 ) * 2.2, pow( max( 0.0, 1.0 - d ), 1.6 ) * vAlpha );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
const LINE_VERTEX = /* glsl */ `
  attribute float aOrder;
  varying float vOrder;
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    vOrder = aOrder;
  }
`;
// The lines draw themselves: each segment runs from its first star's order to the next one's, and is cut where the
// drawing has got to (a moving pen, no fade).
const LINE_FRAGMENT = /* glsl */ `
  uniform float uDraw;
  varying float vOrder;
  void main() {
    if ( vOrder > uDraw ) discard;
    gl_FragColor = vec4( vec3( 1.0, 0.86, 0.5 ) * 1.3, 0.55 );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export async function createPostsMoment(tier: Tier): Promise<Moment> {
  const high = tier === 'high';
  const view = stopView(POSTS_STOP);
  const random = createRandom(97);
  const group = new Group();
  group.visible = false;

  // --- fireflies, laid out in view space on resize ------------------------------------------------------------
  const count = high ? 260 : 110;
  const layoutSeeds = new Float32Array(count * 3); // ndc x, ndc y, distance
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    // over half of them in the band under the cards (where the landscape shows at the stop), the rest across the view,
    // where they show in the gaps between cards and while the section arrives
    const low = random() < 0.55;
    layoutSeeds.set([random() * 2.3 - 1.15, low ? -1.12 + random() * 0.36 : -0.75 + random() * 1.8, 9 + 46 * random() ** 2], i * 3);
    seeds.set([random(), random(), random(), random()], i * 4);
  }
  const fireflyGeometry = new BufferGeometry();
  fireflyGeometry.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
  fireflyGeometry.setAttribute('aSeed', new BufferAttribute(seeds, 4));
  const fireflyUniforms = { uTime: { value: 0 }, uShow: { value: 0 }, uPixel: { value: 1 } };
  const fireflies = new Points(
    fireflyGeometry,
    new ShaderMaterial({
      vertexShader: FIREFLY_VERTEX,
      fragmentShader: FIREFLY_FRAGMENT,
      uniforms: fireflyUniforms,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      fog: false,
    }),
  );
  fireflies.frustumCulled = false;

  // --- constellation of the brand mark ------------------------------------------------------------------------
  const brand = await brandOutlines(tier);
  const spacing = brand.height / (high ? 9 : 7); // star spacing in outline pixels
  const stars: number[] = [];
  const starOrder: number[] = [];
  const lines: number[] = [];
  const lineOrder: number[] = [];
  const outlines = [...brand.yellow, ...brand.grey].map((o) => o.outer).filter((l) => Math.abs(l.area) > brand.height * brand.height * 0.02);
  let total = 0;
  for (const loop of outlines) {
    const p = loop.points;
    for (let i = 0; i < p.length; i += 2) total += Math.hypot(p[(i + 2) % p.length] - p[i], p[(i + 3) % p.length] - p[i + 1]);
  }
  const toLocal = (x: number, y: number): [number, number, number] => [(x - brand.width / 2) / brand.height, (brand.height / 2 - y) / brand.height, 0];
  let travelled = 0;
  for (const loop of outlines) {
    const p = loop.points;
    let carry = 0;
    let first: [number, number, number] | null = null;
    let previous: [number, number, number] | null = null;
    let previousOrder = 0;
    for (let i = 0; i < p.length; i += 2) {
      const ax = p[i];
      const ay = p[i + 1];
      const bx = p[(i + 2) % p.length];
      const by = p[(i + 3) % p.length];
      const length = Math.hypot(bx - ax, by - ay);
      for (let d = carry; d < length; d += spacing) {
        const t = d / length;
        const star = toLocal(ax + (bx - ax) * t, ay + (by - ay) * t);
        const order = (travelled + d) / total;
        stars.push(...star);
        starOrder.push(order);
        if (previous) {
          lines.push(...previous, ...star);
          lineOrder.push(previousOrder, order);
        }
        previous = star;
        previousOrder = order;
        first ??= star;
      }
      carry = (carry - length) % spacing;
      if (carry < 0) carry += spacing;
      travelled += length;
    }
    if (first && previous && first !== previous) {
      lines.push(...previous, ...first);
      lineOrder.push(previousOrder, travelled / total);
    }
  }
  const starGeometry = new BufferGeometry();
  starGeometry.setAttribute('position', new BufferAttribute(new Float32Array(stars), 3));
  starGeometry.setAttribute('aOrder', new BufferAttribute(new Float32Array(starOrder), 1));
  starGeometry.setAttribute('aSeed', new BufferAttribute(Float32Array.from(starOrder, () => random()), 1));
  const skyUniforms = { uTime: { value: 0 }, uDraw: { value: 0 }, uPixel: { value: 1 } };
  const starPoints = new Points(
    starGeometry,
    new ShaderMaterial({ vertexShader: STAR_VERTEX, fragmentShader: STAR_FRAGMENT, uniforms: skyUniforms, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false }),
  );
  const lineGeometry = new BufferGeometry();
  lineGeometry.setAttribute('position', new BufferAttribute(new Float32Array(lines), 3));
  lineGeometry.setAttribute('aOrder', new BufferAttribute(new Float32Array(lineOrder), 1));
  const lineSegments = new LineSegments(
    lineGeometry,
    new ShaderMaterial({ vertexShader: LINE_VERTEX, fragmentShader: LINE_FRAGMENT, uniforms: skyUniforms, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false }),
  );
  starPoints.frustumCulled = lineSegments.frustumCulled = false;
  const constellation = new Group();
  constellation.add(lineSegments, starPoints);
  group.add(fireflies, constellation);

  const at = new Vector3();
  return {
    group,
    layout(camera: PerspectiveCamera, pixelRatio: number) {
      const position = fireflyGeometry.attributes.position as BufferAttribute;
      for (let i = 0; i < count; i++) {
        placeInView(at, view, camera, layoutSeeds[i * 3], layoutSeeds[i * 3 + 1], layoutSeeds[i * 3 + 2]);
        position.setXYZ(i, at.x, at.y, at.z);
      }
      position.needsUpdate = true;
      const wide = matchMedia('(min-width: 901px)').matches;
      // in the sky: above the heading on wide screens; on narrow ones in the band the stuck posts panel leaves above its
      // heading (src/styles/sections/posts.css), clear of it
      const [x, y, distance, ndcHeight] = wide ? [0.05, 0.6, 140, 0.42] : [0, 0.75, 140, 0.12];
      placeInView(constellation.position, view, camera, x, y, distance);
      constellation.scale.setScalar(ndcHeight * ndcScale(camera, distance).y);
      constellation.lookAt(view.eye);
      fireflyUniforms.uPixel.value = skyUniforms.uPixel.value = pixelRatio;
    },
    update({ time, camera }: MomentFrame) {
      const p = nearness(camera, view.eye, 3, 34);
      group.visible = p > 0.002;
      if (!group.visible) return;
      fireflyUniforms.uShow.value = p;
      fireflyUniforms.uTime.value = time;
      skyUniforms.uTime.value = time;
      skyUniforms.uDraw.value = Math.min(1, p * 1.25) * 1.06;
    },
  };
}
