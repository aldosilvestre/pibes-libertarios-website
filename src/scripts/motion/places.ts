/**
 * Place labels of the 3D journey (odd/tasks/threejs-gsap.md S12, S14), for src/components/PlaceLabels.astro.
 *
 *  - the flight crosses four places: Ciudad de Salta (stop 0, the hero), Valles (stops 1-2), Quebrada (stops 3-4) and
 *    El fogón (stop 5). The camera enters the next place halfway through the flight between the last stop of one and
 *    the first of the next, so the borders are those midpoints of the flight's timeline. The flight
 *    (src/scripts/3d/flight.ts) announces its stops' scroll intervals with a `pl:flight-holds` event after every
 *    ScrollTrigger refresh; one ScrollTrigger over the whole page then tells which place the scroll is in
 *  - the label of the new place slides in behind a wipe (clip-path) once the old one has wiped out of its spot: moves and
 *    wipes, never an opacity fade. When the 3D landscape mounts (`.has-3d`) the current label wipes in
 *  - where: the chip never covers the header, the hero card, a panel or card of the sections, the lion's window or
 *    the solid bars (`OBSTACLES`). The page scrolls through every corner of the screen, so no single spot stays free:
 *    while the page moves the chip checks its spot every frame against those boxes and against where they are heading
 *    (from their speed), wipes out before one reaches it and wipes back in at the first free spot of a short list per
 *    screen size (`SLOTS`): a chip under the header or in the bottom corner, or a narrow tab on the screen's edge
 *  - reduced motion: no slides or wipes, the label just appears, changes or goes (the camera cuts between stops too)
 *  - measuring (odd/tasks/load-time.md S5): the page's boxes are read from the layout only when it may have changed
 *    (the 3D landscape mounting, a ScrollTrigger refresh, a resize, fonts, input), never per frame. Each frame derives
 *    where they are from that and the scroll position: boxes in the page's flow move with the scroll, fixed ones stay,
 *    sticky ones (header, the posts' and the lion's panels, and what they hold) follow their sticking range; on top of
 *    that the transforms GSAP gives them or their parents (read from GSAP's own records: reveals, the header hiding,
 *    the lion's copy, the button to the top) and the posts' track shift (`--tx`, written inline)
 *  - nothing here imports three.js; without the 3D landscape the labels are not shown at all (CSS)
 */
import { gsap, MOTION_OK, ScrollTrigger } from './gsap';

/** Stop coordinates where the camera crosses into the next place: valles, quebrada, fogón. */
const BORDERS = [0.5, 2.5, 4.5] as const;

/** What the chip must never cover: header (and its open menu), hero card and badges, every panel and card, the
 *  lion's window (where the flight frames the carving), and the opaque marquee, support and footer bars. */
const OBSTACLES = [
  'header',
  '#main-menu',
  '.to-top',
  '.hero-copy',
  '.hero-art .logo-big',
  '.hero-art .stamp',
  '.marquee',
  '.m-panel',
  '.team-head',
  '.member',
  '.posts-head',
  '.post',
  '.lion-copy',
  '.lion-art',
  '.c-head',
  '.channel',
  '.more-title',
  '.more a',
  '.socials a',
  '.support',
  'footer',
].join(', ');

/** A spot for the chip: its distance (px) from one side and one edge of the screen; `tab` = vertical edge tab. */
interface Slot {
  readonly side: 'left' | 'right';
  readonly edge: 'top' | 'bottom';
  readonly dx: number;
  readonly dy: number;
  readonly tab: boolean;
}

/** Spots in order of preference, per screen size (the first query that matches). */
const SLOTS: ReadonlyArray<readonly [query: string, slots: readonly Slot[]]> = [
  // phones: a narrow tab on the left edge (under the hero's stamp), clear of the panels' 16 px margin
  [
    '(max-width: 560px)',
    [
      { side: 'left', edge: 'top', dx: 0, dy: 132, tab: true },
      { side: 'left', edge: 'bottom', dx: 0, dy: 24, tab: true },
    ],
  ],
  // tablets: under the hero's stamp on the left, else the right corners, else a tab on either edge
  [
    '(max-width: 900px)',
    [
      { side: 'left', edge: 'top', dx: 12, dy: 132, tab: false },
      { side: 'right', edge: 'top', dx: 16, dy: 92, tab: false },
      { side: 'right', edge: 'bottom', dx: 16, dy: 16, tab: false },
      { side: 'left', edge: 'bottom', dx: 12, dy: 16, tab: false },
      { side: 'right', edge: 'top', dx: 0, dy: 92, tab: true },
      { side: 'left', edge: 'top', dx: 0, dy: 92, tab: true },
    ],
  ],
  // desktop: under the header on the right, else the bottom right corner, else a tab on the right edge, else the
  // same on the left (where the lion's copy leaves the right side no room on narrow desktops)
  [
    'all',
    [
      { side: 'right', edge: 'top', dx: 16, dy: 90, tab: false },
      { side: 'right', edge: 'bottom', dx: 16, dy: 24, tab: false },
      { side: 'right', edge: 'top', dx: 0, dy: 90, tab: true },
      { side: 'left', edge: 'top', dx: 16, dy: 90, tab: false },
      { side: 'left', edge: 'bottom', dx: 16, dy: 24, tab: false },
      { side: 'left', edge: 'top', dx: 0, dy: 90, tab: true },
    ],
  ],
];

/** Slide (px) along the reading direction while the label wipes in (from before its spot) and out (past it). */
const SLIDE = 12;
/** The panels' and cards' hard shadow (world.css `--panel-edge`: 8 px offset + 2 px edge) counts as part of them. */
const SHADOW = 10;
const IN = { delay: 0.12, duration: 0.6 };
const OUT = 0.3;
/** After the chip leaves a spot that is getting covered it waits this long (s) before it comes back (no flicker). */
const REST = 0.35;
/** How long (s) the page is watched after the last scroll, resize or input: scrubbed tweens have settled by then. */
const WATCH = 2.5;
/** Look-ahead (s) without motion: the page may move a frame before the next check, so a box this close counts. */
const LEAD = 0.1;

const SHOWN = 'inset(0% 0% 0% 0%)';
/** The chip wipes in from its left and out at its right; the tab, read top to bottom, from its top to its bottom. */
const CLIP = {
  chip: { from: 'inset(0% 100% 0% 0%)', to: 'inset(0% 0% 0% 100%)' },
  tab: { from: 'inset(0% 0% 100% 0%)', to: 'inset(100% 0% 0% 0%)' },
} as const;

interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}

/** Sticking range of a sticky element: where it sits unstuck (document px), its `top`, how far it can be pushed down. */
interface Sticky {
  natural: number;
  top: number;
  reach: number;
}

/** An obstacle's box as measured, without the transforms its chain had then, and how it moves. */
interface Geometry {
  /** 'flow': `t` in document px; 'fixed': `t` in viewport px; 'sticky': `t` relative to its sticky element's top. */
  mode: 'flow' | 'fixed' | 'sticky';
  sticky?: Sticky;
  l: number;
  t: number;
  w: number;
  h: number;
  /** The element and its ancestors: GSAP transforms and an inline `--tx` on any of them move the box. */
  chain: HTMLElement[];
}

/** GSAP's record of an element's transform (CSSPlugin keeps x / y as strings with units, the percentages as numbers). */
type TransformCache = { x?: string | number; y?: string | number; xPercent?: number; yPercent?: number };

/** Top (viewport px) of a sticky element at scroll position `y`. */
const stickyTop = ({ natural, top, reach }: Sticky, y: number) => natural - y + Math.min(Math.max(0, top - (natural - y)), reach);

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
  const queries = SLOTS.map(([query, slots]) => [query === 'all' ? null : matchMedia(query), slots] as const);
  const slots = () => queries.find(([query]) => !query || query.matches)![1];
  /** Scroll positions (px) of the three borders; unknown until the flight has measured its stops. */
  const borders = BORDERS.map(() => Infinity);
  let current = -1;
  let shown = false;

  const placeAt = (y: number): number => {
    let i = 0;
    while (i < borders.length && y >= borders[i]) i++;
    return i;
  };

  // ── Where the labels are ────────────────────────────────────────────────────────────────────────────────────
  /** Spot of every label on screen (shown, wiping in or wiping out). */
  const at = new Map<HTMLElement, Slot>();
  const leaving = new Set<HTMLElement>();
  /** Size (px) of each label as a chip [0] and as a tab [1]; measured when needed, cleared on resize / font load. */
  const sizes = new Map<HTMLElement, Array<readonly [number, number]>>();

  const size = (label: HTMLElement, tab: boolean): readonly [number, number] => {
    let known = sizes.get(label);
    if (!known) sizes.set(label, (known = []));
    const k = tab ? 1 : 0;
    if (!known[k]) {
      const was = label.classList.contains('is-tab');
      label.classList.toggle('is-tab', tab);
      known[k] = [label.offsetWidth, label.offsetHeight];
      label.classList.toggle('is-tab', was);
    }
    return known[k];
  };

  /** Box the label covers at `slot`, including the slide of its wipes. */
  const boxAt = (label: HTMLElement, slot: Slot): Box => {
    const [w, h] = size(label, slot.tab);
    const l = slot.side === 'left' ? slot.dx : viewWidth - slot.dx - w;
    const t = slot.edge === 'top' ? slot.dy : viewHeight - slot.dy - h;
    const sx = motion.matches && !slot.tab ? SLIDE : 0;
    const sy = motion.matches && slot.tab ? SLIDE : 0;
    return { l: l - sx, t: t - sy, r: l + w + sx, b: t + h + sy };
  };

  const hide = (label: HTMLElement) => {
    gsap.killTweensOf(label);
    at.delete(label);
    leaving.delete(label);
    gsap.set(label, { visibility: 'hidden', clipPath: CLIP.chip.from, x: 0, y: 0 });
  };

  const enter = (label: HTMLElement, slot: Slot) => {
    gsap.killTweensOf(label);
    leaving.delete(label);
    label.classList.toggle('is-tab', slot.tab);
    label.dataset.side = slot.side;
    gsap.set(label, {
      left: slot.side === 'left' ? slot.dx : 'auto',
      right: slot.side === 'right' ? slot.dx : 'auto',
      top: slot.edge === 'top' ? slot.dy : 'auto',
      bottom: slot.edge === 'bottom' ? slot.dy : 'auto',
    });
    at.set(label, slot);
    if (!motion.matches) {
      gsap.set(label, { visibility: 'visible', clipPath: SHOWN, x: 0, y: 0 });
      return;
    }
    const axis = slot.tab ? 'y' : 'x';
    gsap.fromTo(
      label,
      { visibility: 'visible', clipPath: (slot.tab ? CLIP.tab : CLIP.chip).from, x: 0, y: 0, [axis]: -SLIDE },
      { clipPath: SHOWN, [axis]: 0, duration: IN.duration, delay: IN.delay, ease: 'power3.out', overwrite: true },
    );
  };

  const leave = (label: HTMLElement) => {
    const slot = at.get(label);
    if (!slot || leaving.has(label)) return;
    if (!motion.matches) return hide(label);
    gsap.killTweensOf(label);
    leaving.add(label);
    gsap.to(label, {
      clipPath: (slot.tab ? CLIP.tab : CLIP.chip).to,
      [slot.tab ? 'y' : 'x']: SLIDE,
      duration: OUT,
      ease: 'power2.in',
      overwrite: true,
      onComplete: () => hide(label),
    });
  };

  // ── What it must keep off: the boxes on the page and where they are heading ─────────────────────────────────
  let obstacles: HTMLElement[] = [];
  let boxes: Array<Box | null> = [];
  /** Speed (px/s) of each box, x and y. */
  let speeds: Array<[number, number]> = [];
  /** Each obstacle's geometry, read from the layout by `measureLayout` (null: not rendered). */
  let geometry: Array<Geometry | null> = [];
  /** Size (px) of the labels' layer (the viewport), read with the layout. */
  let viewWidth = innerWidth;
  let viewHeight = innerHeight;
  /** The layout may have changed: read it again before the next frame's check. */
  let stale = true;
  /** Size of each moved element (for GSAP's percentage moves), read with the layout. */
  let sizesOf = new Map<HTMLElement, readonly [number, number]>();
  /** Elements that carried an inline `--tx` (the posts' track) when the layout was read. */
  let shifted = new Set<HTMLElement>();
  /** Per frame: how far each element of the chains is moved now (x, y). */
  const moved = new Map<HTMLElement, readonly [number, number]>();

  /** How far GSAP's transform and an inline `--tx` move `el` now (no layout read: GSAP's records, inline style). */
  const moveOf = (el: HTMLElement): readonly [number, number] => {
    let known = moved.get(el);
    if (known) return known;
    let x = 0;
    let y = 0;
    const cache = (el as HTMLElement & { _gsap?: TransformCache })._gsap;
    if (cache && 'x' in cache) {
      const [w, h] = sizesOf.get(el) ?? [0, 0];
      x = (parseFloat(String(cache.x)) || 0) + ((cache.xPercent || 0) * w) / 100;
      y = (parseFloat(String(cache.y)) || 0) + ((cache.yPercent || 0) * h) / 100;
    }
    if (shifted.has(el)) x += parseFloat(el.style.getPropertyValue('--tx')) || 0;
    known = [x, y];
    moved.set(el, known);
    return known;
  };

  const chainMove = (chain: HTMLElement[]): [number, number] => {
    let x = 0;
    let y = 0;
    for (const el of chain) {
      const [dx, dy] = moveOf(el);
      x += dx;
      y += dy;
    }
    return [x, y];
  };

  /**
   * Reads the obstacles' boxes from the layout (a forced layout: only when it may have changed, see `stale`) and keeps
   * them without the transforms their chains have now, with how each one moves with the scroll.
   */
  const measureLayout = () => {
    stale = false;
    viewWidth = root.clientWidth;
    viewHeight = root.clientHeight;
    sizesOf = new Map();
    shifted = new Set();
    moved.clear();
    const positions = new Map<Element, string>();
    const positionOf = (el: Element) => {
      let p = positions.get(el);
      if (p === undefined) positions.set(el, (p = getComputedStyle(el).position));
      return p;
    };
    const stickies = new Map<HTMLElement, Sticky>();
    const stickyOf = (el: HTMLElement): Sticky => {
      let known = stickies.get(el);
      if (known) return known;
      const style = getComputedStyle(el);
      const top = parseFloat(style.top) || 0;
      // where it sits unstuck: its box with the sticking turned off for a moment (no paint happens in between)
      const was = el.style.position;
      el.style.position = 'static';
      const natural = el.getBoundingClientRect().top + scrollY - moveOf(el)[1];
      el.style.position = was;
      const parent = el.parentElement;
      let end = Infinity;
      if (parent) {
        const ps = getComputedStyle(parent);
        end = parent.getBoundingClientRect().bottom + scrollY - (parseFloat(ps.paddingBottom) || 0) - (parseFloat(ps.borderBottomWidth) || 0);
      }
      known = { natural, top, reach: Math.max(0, end - natural - el.offsetHeight) };
      stickies.set(el, known);
      return known;
    };
    // what GSAP may move: every element of the chains with its size, the ones with an inline track shift
    const chains = obstacles.map((el) => {
      const chain: HTMLElement[] = [];
      for (let node: HTMLElement | null = el; node && node !== document.body && node !== html; node = node.parentElement) chain.push(node);
      return chain;
    });
    for (const chain of chains) {
      for (const node of chain) {
        if (sizesOf.has(node)) continue;
        sizesOf.set(node, [node.offsetWidth, node.offsetHeight]);
        if (node.style.getPropertyValue('--tx')) shifted.add(node);
      }
    }
    const y = scrollY;
    geometry = obstacles.map((el, i) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      const chain = chains[i];
      const [mx, my] = chainMove(chain);
      const anchor = chain.find((node) => positionOf(node) === 'fixed' || positionOf(node) === 'sticky');
      const l = r.left - mx;
      const base = { l, w: r.width, h: r.height, chain };
      if (!anchor) return { ...base, mode: 'flow' as const, t: r.top - my + y };
      if (positionOf(anchor) === 'fixed') return { ...base, mode: 'fixed' as const, t: r.top - my };
      const sticky = stickyOf(anchor);
      return { ...base, mode: 'sticky' as const, sticky, t: r.top - my - stickyTop(sticky, y) };
    });
    moved.clear();
  };

  /** Where an obstacle is now: its geometry at the current scroll position, moved as its chain is moved now. */
  const boxNow = (g: Geometry, y: number): Box => {
    const [mx, my] = chainMove(g.chain);
    const top = g.mode === 'flow' ? g.t - y : g.mode === 'fixed' ? g.t : stickyTop(g.sticky!, y) + g.t;
    const l = g.l + mx;
    const t = top + my;
    return { l, t, r: l + g.w, b: t + g.h };
  };

  /** ScrollTrigger's scroll position, read fresh only after a scroll event (reading it can force a layout). */
  const scrollPosition = ScrollTrigger.getScrollFunc(window);

  const measure = (dt: number) => {
    if (stale) measureLayout();
    moved.clear();
    const y = scrollPosition();
    const jumpX = viewWidth / 2;
    const jumpY = viewHeight / 2;
    obstacles.forEach((_, i) => {
      const g = geometry[i];
      const before = boxes[i];
      const v = speeds[i];
      if (!g) {
        boxes[i] = null;
        v[0] = v[1] = 0;
        return;
      }
      const r = boxNow(g, y);
      const dx = before ? r.l - before.l : 0;
      const dy = before ? r.t - before.t : 0;
      if (!before || dt <= 0 || Math.abs(dx) > jumpX || Math.abs(dy) > jumpY) {
        // first sight, or a jump (anchor link, resize): nothing to extrapolate
        v[0] = v[1] = 0;
      } else {
        // a speed-up counts at once, a slow-down eases off over a few frames
        const vx = dx / dt;
        const vy = dy / dt;
        v[0] = Math.abs(vx) >= Math.abs(v[0]) ? vx : v[0] * 0.5 + vx * 0.5;
        v[1] = Math.abs(vy) >= Math.abs(v[1]) ? vy : v[1] * 0.5 + vy * 0.5;
      }
      boxes[i] = r;
    });
  };

  /** True when a box (with its hard shadow) covers `box` now or will within `ahead` seconds at its current speed. */
  const blocked = (box: Box, ahead: number): boolean =>
    boxes.some((o, i) => {
      if (!o) return false;
      const [vx, vy] = speeds[i];
      const l = Math.min(o.l, o.l + vx * ahead);
      const r = Math.max(o.r, o.r + vx * ahead) + SHADOW;
      const t = Math.min(o.t, o.t + vy * ahead);
      const b = Math.max(o.b, o.b + vy * ahead) + SHADOW;
      return Math.min(box.r, r) > Math.max(box.l, l) && Math.min(box.b, b) > Math.max(box.t, t);
    });

  /** True when another label on screen (shown or wiping out) covers `box`. */
  const overLabel = (box: Box, self: HTMLElement): boolean => {
    for (const [other, slot] of at) {
      if (other === self) continue;
      const o = boxAt(other, slot);
      if (Math.min(box.r, o.r) > Math.max(box.l, o.l) && Math.min(box.b, o.b) > Math.max(box.t, o.t)) return true;
    }
    return false;
  };

  // ── Every frame while the page moves ───────────────────────────────────────────────────────────────────────
  let ticking = false;
  let last = 0;
  let watchUntil = 0;
  let restUntil = 0;
  /** Spot the previous place's label had: the new one takes it when it fits there. */
  let prefer: Slot | null = null;

  const tick = () => {
    const now = performance.now() / 1000;
    if (!shown || now > watchUntil) {
      gsap.ticker.remove(tick);
      ticking = false;
      return;
    }
    measure(last ? now - last : 0);
    last = now;
    const label = labels[current] as HTMLElement | undefined;
    // Labels on screen: off at once if something already covers them; the current one wipes out when something
    // would reach it before its wipe-out is over.
    for (const [l, slot] of at) {
      const box = boxAt(l, slot);
      if (blocked(box, 0)) {
        hide(l);
        if (l === label) restUntil = now + REST;
      } else if (l === label && !leaving.has(l) && blocked(box, motion.matches ? OUT + LEAD : LEAD)) {
        leave(l);
        restUntil = now + REST;
      }
    }
    // The current label comes in at the first spot that stays free while it wipes in, and not over a label that is
    // still wiping out there (the new place's label takes the old one's spot once it has gone: no two chips at once).
    if (label && (!at.has(label) || leaving.has(label)) && now >= restUntil) {
      const ahead = motion.matches ? IN.delay + IN.duration + 0.3 : 2 * LEAD;
      const fits = (slot: Slot | null): slot is Slot => !!slot && !blocked(boxAt(label, slot), ahead);
      const waitForOld = fits(prefer) && overLabel(boxAt(label, prefer), label);
      const free = waitForOld ? undefined : [prefer, ...slots()].find((slot): slot is Slot => fits(slot) && !overLabel(boxAt(label, slot), label));
      if (free) {
        enter(label, free);
        prefer = null;
      }
    }
  };

  const poke = () => {
    watchUntil = performance.now() / 1000 + WATCH;
    if (!shown || ticking) return;
    ticking = true;
    last = 0;
    gsap.ticker.add(tick);
  };
  /** The layout may have changed (not just the scroll position): read the boxes again on the next check. */
  const relayout = () => {
    stale = true;
    poke();
  };

  // ── The place the scroll is in ─────────────────────────────────────────────────────────────────────────────
  const show = (index: number) => {
    if (index === current) return;
    const previous = labels[current] as HTMLElement | undefined;
    current = index;
    if (!shown) return;
    prefer = (previous && at.get(previous)) || null;
    if (previous) leave(previous);
    restUntil = 0;
    poke();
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
    labels.forEach(hide);
    if (!shown) return;
    if (!obstacles.length) {
      obstacles = [...document.querySelectorAll<HTMLElement>(OBSTACLES)];
      boxes = obstacles.map(() => null);
      speeds = obstacles.map(() => [0, 0]);
    }
    stale = true;
    sizes.clear();
    current = placeAt(scrollY);
    prefer = null;
    restUntil = 0;
    poke();
  };
  new MutationObserver(sync).observe(html, { attributes: true, attributeFilter: ['class'] });
  motion.addEventListener('change', () => {
    labels.forEach(hide);
    relayout();
  });

  // Anything that can move the page's boxes wakes the watch up: the scroll only moves them (derived each frame),
  // the rest may change the layout (read again). A resize keeps the label where it is unless the screen size changed
  // its list of spots (phones resize while scrolling when the address bar folds away).
  let list = slots();
  addEventListener('scroll', poke, { passive: true });
  addEventListener('resize', () => {
    sizes.clear();
    if (slots() !== list) {
      list = slots();
      labels.forEach(hide);
    }
    relayout();
  });
  for (const type of ['pointerdown', 'click', 'keydown', 'focusin'] as const) addEventListener(type, relayout, { passive: true });
  document.fonts?.addEventListener('loadingdone', () => {
    sizes.clear();
    relayout();
  });
  ScrollTrigger.addEventListener('refresh', relayout);

  labels.forEach(hide);
  sync();
  ScrollTrigger.create({ start: 0, end: 'max', onUpdate: update, onRefresh: update });
}
