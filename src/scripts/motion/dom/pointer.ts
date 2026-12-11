/**
 * Pointer microinteractions (S4): magnetic buttons, card lift on hover and the team cards' 3D tilt.
 *
 * Fine pointers only (mouse / trackpad) and never with reduced motion: everything is set up inside one
 * `gsap.matchMedia()` query and its cleanup removes the listeners and inline styles. The effects write the CSS
 * `translate` property or CSS variables, never `transform`, so they compose with the stylesheet's own hover / press
 * transforms and with the entrance tweens instead of overriding them.
 */
import { FINE_POINTER, gsap, MOTION_OK } from '../gsap';

const QUERY = `${MOTION_OK} and ${FINE_POINTER}`;
const EASE = 'power3.out';

const isMouse = (e: PointerEvent) => e.pointerType === 'mouse' || e.pointerType === 'pen';

function onFinePointer(setup: () => () => void): void {
  gsap.matchMedia().add(QUERY, setup);
}

/**
 * Buttons that lean towards the pointer while it is over them and settle back when it leaves. The strength (share of
 * the pointer's offset from the centre) comes from `data-magnetic`, default 0.3.
 */
export function magnetic(elements: Iterable<HTMLElement>): void {
  const list = [...elements];
  if (!list.length) return;
  onFinePointer(() => {
    const cleanups = list.map((el) => {
      const strength = Number(el.dataset.magnetic) || 0.3;
      const pos = { x: 0, y: 0 };
      const apply = () => {
        el.style.translate = `${pos.x.toFixed(2)}px ${pos.y.toFixed(2)}px`;
      };
      const vars = { duration: 0.45, ease: EASE, onUpdate: apply };
      const xTo = gsap.quickTo(pos, 'x', vars);
      const yTo = gsap.quickTo(pos, 'y', vars);
      let cx = 0;
      let cy = 0;
      const enter = (e: PointerEvent) => {
        if (!isMouse(e)) return;
        // centre of the button at rest (the box measured includes the current pull)
        const r = el.getBoundingClientRect();
        cx = r.left + r.width / 2 - pos.x;
        cy = r.top + r.height / 2 - pos.y;
      };
      const move = (e: PointerEvent) => {
        if (!isMouse(e)) return;
        xTo((e.clientX - cx) * strength);
        yTo((e.clientY - cy) * strength);
      };
      const leave = () => {
        xTo(0);
        yTo(0);
      };
      el.addEventListener('pointerenter', enter);
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerleave', leave);
      return () => {
        el.removeEventListener('pointerenter', enter);
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerleave', leave);
        gsap.killTweensOf(pos);
        el.style.removeProperty('translate');
      };
    });
    return () => cleanups.forEach((off) => off());
  });
}

interface LiftOptions {
  /** Pixels the card rises. */
  lift?: number;
  /** Child that turns and grows a little (e.g. an icon). */
  icon?: string;
  /** Icon turn in degrees and scale while hovered. */
  iconTurn?: number;
  iconScale?: number;
  /** Child that nudges right (e.g. a "go" arrow / call to action). */
  nudge?: string;
}

/**
 * Cards rise on hover (CSS `translate: 0 var(--lift)`, so the press `scale` and entrance `transform` still apply),
 * with an optional icon turn and call-to-action nudge.
 */
export function liftOnHover(
  cards: Iterable<HTMLElement>,
  { lift = 6, icon, iconTurn = -8, iconScale = 1.08, nudge }: LiftOptions = {},
): void {
  const list = [...cards];
  if (!list.length) return;
  onFinePointer(() => {
    const cleanups = list.map((card) => {
      const iconEl = icon ? card.querySelector<HTMLElement>(icon) : null;
      const nudgeEl = nudge ? card.querySelector<HTMLElement>(nudge) : null;
      card.style.setProperty('--lift', '0px'); // a defined start value for the tween
      const to = (on: boolean) => {
        const vars = { duration: on ? 0.35 : 0.5, ease: EASE, overwrite: 'auto' as const };
        gsap.to(card, { '--lift': on ? `${-lift}px` : '0px', ...vars });
        if (iconEl) gsap.to(iconEl, { rotate: on ? iconTurn : 0, scale: on ? iconScale : 1, ...vars });
        if (nudgeEl) gsap.to(nudgeEl, { x: on ? 6 : 0, ...vars });
      };
      const enter = (e: PointerEvent) => isMouse(e) && to(true);
      const leave = () => to(false);
      card.addEventListener('pointerenter', enter);
      card.addEventListener('pointerleave', leave);
      return () => {
        card.removeEventListener('pointerenter', enter);
        card.removeEventListener('pointerleave', leave);
        gsap.killTweensOf([card, iconEl, nudgeEl].filter(Boolean));
        card.style.removeProperty('--lift');
        if (iconEl) gsap.set(iconEl, { clearProps: 'transform' });
        if (nudgeEl) gsap.set(nudgeEl, { clearProps: 'transform' });
      };
    });
    return () => cleanups.forEach((off) => off());
  });
}

/**
 * Subtle 3D tilt of a card towards the pointer (`--rx` / `--ry` in degrees, used by the card's CSS transform). The
 * listener sits on the untransformed `host` (the card's <li>) so the hover area never moves under the pointer and a
 * hover flip keyed on the host cannot flicker. GSAP eases the angles, so the CSS needs no transition.
 */
export function tilt(hosts: Iterable<HTMLElement>, cardSelector: string, max = 5): void {
  const list = [...hosts];
  if (!list.length) return;
  onFinePointer(() => {
    const cleanups = list.map((host) => {
      const card = host.querySelector<HTMLElement>(cardSelector);
      if (!card) return () => {};
      const rot = { rx: 0, ry: 0 };
      const apply = () => {
        card.style.setProperty('--rx', `${rot.rx.toFixed(2)}deg`);
        card.style.setProperty('--ry', `${rot.ry.toFixed(2)}deg`);
      };
      const vars = { duration: 0.4, ease: EASE, onUpdate: apply };
      const rxTo = gsap.quickTo(rot, 'rx', vars);
      const ryTo = gsap.quickTo(rot, 'ry', vars);
      const move = (e: PointerEvent) => {
        if (!isMouse(e)) return;
        const r = host.getBoundingClientRect();
        ryTo(((e.clientX - r.left) / r.width - 0.5) * 2 * max);
        rxTo(-((e.clientY - r.top) / r.height - 0.5) * 2 * max);
      };
      const leave = () => {
        rxTo(0);
        ryTo(0);
      };
      host.addEventListener('pointermove', move);
      host.addEventListener('pointerleave', leave);
      return () => {
        host.removeEventListener('pointermove', move);
        host.removeEventListener('pointerleave', leave);
        gsap.killTweensOf(rot);
        card.style.removeProperty('--rx');
        card.style.removeProperty('--ry');
      };
    });
    return () => cleanups.forEach((off) => off());
  });
}
