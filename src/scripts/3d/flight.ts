/**
 * The camera flight: scroll → pose along a spline through the stops of the page, driven by GSAP ScrollTrigger.
 *
 *  - every `Stop` belongs to a page section. Its hold interval comes from ScrollTrigger's own measurement of that
 *    section (so pins and spacers added by other ScrollTriggers are accounted for) and is re-read after every refresh
 *  - one paused timeline in scroll pixels: a label per stop where its hold starts and, between two holds, a linear
 *    tween of the stop coordinate `cursor.s` from i to i + 1. A ScrollTrigger from the top to the bottom of the page
 *    scrubs it with a short catch-up lag (which also rounds off the start and end of each flight), so a given scroll
 *    position always lands on the same frame
 *  - `cursor.s` drives the Catmull-Rom spline (extra `via` points let flights rise over ridges), the atmosphere blend
 *    and the framing offset; pointer sway and a faint idle drift are added on top. Between two stops the camera moves
 *    at an even pace along the spline (arc length, S14): scrolling feels like steady travel, with no rush mid-flight
 *  - reduced motion (`gsap.matchMedia`): no scrub; the timeline is seeked to the raw scroll position and the camera cuts
 *    to the nearest stop, it never flies
 *  - the load intro (`../motion/intro`) may lift the first pose: the camera then cranes down into the Plaza 9 de Julio
 *    onto the serpent, straight down and in (no wide orbit: the painted city must stay face on, see `./city`)
 *  - the flight leaves the plaza by climbing out over the painted city (its layers slide out under the frame) and only
 *    then banks round towards the cerros (the rest slide out at the side): places change by travel, never by a fade
 *  - nothing is allocated per frame: vectors, the framing tuple and the media query are created once
 */
import { CatmullRomCurve3, MathUtils, type PerspectiveCamera, Vector3 } from 'three';
import { gsap, MOTION_OK, REDUCED, ScrollTrigger } from '../motion/gsap';
import { prepareDescent } from '../motion/intro';
import { ATMOSPHERES, blendAtmosphere, createAtmosphereState, type AtmosphereState } from './atmosphere';
import { HERO_EYE, heightAt, PLAZA } from './field';

type V3 = [number, number, number];
/** Ground-relative point: x, z and the height above the terrain there. */
type Rel = [x: number, z: number, above: number];
type Timeline = ReturnType<typeof gsap.timeline>;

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
  /** Timeline label placed where the hold starts. */
  label: string;
  /** Scroll interval (px) where the camera holds the pose, from the section's scroll range and the viewport height. */
  hold: (top: number, height: number, vh: number) => [number, number];
  /** Where the subject sits in the viewport, as a fraction of its size from the centre, and a zoom: [x, y, zoom = 1] (+y = up). */
  frame: { wide: Frame; narrow: Frame };
  /** How far (world units) the camera slides with the pointer: parallax between the plaza's layers. Default 0.5. */
  parallax?: number;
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
  { selector: '.hero', label: 'hero', hold: (_t, _h, vh) => [0, 0.25 * vh], frame: { wide: [0.24, -0.1, 0.95], narrow: [0, 0.16, 1] }, parallax: 2.4 },
  { selector: '.manifesto', label: 'manifesto', hold: center, frame: { wide: [0, 0], narrow: [0, 0] } },
  { selector: '.team', label: 'team', hold: center, frame: { wide: [0, 0], narrow: [0, 0] } },
  { selector: '.posts', label: 'posts', hold: pinned(0.25, 0.55), frame: { wide: [0, 0], narrow: [0, 0] } },
  // lion: the whole carved panel left of the copy (desktop), or between the header and the copy and clear of the place
  // tab (phones, S16)
  { selector: '.lion-sec', label: 'lion', hold: pinned(0.08, 0.5), frame: { wide: [-0.225, -0.04, 1], narrow: [0.01, 0.1741, 0.92] } },
  { selector: '.community', label: 'community', hold: (t, _h, vh) => [t - 0.5 * vh, Infinity], frame: { wide: [0, 0.1, 0.95], narrow: [0, 0.2] } },
];

/** Authored in ground-relative terms where possible, so the flight follows the terrain it crosses. */
export const ROUTE: Control[] = [
  // 0 hero: at eye level in the Plaza 9 de Julio, looking east-north-east at the serpent, the monument behind it and
  // the cerro San Bernardo over the roofs (the painted layers in `./city` face this pose)
  { stop: 0, pos: [HERO_EYE.x, PLAZA.height + 5, HERO_EYE.z], look: [PLAZA.x, PLAZA.height + 4.8, PLAZA.z] },
  // climb out forward over the square, still facing the cerro: the near layers slide down and out of the frame
  { pos: [-20, 32, 4], look: [60, 34, -30] },
  // then bank round (through the north, the look never passing near the camera) towards the valles of the next stop,
  // while the painted city slides out at the side
  { pos: { rel: [-44, 0, 40] }, look: [-66, 40, -104] },
  // 1 manifesto: the valles, west-south-west over the green valley floor where the river comes in, its fields,
  // vineyards and lines of poplars, low hills round it (the quebrada lies ahead, off the right of the picture)
  { stop: 1, pos: { rel: [-62, -48, 38] }, look: [-126, 33, -20] },
  { pos: { rel: [-92, -74, 40] }, look: [-150, 36, -46] },
  // 2 team: further up the valles, where they narrow into the mouth of the quebrada (its red walls on the right);
  // sun low on the right
  { stop: 2, pos: { rel: [-122, -94, 44] }, look: [-182, 44, -72] },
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

/** Seconds the camera takes to catch up with the scroll (GSAP `scrub`). */
const SCRUB = 1;
/** Minimum scroll distance of a flight between two holds, in viewport heights. */
const MIN_FLIGHT = 0.4;
/**
 * Intro: the first pose starts `rise` units higher, `pullBack` × farther and `orbit` rad around the serpent, looking
 * `lookRise` units higher. Kept small, so the painted city is seen face on (from below its roofs) the whole way down.
 */
const DESCENT = { rise: 12, pullBack: 0.45, orbit: -0.08, lookRise: 6 } as const;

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
  /** Scroll interval (px) of every stop, as measured by ScrollTrigger on the current layout (also handy for debugging). */
  holds: ReadonlyArray<readonly [number, number]>;
  /** Stop coordinate set by the scrubbed timeline: an integer on a stop, `i + eased fraction` while flying. */
  cursor: { readonly s: number };
  /** Intro descent: 1 = high above the serpent, 0 = on the hero stop (tweened by `../motion/intro`). */
  intro: { lift: number };
  /** Scroll position (px) of every stop label on the timeline (debugging). */
  labels(): Record<string, number>;
  /** Applies the pose for the current scroll. Returns false when nothing changed (static mode only). */
  update(time: number, dt: number): boolean;
  resize(width: number, height: number): void;
  dispose(): void;
}

export function createFlight(camera: PerspectiveCamera, options: { reduced: () => boolean; pointer: boolean; fov: number }): Flight {
  const tmp = new Vector3();
  const offset = new Vector3();
  const positions: Vector3[] = [];
  const looks: Vector3[] = [];
  const stopIndex: number[] = [];
  ROUTE.forEach((c, i) => {
    positions.push(point(c.pos, new Vector3()));
    looks.push(point(c.look, new Vector3()));
    if (c.stop !== undefined) stopIndex[c.stop] = i;
  });
  const lastControl = ROUTE.length - 1;
  const lastStop = STOPS.length - 1;
  const posCurve = new CatmullRomCurve3(positions, false, 'centripetal');
  const lookCurve = new CatmullRomCurve3(looks, false, 'centripetal');
  // Arc-length table with the control points on its divisions, and where each stop lies along it (0..1).
  const DIVISIONS_PER_CONTROL = 60;
  posCurve.arcLengthDivisions = lastControl * DIVISIONS_PER_CONTROL;
  const lengths = posCurve.getLengths();
  const total = lengths[lengths.length - 1] || 1;
  const stopU = stopIndex.map((control) => lengths[control * DIVISIONS_PER_CONTROL] / total);

  const state: FlightState = { atmosphere: createAtmosphereState(), focus: new Vector3(), stop: 0, progress: 0 };
  const holds: Array<[number, number]> = STOPS.map(() => [0, 0]);
  const cursor = { s: 0 };
  const intro = { lift: 0 };
  let startDescent = prepareDescent(intro);
  let width = 1;
  let height = 1;
  /** Framing offset and zoom of the current frame, updated in place. */
  const framing: [number, number, number] = [0, 0, 1];
  const wideQuery = matchMedia('(min-width: 901px)');
  /** Static (reduced motion) mode redraws only when the stop or the canvas size changes; -1 forces a redraw. */
  let shownStop = -1;
  let shownWidth = 0;
  let shownHeight = 0;
  let disposed = false;

  // Pointer sway: smoothed so a fast mouse never jerks the shot.
  const pointer = { x: 0, y: 0 };
  const sway = { x: 0, y: 0 };
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    pointer.x = (e.clientX / innerWidth) * 2 - 1;
    pointer.y = (e.clientY / innerHeight) * 2 - 1;
  };
  if (options.pointer) addEventListener('pointermove', onPointer, { passive: true });

  // ── Scroll → stop coordinate ────────────────────────────────────────────────────────────────────────────────────
  let timeline: Timeline | undefined;
  let scrub: ScrollTrigger | null = null;
  /** One passive ScrollTrigger per stop, used only to read the section's scroll range (`start`/`end`). */
  let probes: Array<ScrollTrigger | null> = [];

  /** Hold intervals from the probes, then the timeline rebuilt on them. Runs after every ScrollTrigger refresh. */
  function rebuild(): void {
    const tl = timeline;
    if (!tl) return;
    const vh = innerHeight;
    const max = Math.max(1, ScrollTrigger.maxScroll(window));
    let previousEnd = -Infinity;
    STOPS.forEach((stop, i) => {
      const probe = probes[i];
      const room = previousEnd + MIN_FLIGHT * vh; // always leave room to fly
      let [a, b] = probe ? stop.hold(probe.start, probe.end - probe.start, vh) : [room, room];
      a = Math.max(a, room);
      b = Math.max(b, a);
      holds[i][0] = Math.min(a, max);
      holds[i][1] = Math.min(b, max);
      previousEnd = b;
    });
    holds[0][0] = 0;

    tl.clear();
    STOPS.forEach((stop, i) => {
      tl.addLabel(stop.label, holds[i][0]);
      if (i === lastStop) return;
      const duration = Math.max(holds[i + 1][0] - holds[i][1], 1e-3);
      tl.fromTo(cursor, { s: i }, { s: i + 1, duration, ease: 'none', immediateRender: false }, holds[i][1]);
    });
    tl.set({}, {}, max); // the timeline spans the whole scroll range: its time is the scroll position in px

    // Land on the current scroll position right away (unless the scrub is mid-catch-up: it gets there by itself).
    if (scrub) {
      const catchUp = scrub.getTween();
      if (!catchUp || !catchUp.isActive()) tl.progress(scrub.progress);
    } else {
      tl.time(Math.min(Math.max(scrollY, 0), max), true);
    }
    shownStop = -1;
    // The place labels (src/scripts/motion/places.ts) put the borders between Salta's places on these intervals.
    document.dispatchEvent(new CustomEvent('pl:flight-holds', { detail: { holds: holds.map(([a, b]) => [a, b] as const) } }));
  }

  const mm = gsap.matchMedia();
  mm.add({ motion: MOTION_OK, reduced: REDUCED }, (context) => {
    const reduced = Boolean(context.conditions?.reduced);
    const tl = gsap.timeline({ paused: true });
    timeline = tl;
    probes = STOPS.map((stop) => {
      const section = document.querySelector(stop.selector);
      if (!section) return null;
      // A section pinned by another ScrollTrigger sits in a `.pin-spacer` that carries its whole pinned travel.
      const box = section.parentElement?.classList.contains('pin-spacer') ? section.parentElement : section;
      return ScrollTrigger.create({ trigger: box, start: 'top top', end: 'bottom top', refreshPriority: -1 });
    });
    // Reduced motion: no scrub at all, `update()` seeks the timeline to the raw scroll position.
    scrub = reduced ? null : ScrollTrigger.create({ start: 0, end: 'max', scrub: SCRUB, animation: tl, refreshPriority: -1 });
    ScrollTrigger.addEventListener('refresh', rebuild);
    return () => {
      ScrollTrigger.removeEventListener('refresh', rebuild);
      timeline = undefined;
      scrub = null;
      probes = [];
    };
  });

  // Layout changes that are not window resizes (the `.has-3d` panels, fonts, images, other scripts) move the
  // sections: refresh ScrollTrigger once the page height settles on a new value.
  let refreshedHeight = -1;
  const onRefreshed = () => {
    refreshedHeight = document.documentElement.scrollHeight;
  };
  ScrollTrigger.addEventListener('refresh', onRefreshed);
  let layoutTimer = 0;
  const layoutObserver = new ResizeObserver(() => {
    clearTimeout(layoutTimer);
    layoutTimer = window.setTimeout(() => {
      if (!disposed && document.documentElement.scrollHeight !== refreshedHeight) ScrollTrigger.refresh();
    }, 150);
  });
  layoutObserver.observe(document.body);
  if (document.fonts && document.fonts.status !== 'loaded') {
    void document.fonts.ready.then(() => {
      if (!disposed) ScrollTrigger.refresh();
    });
  }
  ScrollTrigger.refresh(); // measures the probes → `rebuild()`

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
    cursor,
    intro,
    labels: () => ({ ...(timeline?.labels ?? {}) }),
    update(time, dt) {
      const reduced = options.reduced();
      let s = cursor.s;
      if (reduced) {
        // Static: the raw scroll position (no scrub lag), rounded to the nearest stop: cut, never fly.
        if (timeline) timeline.time(MathUtils.clamp(scrollY, 0, timeline.duration()), true);
        s = Math.round(cursor.s);
      }
      s = MathUtils.clamp(s, 0, lastStop);
      const from = Math.min(Math.floor(s), lastStop);
      const eased = s - from;
      const to = Math.min(from + 1, lastStop);

      if (reduced) {
        if (from === shownStop && width === shownWidth && height === shownHeight) return false;
        shownStop = from;
        shownWidth = width;
        shownHeight = height;
      } else {
        shownStop = -1;
        if (startDescent) {
          startDescent(); // first animated frame: the intro descent starts as the canvas appears
          startDescent = null;
        }
      }

      // even pace: the same arc length of the camera path per unit of stop coordinate; the look follows the same spline
      // parameter, so both still pass every control point together
      const t = posCurve.getUtoTmapping(MathUtils.lerp(stopU[from], stopU[to], eased));
      posCurve.getPoint(t, camera.position);
      lookCurve.getPoint(t, state.focus);
      state.stop = from;
      state.progress = eased;

      blendAtmosphere(state.atmosphere, ATMOSPHERES[from], ATMOSPHERES[to], eased);

      // Intro: start above the square and pulled back, then crane down and in onto the stop pose.
      const lift = reduced ? 0 : intro.lift;
      if (lift > 0) {
        offset
          .subVectors(camera.position, state.focus)
          .applyAxisAngle(up, lift * DESCENT.orbit)
          .multiplyScalar(1 + lift * DESCENT.pullBack);
        camera.position.copy(state.focus).add(offset);
        camera.position.y += lift * DESCENT.rise;
        state.focus.y += lift * DESCENT.lookRise;
      }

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
      // and a slide with them: parallax (in the plaza, between the painted layers)
      const slide = MathUtils.lerp(STOPS[from].parallax ?? 0.5, STOPS[to].parallax ?? 0.5, eased);
      camera.position.addScaledVector(tmp.set(1, 0, 0).applyQuaternion(camera.quaternion), sway.x * slide);
      camera.position.y -= sway.y * slide * 0.35;

      const layout = wideQuery.matches ? 'wide' : 'narrow';
      const a = STOPS[from].frame[layout];
      const b = STOPS[to].frame[layout];
      framing[0] = MathUtils.lerp(a[0], b[0], eased);
      framing[1] = MathUtils.lerp(a[1], b[1], eased);
      framing[2] = MathUtils.lerp(a[2] ?? 1, b[2] ?? 1, eased);
      applyFraming();
      camera.updateMatrixWorld();
      return true;
    },
    resize(w, h) {
      width = Math.max(1, w);
      height = Math.max(1, h);
      shownStop = -1;
      const aspect = width / height;
      camera.aspect = aspect;
      // Portrait screens widen the vertical field of view so the horizontal view matches a 16:10 desktop.
      const base = MathUtils.degToRad(options.fov);
      camera.fov = aspect >= 1.6 ? options.fov : Math.min(72, MathUtils.radToDeg(2 * Math.atan((Math.tan(base / 2) * 1.6) / aspect)));
      applyFraming();
      camera.updateProjectionMatrix();
      // The holds follow ScrollTrigger, which refreshes by itself on window resizes.
    },
    dispose() {
      disposed = true;
      removeEventListener('pointermove', onPointer);
      layoutObserver.disconnect();
      clearTimeout(layoutTimer);
      ScrollTrigger.removeEventListener('refresh', onRefreshed);
      gsap.killTweensOf(intro);
      mm.revert(); // kills the probes, the scrub and the timeline
    },
  };
}
