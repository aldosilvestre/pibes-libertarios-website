/**
 * Place labels of the 3D journey (odd/tasks/threejs-gsap.md S12, S14), for src/components/PlaceLabels.astro.
 *
 *  - the flight crosses four places: Ciudad de Salta (stop 0, the hero), Valles (stops 1-2), Quebrada (stops 3-4) and
 *    El fogón (stop 5). The camera enters the next place halfway through the flight between the last stop of one and
 *    the first of the next, so the borders are those midpoints of the flight's timeline. The flight
 *    (src/scripts/3d/flight.ts) announces its stops' scroll intervals with a `pl:flight-holds` event after every
 *    ScrollTrigger refresh; one ScrollTrigger over the whole page then tells which place the scroll is in
 *  - the label of the new place slides in from the left behind a wipe (clip-path), the old one wipes out to the right:
 *    moves and wipes, never an opacity fade. When the 3D landscape mounts (`.has-3d`) the current label wipes in
 *  - reduced motion: the label just changes (no movement); the camera cuts between stops there too
 *  - nothing here imports three.js; without the 3D landscape the labels are not shown at all (CSS)
 */
import { gsap, MOTION_OK, ScrollTrigger } from './gsap';

/** Stop coordinates where the camera crosses into the next place: valles, quebrada, fogón. */
const BORDERS = [0.5, 2.5, 4.5] as const;
const HIDDEN_LEFT = 'inset(0% 100% 0% 0%)';
const HIDDEN_RIGHT = 'inset(0% 0% 0% 100%)';
const SHOWN = 'inset(0% 0% 0% 0%)';

export interface FlightHolds {
  /** Scroll interval (px) of every stop's hold, in stop order. */
  holds: ReadonlyArray<readonly [number, number]>;
}

declare global {
  interface DocumentEventMap {
    'pl:flight-holds': CustomEvent<FlightHolds>;
  }
}

export function initPlaceLabels(root: HTMLElement): void {
  const labels = [...root.querySelectorAll<HTMLElement>('.place-label')];
  if (labels.length !== BORDERS.length + 1) return;
  const html = document.documentElement;
  const motion = matchMedia(MOTION_OK);
  /** Scroll positions (px) of the three borders; unknown until the flight has measured its stops. */
  const borders = BORDERS.map(() => Infinity);
  let current = -1;
  let shown = false;

  const placeAt = (y: number): number => {
    let i = 0;
    while (i < borders.length && y >= borders[i]) i++;
    return i;
  };

  /** Static state: only `index` visible, no transforms (reduced motion, and the start). */
  const settle = (index: number) => {
    labels.forEach((label, i) => {
      gsap.killTweensOf(label);
      gsap.set(label, i === index && shown ? { visibility: 'visible', clipPath: SHOWN, x: 0 } : { visibility: 'hidden', clipPath: HIDDEN_LEFT, x: 0 });
    });
  };

  const wipeIn = (label: HTMLElement) => {
    gsap.killTweensOf(label);
    gsap.fromTo(
      label,
      { visibility: 'visible', clipPath: HIDDEN_LEFT, x: -18 },
      { clipPath: SHOWN, x: 0, duration: 0.7, delay: 0.12, ease: 'power3.out', overwrite: true },
    );
  };
  const wipeOut = (label: HTMLElement) => {
    gsap.killTweensOf(label);
    gsap.to(label, {
      clipPath: HIDDEN_RIGHT,
      x: 18,
      duration: 0.45,
      ease: 'power2.in',
      overwrite: true,
      onComplete: () => gsap.set(label, { visibility: 'hidden', clipPath: HIDDEN_LEFT, x: 0 }),
    });
  };

  const show = (index: number) => {
    if (index === current) return;
    const previous = current;
    current = index;
    if (!shown) return;
    if (!motion.matches) return settle(index);
    if (previous >= 0) wipeOut(labels[previous]);
    wipeIn(labels[index]);
  };

  const update = () => show(placeAt(scrollY));

  // The flight's stops, after each layout refresh: the borders are the middles of the flights between places.
  document.addEventListener('pl:flight-holds', (event) => {
    const { holds } = event.detail;
    BORDERS.forEach((s, k) => {
      const from = Math.floor(s);
      const a = holds[from]?.[1];
      const b = holds[from + 1]?.[0];
      borders[k] = a === undefined || b === undefined ? Infinity : (a + b) / 2;
    });
    update();
  });

  // The labels exist only with the 3D landscape: when it mounts the current one wipes in, when it goes they all go.
  const sync = () => {
    const has3d = html.classList.contains('has-3d');
    if (has3d === shown) return;
    shown = has3d;
    if (!shown) return settle(-1);
    const index = current < 0 ? placeAt(scrollY) : current;
    current = index;
    settle(-1);
    if (motion.matches) wipeIn(labels[index]);
    else settle(index);
  };
  new MutationObserver(sync).observe(html, { attributes: true, attributeFilter: ['class'] });
  motion.addEventListener('change', () => settle(shown ? current : -1));

  settle(-1);
  sync();
  ScrollTrigger.create({ start: 0, end: 'max', onUpdate: update, onRefresh: update });
}
