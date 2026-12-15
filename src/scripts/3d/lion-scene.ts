/**
 * Lion stop (odd/tasks/threejs-gsap.md S13, S16): the brand's roaring lion (Milei's maned lion) carved in a sheer
 * sandstone wall of the quebrada, on the east side of the amphitheatre the lion stop's camera looks across.
 *
 *  - the relief is sculpted from `src/assets/brand/lion-mask.png` by `./lion-relief`: a rounded head mass with a crisp
 *    chisel cut; the face standing well proud of the mane behind a deep channel (heavy brow, almond eye with a drilled
 *    pupil and a catch-light boss, nose leather with a drilled nostril, whisker pad, strong jaw and chin); the open
 *    mouth a deep cavity with the upper and lower fangs standing out; the mane a few bold locks that follow the
 *    artwork's spikes, with a ruff of shorter tufts lying over them round the face
 *  - the carving fills most of a dressed panel with a weathered, irregular outline that sinks back into the cliff; the
 *    panel's heights (relief, and only round the carving: grain, chisel strokes, pitting) are one field: the mesh
 *    follows it at its own resolution and a texture carries its full detail (normals, ambient occlusion of the
 *    recesses, the carving's and the face's masks) to the shader
 *  - photoreal stone: the shared rock shader with the quebrada's beds round it, muted on the panel; the carving itself
 *    is one thick bed of pale salmon sandstone with laminations and iron mottling, dust on what faces up, desert
 *    varnish streaking down, a few lichen crusts, soot-dark cavities. Matte (Lambert): sandstone has no useful specular.
 *    `refineCarving` tunes the shared shader for the carving: it is dressed (a quarter of the grain bump, broad
 *    mottling instead of fine speckle, hardly any lichen: the high-frequency noise stays on the rock round it), the face
 *    is the freshest stone and the mane a little darker, and the recesses darker still, so the forms read from far away
 *    and on a phone
 *  - light: the low golden sun rakes it from the left (`../atmosphere`, stop 4); a warm lamp from the right follows the
 *    cursor across the carving (without a cursor it wanders over the face with the scroll, the tilt and the time). It does not fade in (S14): it slides in from
 *    beside the panel as the camera arrives, at full strength; reduced motion = one fixed raking light
 *  - tier 'low' (phones): two thirds of the texture resolution (still about a texel per screen pixel on a phone, so the
 *    face stays sharp), a coarser mesh, no shadows
 *  - build: the main thread only decodes the mask; the relief, the panel's field, its texture and the mesh's arrays are
 *    computed by the build worker (`./workers/lion-panel`), so the page never stalls on them
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  type MeshLambertMaterial,
  RGBAFormat,
  UnsignedByteType,
  Vector3,
} from 'three';
import lionMaskUrl from '../../assets/brand/lion-mask.png?url';
import type { StopFrame } from './hero-scene';
import { nearness, stopView } from './moments/view';
import { smoothstep } from './noise';
import type { Tier } from './runtime';
import { createRockMaterial, type SweepLight } from './terrain';
import { runJob } from './workers/client';
import { lionMaskSize, lionTexel, PANEL, WALL } from './workers/lion-panel';

const LION_STOP = 4;

/** Wall frame: u = along the wall (+z, the camera's right), v = up the slope, n = out of the wall. */
export const wall = {
  u: new Vector3(...WALL.u),
  v: new Vector3(...WALL.v),
  n: new Vector3(...WALL.n),
  centre: new Vector3(...WALL.centre),
};

/**
 * The carving's look on top of the shared rock shader (`createRockMaterial` in `./terrain`): its own program. The
 * texture's alpha carries the carving (0 → 0.5) and its face (0.5 → 1).
 */
function refineCarving(material: MeshLambertMaterial): void {
  const patches: Array<[string, string]> = [
    [
      'float head = gCarve.a;',
      `float head = clamp(gCarve.a * 2.0, 0.0, 1.0);
          float face = clamp(gCarve.a * 2.0 - 1.0, 0.0, 1.0);
          gRockHeight *= 1.0 - 0.75 * head; // dressed: most of the grain and the tool marks stay on the rock round it`,
    ],
    // faint laminations and broad mottling: fine speckle (and close stripes, which read as wood) turn to noise at a
    // distance
    [
      'stone *= 1.0 + 0.035 * sin(lam * 6.2832) + 0.06 * (vn(p.zy * 1.7) - 0.5);',
      'stone *= 1.0 + 0.012 * sin(lam * 3.1416) + 0.07 * (vn(p.zy * 0.45) - 0.5) + 0.03 * (vn(p.zy * 2.3 + 5.0) - 0.5);',
    ],
    [
      'diffuseColor.rgb = mix(diffuseColor.rgb, stone, head * 0.94);',
      `diffuseColor.rgb = mix(diffuseColor.rgb, stone, head * 0.96);
          // the face is the freshest stone; the mane, more sheltered, has taken a little more varnish
          diffuseColor.rgb *= 1.0 + head * (0.12 * face - 0.1 * (1.0 - face));`,
    ],
    ['lichen * 0.6);', 'lichen * 0.6 * (1.0 - 0.85 * head));'],
    // deeper soot in the recesses: the locks' grooves, the channel round the face, the eye and the mouth
    ['diffuseColor.rgb *= mix(0.32, 1.0, gCarve.b);', 'diffuseColor.rgb *= mix(0.2, 1.0, pow(gCarve.b, 1.4));'],
  ];
  const compile = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    compile(shader, renderer);
    for (const [from, to] of patches) {
      if (shader.fragmentShader.includes(from)) shader.fragmentShader = shader.fragmentShader.replace(from, to);
      else console.warn(`[3d] lion carving: shader line not found: ${from}`);
    }
  };
  material.customProgramCacheKey = () => `lion-carving:${key()}`;
}

/** The mask's alpha at `w` × `h` samples (row 0 at the top). */
async function loadMask(w: number, h: number): Promise<Float32Array> {
  const image = new Image();
  image.src = lionMaskUrl;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(image, 0, 0, w, h);
  const pixels = g.getImageData(0, 0, w, h).data;
  const alpha = new Float32Array(w * h);
  for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3] / 255;
  return alpha;
}

export interface LionStop {
  mesh: Mesh;
  update(frame: StopFrame): void;
  dispose(): void;
}

export async function createLionStop(tier: Tier, anisotropy = 1): Promise<LionStop> {
  const high = tier === 'high';
  /** World units per sample of the panel's height field (and of its detail texture). */
  const texel = lionTexel(tier);
  const mask = lionMaskSize(tier);
  // the relief, the panel's field, its detail texture and the mesh's arrays: in the build worker
  const panel = await runJob('lion', { tier, alpha: await loadMask(mask.w, mask.h) }, true);
  const { data, tw, th } = panel;

  // --- detail texture: normal along u / v, ambient occlusion, the carving's mask ---------------------------------
  const map = new DataTexture(data, tw, th, RGBAFormat, UnsignedByteType);
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = anisotropy;
  map.needsUpdate = true;

  // --- the mesh: a grid on the wall following the same heights -----------------------------------------------
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(panel.positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(panel.normals, 3));
  // the rim and the larger recesses catch less sky (the texture carries the fine ones)
  geometry.setAttribute('aAO', new BufferAttribute(panel.ao, 1));
  geometry.setIndex(new BufferAttribute(panel.index, 1));
  geometry.computeBoundingSphere();

  const sweep: SweepLight = { uSweepView: { value: new Vector3() }, uSweepColor: { value: new Color(0, 0, 0) }, uSweepRange: { value: 13 } };
  const material = createRockMaterial({
    bump: 2.5,
    detail: 0.4,
    low: !high,
    ao: true,
    chisel: true,
    zone: [0, 1],
    sweep,
    carve: {
      map,
      origin: wall.centre.clone(),
      u: wall.u,
      v: wall.v,
      n: wall.n,
      size: [tw * texel, th * texel],
    },
  });
  refineCarving(material);
  const mesh = new Mesh(geometry, material);
  mesh.castShadow = high;
  mesh.receiveShadow = high;

  // --- the raking lamp ---------------------------------------------------------------------------------------
  const view = stopView(LION_STOP);
  const LAMP = new Color(1.0, 0.72, 0.45);
  const ray = new Vector3();
  const hit = new Vector3();
  const lamp = new Vector3();
  /** Where the lamp rests (reduced motion) and wanders round without a cursor: on the face, which must read first. */
  const REST = { u: PANEL.w * 0.12, v: PANEL.h * 0.02 };
  /** Where the lamp waits beside the panel (off the stone) until the camera arrives. */
  const OFF = -PANEL.w * 0.95;
  let su = OFF;
  let sv = REST.v;

  return {
    mesh,
    update({ time, dt, reduced, camera, input }) {
      const near = nearness(camera, view.eye, 4, 45);
      if (near < 0.002) {
        sweep.uSweepColor.value.setRGB(0, 0, 0);
        su = OFF;
        return;
      }
      let strength = 1;
      if (reduced) {
        su = REST.u;
        sv = REST.v;
        strength = 0.8;
      } else {
        // the cursor's (or tilt's) ray meets the wall plane …
        let pu = 0;
        let pv = 0;
        if (input.steer > 0.001) {
          ray.set(input.look.x, input.look.y, 0.5).unproject(camera).sub(camera.position).normalize();
          const denom = ray.dot(wall.n);
          if (denom < -1e-3) {
            hit.copy(wall.centre).sub(camera.position);
            const t = hit.dot(wall.n) / denom;
            hit.copy(camera.position).addScaledVector(ray, t).sub(wall.centre);
            pu = hit.dot(wall.u);
            pv = hit.dot(wall.v);
          }
        }
        // … otherwise the lamp drifts with the scroll travel and a slow idle wander
        const driftU = REST.u + Math.sin(input.travel * 2.4 + time * 0.22) * PANEL.w * 0.17;
        const driftV = REST.v + Math.cos(input.travel * 1.5 + time * 0.16) * PANEL.h * 0.13;
        const tu = Math.max(-PANEL.w * 0.45, Math.min(PANEL.w * 0.45, pu * input.steer + driftU * (1 - input.steer)));
        const tv = Math.max(-PANEL.h * 0.45, Math.min(PANEL.h * 0.45, pv * input.steer + driftV * (1 - input.steer)));
        // the lamp enters by motion: while the camera approaches it slides in from beside the panel (no fade)
        const enter = smoothstep(0, 1, near);
        const goalU = OFF + (tu - OFF) * enter;
        const k = 1 - Math.exp(-dt * 4);
        su += (goalU - su) * k;
        sv += (tv - sv) * k;
        strength = 1 + 0.5 * input.energy;
      }
      // the lamp sits up and to the right of its spot, close to the stone, so it rakes across the relief from the side
      // the sun does not reach: the lion faces right, into it, and the front of the face (brow, eye, nose, fangs, chin)
      // catches its light while the sun picks out the mane
      lamp.copy(wall.centre).addScaledVector(wall.u, su + 5).addScaledVector(wall.v, sv + 3.5).addScaledVector(wall.n, 5);
      sweep.uSweepView.value.copy(lamp).applyMatrix4(camera.matrixWorldInverse);
      sweep.uSweepColor.value.copy(LAMP).multiplyScalar(strength * 1.6);
    },
    dispose() {
      map.dispose();
    },
  };
}
