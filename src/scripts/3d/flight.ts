/**
 * The camera flight: scroll position → pose along a spline through the stops of the page.
 *
 *  - every `Stop` belongs to a page section; while that section is in its "hold" interval of the scroll the camera
 *    rests on the stop's pose, and between two stops it flies along a Catmull-Rom spline (eased at both ends)
 *  - the spline may pass through extra `via` points that belong to no section, so flights can rise over ridges
 *  - the atmosphere (sun, sky, fog) and the framing offset blend with the same eased fraction
 *  - pointer sway and a faint idle drift are added on top; reduced motion shows each stop as a static view
 */
import { CatmullRomCurve3, MathUtils, type PerspectiveCamera, Vector3 } from 'three';
import { ATMOSPHERES, blendAtmosphere, createAtmosphereState, type AtmosphereState } from './atmosphere';
import { heightAt } from './field';
import { smootherstep } from './noise';

type V3 = [number, number, number];
/** Ground-relative point: x, z and the height above the terrain there. */
type Rel = [x: number, z: number, above: number];

interface Control {
  /** Camera position: absolute `[x, y, z]` or ground-relative `{ rel }`. */
  pos: V3 | { rel: Rel };
  look: V3 | { rel: Rel };
  /** Index into `STOPS` when this control is a stop; `via` points leave it out. */
  stop?: number;
}

type Frame = [x: number, y: number, zoom?: number];

interface Stop {
  /** Section that owns the stop. */
  selector: string;
  /** Scroll interval (px) where the camera holds the pose, from the section's box and the viewport height. */
  hold: (top: number, height: number, vh: number) => [number, number];
  /** Where the subject sits in the viewport, as a fraction of its size from the centre, and a zoom: [x, y, zoom = 1] (+y = up). */
  frame: { wide: Frame; narrow: Frame };
}

const center = (top: number, height: number, vh: number): [number, number] => {
  const c = top + height / 2 - vh / 2;
  return [c - 0.12 * vh, c + 0.12 * vh];
};

/** Pinned sections (desktop) hold over a share of their pinned travel; stacked ones (phones, reduced motion) over their middle. */
const pinned =
  (from: number, to: number) =>
  (top: number, height: number, vh: number): [number, number] =>
    height > 1.6 * vh ? [top + from * (height - vh), top + to * (height - vh)] : center(top, height, vh);

export const STOPS: Stop[] = [
  { selector: '.hero', hold: (_t, _h, vh) => [0, 0.25 * vh], frame: { wide: [0.2, 0, 1.18], narrow: [0, 0.16, 1.15] } },
  { selector: '.manifesto', hold: center, frame: { wide: [0, 0], narrow: [0, 0] } },
  { selector: '.team', hold: center, frame: { wide: [0, 0], narrow: [0, 0] } },
  { selector: '.posts', hold: pinned(0.25, 0.55), frame: { wide: [0, 0], narrow: [0, 0] } },
  { selector: '.lion-sec', hold: pinned(0.08, 0.5), frame: { wide: [-0.2, 0], narrow: [0, 0.2, 0.85] } },
  { selector: '.community', hold: (t, _h, vh) => [t - 0.5 * vh, Infinity], frame: { wide: [0, 0.1, 0.95], narrow: [0, 0.2] } },
];

/** Authored in ground-relative terms where possible, so the flight follows the terrain it crosses. */
export const ROUTE: Control[] = [
  // 0 hero: level with the serpent's head, looking east-north-east across the open valley
  { stop: 0, pos: [-36, 55, 17.2], look: [0, 49.5, 0] },
  { pos: { rel: [-44, 0, 40] }, look: [-86, 78, -62] },
  // 1 manifesto: north-west along the first ridge
  { stop: 1, pos: { rel: [-62, -48, 38] }, look: [-118, 82, -92] },
  { pos: { rel: [-92, -74, 40] }, look: [-150, 80, -100] },
  // 2 team: the valley narrows, walls on both sides, sun low on the left
  { stop: 2, pos: { rel: [-122, -94, 44] }, look: [-180, 84, -104] },
  // 3 posts: south-west of the cliff, looking away from it so the carving is a surprise
  { stop: 3, pos: { rel: [-152, -96, 36] }, look: [-212, 78, -112] },
  // swing round to the north and turn to face the wall
  { pos: { rel: [-176, -128, 30] }, look: [-186, 66, -196] },
  // 4 lion: west of the cliff, looking east at the carved panel
  { stop: 4, pos: [-176, 42, -166], look: [-103, 30, -168] },
  { pos: { rel: [-172, -198, 26] }, look: [-194, 40, -246] },
  // 5 camp: low, at the edge of the fire's light, facing the afterglow
  { stop: 5, pos: [-160.3, 12.4, -224.2], look: [-168.5, 11.2, -236] },
];

const up = new Vector3(0, 1, 0);

function point(p: V3 | { rel: Rel }, out: Vector3): Vector3 {
  if (Array.isArray(p)) return out.set(p[0], p[1], p[2]);
  const [x, z, above] = p.rel;
  return out.set(x, heightAt(x, z) + above, z);
}

export interface FlightState {
  atmosphere: AtmosphereState;
  /** Point the camera looks at (also centres the sun's shadow frustum). */
  focus: Vector3;
  /** Index of the stop the camera is on or heading to. */
  stop: number;
  /** Fraction of the flight towards the next stop, 0 on a stop. */
  progress: number;
}

export interface Flight {
  state: FlightState;
  /** Scroll interval (px) of every stop, as measured on the current layout (also handy for debugging). */
  holds: ReadonlyArray<readonly [number, number]>;
  /** Applies the pose for the current scroll. Returns false when nothing changed (static mode only). */
  update(time: number, dt: number): boolean;
  resize(width: number, height: number): void;
  dispose(): void;
}

export function createFlight(camera: PerspectiveCamera, options: { reduced: () => boolean; pointer: boolean; fov: number }): Flight {
  const tmp = new Vector3();
  const positions: Vector3[] = [];
  const looks: Vector3[] = [];
  const stopIndex: number[] = [];
  ROUTE.forEach((c, i) => {
    positions.push(point(c.pos, new Vector3()));
    looks.push(point(c.look, new Vector3()));
    if (c.stop !== undefined) stopIndex[c.stop] = i;
  });
  const lastControl = ROUTE.length - 1;
  const posCurve = new CatmullRomCurve3(positions, false, 'centripetal');
  const lookCurve = new CatmullRomCurve3(looks, false, 'centripetal');

  const state: FlightState = { atmosphere: createAtmosphereState(), focus: new Vector3(), stop: 0, progress: 0 };
  const holds: Array<[number, number]> = STOPS.map(() => [0, 0]);
  let width = 1;
  let height = 1;
  let framing: [number, number, number] = [0, 0, 1];
  /** Static (reduced motion) mode redraws only when this changes: stop + canvas size, reset when the layout is re-measured. */
  let lastKey = '';

  // Pointer sway: smoothed so a fast mouse never jerks the shot.
  const pointer = { x: 0, y: 0 };
  const sway = { x: 0, y: 0 };
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    pointer.x = (e.clientX / innerWidth) * 2 - 1;
    pointer.y = (e.clientY / innerHeight) * 2 - 1;
  };
  if (options.pointer) addEventListener('pointermove', onPointer, { passive: true });

  /** Scroll interval of every stop, measured on the laid-out page (re-measured when the page changes size). */
  function measure(): void {
    const vh = innerHeight;
    let previousEnd = -Infinity;
    STOPS.forEach((stop, i) => {
      const el = document.querySelector(stop.selector);
      if (!el) return;
      const rect = el.getBoundingClientRect();
      let [a, b] = stop.hold(rect.top + scrollY, rect.height, vh);
      a = Math.max(a, previousEnd + 0.4 * vh); // always leave room to fly
      b = Math.max(b, a);
      holds[i] = [a, b];
      previousEnd = b;
    });
    holds[0][0] = 0;
    lastKey = '';
  }
  measure();
  const resizeObserver = new ResizeObserver(measure);
  resizeObserver.observe(document.body);
  addEventListener('load', measure, { once: true });

  const wide = () => matchMedia('(min-width: 901px)').matches;

  function applyFraming(): void {
    const [fx, fy, zoom] = framing;
    camera.zoom = zoom;
    // View offset shifts the picture so the subject lands beside / above the page copy. The canvas can be taller
    // than the visible viewport (see `.stage-canvas`): its centre is lower than the viewport's, so lift the picture.
    const bleed = Math.max(0, (height - innerHeight) / 2) / height;
    camera.setViewOffset(width, height, -fx * width, (fy + bleed) * height, width, height);
  }

  return {
    state,
    holds,
    update(time, dt) {
      const reduced = options.reduced();
      const y = scrollY;

      // Which stop / segment are we in?
      let from = STOPS.length - 1;
      let fraction = 0;
      for (let i = 0; i < STOPS.length - 1; i++) {
        if (y <= holds[i][1]) {
          from = i;
          break;
        }
        if (y < holds[i + 1][0]) {
          from = i;
          fraction = (y - holds[i][1]) / (holds[i + 1][0] - holds[i][1]);
          break;
        }
      }
      let eased = smootherstep(fraction);
      if (reduced) eased = fraction < 0.5 ? 0 : 1; // static: cut to the nearest stop, never fly
      const to = Math.min(from + 1, STOPS.length - 1);

      const key = reduced ? `${eased ? to : from}|${width}x${height}` : '';
      if (reduced && key === lastKey) return false;
      lastKey = key;

      const control = MathUtils.lerp(stopIndex[from], stopIndex[to], eased);
      const t = control / lastControl;
      posCurve.getPoint(t, camera.position);
      lookCurve.getPoint(t, state.focus);
      state.stop = from;
      state.progress = eased;

      blendAtmosphere(state.atmosphere, ATMOSPHERES[from], ATMOSPHERES[to], eased);

      // Never dip under the ground: soft clamp so the camera glides over ridges instead of scraping them.
      const floor = heightAt(camera.position.x, camera.position.z) + 4;
      const d = camera.position.y - floor;
      camera.position.y = floor + 0.5 * (d + Math.sqrt(d * d + 9));

      // Pointer sway + faint idle drift (none when reduced).
      const live = reduced ? 0 : 1;
      const k = 1 - Math.exp(-dt * 3);
      sway.x += (pointer.x * live - sway.x) * k;
      sway.y += (pointer.y * live - sway.y) * k;
      const drift = live * 0.18;
      camera.position.x += Math.sin(time * 0.21) * drift;
      camera.position.y += Math.sin(time * 0.17 + 1.3) * drift * 0.6;

      camera.up.copy(up);
      camera.lookAt(state.focus);
      // yaw / pitch of the whole shot, a few degrees at most
      camera.rotateY(-sway.x * 0.035);
      camera.rotateX(-sway.y * 0.02);
      camera.position.addScaledVector(tmp.set(1, 0, 0).applyQuaternion(camera.quaternion), sway.x * 0.5); // a little parallax with the yaw

      const a = STOPS[from].frame[wide() ? 'wide' : 'narrow'];
      const b = STOPS[to].frame[wide() ? 'wide' : 'narrow'];
      framing = [MathUtils.lerp(a[0], b[0], eased), MathUtils.lerp(a[1], b[1], eased), MathUtils.lerp(a[2] ?? 1, b[2] ?? 1, eased)];
      applyFraming();
      camera.updateMatrixWorld();
      return true;
    },
    resize(w, h) {
      width = Math.max(1, w);
      height = Math.max(1, h);
      lastKey = '';
      const aspect = width / height;
      camera.aspect = aspect;
      // Portrait screens widen the vertical field of view so the horizontal view matches a 16:10 desktop.
      const base = MathUtils.degToRad(options.fov);
      camera.fov = aspect >= 1.6 ? options.fov : Math.min(72, MathUtils.radToDeg(2 * Math.atan((Math.tan(base / 2) * 1.6) / aspect)));
      measure();
      applyFraming();
      camera.updateProjectionMatrix();
    },
    dispose() {
      removeEventListener('pointermove', onPointer);
      resizeObserver.disconnect();
    },
  };
}
