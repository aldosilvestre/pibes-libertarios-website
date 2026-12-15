/**
 * Section entrances (S3): titles split into words that rise into place, highlights that sweep in like a marker, and
 * staggered reveals for the copy and cards. No opacity fades (S14): everything rises out of a clip wipe (a clip-path
 * that opens downwards while the element moves up; it reaches a little past the box, so hard shadows and accents are
 * never cut, and it is cleared when the element lands).
 *
 * S9 rules: the stylesheet never hides anything; every hidden "from" state below is set by JS inside `whenMotion`, so
 * without JS the page is complete and with reduced motion `gsap.matchMedia()` never runs (or reverts) the setup and
 * the page stays static and visible. Word splitting only wraps words in inline-blocks, so the text does not reflow.
 *
 * SplitText is loaded on first use (`loadSplitText`, odd/tasks/load-time.md S5): a title whose reveal is set up before
 * it arrives waits hidden behind the same clip its words will rise out of, and is split once it is there, its timeline
 * picking up where the reveal has got to (if it never arrives, the title rises out of the clip whole).
 */
import { gsap, loadSplitText, MOTION_OK, ScrollTrigger, splitTextLoaded, type SplitTextPlugin } from '../gsap';
import { watchLayout } from './refresh';

export const EASE_OUT = 'power3.out';
const WORD_STAGGER = 0.06;
/** Clip of a hidden element (nothing shows) and of a landed one (a margin past the box: shadows, accents). */
const CLIPPED = 'inset(0% -12% 100% -12%)';
const OPEN = 'inset(-12% -12% -12% -12%)';

type Setup = (context: gsap.Context) => void | (() => void);

/**
 * Runs `setup` while `query` matches (default: the user did not ask for reduced motion). Every split, tween and
 * ScrollTrigger created inside it is reverted when the query stops matching, which restores the static page.
 */
export function whenMotion(setup: Setup, query: string = MOTION_OK): gsap.MatchMedia {
  watchLayout();
  const mm = gsap.matchMedia();
  mm.add(query, setup);
  return mm;
}

type Targets = Element | null | undefined | Iterable<Element>;

/**
 * Cleanup for a `whenMotion` setup: once its tweens are reverted, hands the animated elements back to the stylesheet
 * (GSAP folds the CSS `translate` / `scale` / `rotate` properties into an inline `transform` while it animates one).
 */
export function handBack(...targets: Targets[]): () => void {
  const els = targets.flatMap((t) => (!t ? [] : t instanceof Element ? [t] : [...t]));
  return () => {
    if (els.length) gsap.set(els, { clearProps: 'transform,opacity,clipPath' });
  };
}

/**
 * Splits `title` into words (SplitText puts the full text in an aria-label and hides the word wrappers from assistive
 * tech) and returns a timeline where the words rise in one after the other; each `.hl` highlight then sweeps in behind
 * its own words. Build it inside `whenMotion` so the split is reverted with the rest.
 */
export function wordsIn(title: HTMLElement): gsap.core.Timeline {
  const tl = gsap.timeline();
  const ready = splitTextLoaded();
  if (ready) {
    addWords(tl, title, ready);
    return tl;
  }
  // SplitText is on its way: meanwhile the title waits behind the clip (and rises out of it whole if it never comes)
  const context = gsap.context(); // the `whenMotion` setup this runs in: the split joins it, so a revert undoes it
  const words = (title.textContent ?? '').trim().split(/\s+/).length;
  tl.fromTo(
    title,
    { clipPath: CLIPPED },
    { clipPath: OPEN, duration: 0.8 + WORD_STAGGER * Math.max(0, words - 1), ease: EASE_OUT, clearProps: 'clipPath' },
    0,
  );
  loadSplitText().then(
    (plugin) => {
      if (context?.isReverted) return;
      const swap = () => {
        // the words take over from the whole-title clip, at the point the reveal has reached (start, middle or end)
        const progress = tl.progress();
        tl.clear();
        gsap.set(title, { clearProps: 'clipPath' });
        addWords(tl, title, plugin);
        if (progress > 0) tl.progress(progress);
      };
      if (context) context.add(swap);
      else swap();
    },
    () => {}, // no SplitText: the title keeps its whole-title wipe
  );
  return tl;
}

/** The word-by-word rise of `title` and its highlight sweeps, added to `tl`. */
function addWords(tl: gsap.core.Timeline, title: HTMLElement, plugin: SplitTextPlugin): void {
  const split = plugin.create(title, { type: 'words', wordsClass: 'split-word' });
  tl.fromTo(
    split.words,
    { yPercent: 55, clipPath: CLIPPED },
    { yPercent: 0, clipPath: OPEN, duration: 0.8, ease: EASE_OUT, stagger: WORD_STAGGER, clearProps: 'transform,clipPath' },
    0,
  );
  for (const hl of title.querySelectorAll<HTMLElement>('.hl')) {
    const first = split.words.findIndex((word) => hl.contains(word));
    if (first < 0) continue;
    const color = getComputedStyle(hl).backgroundColor;
    tl.fromTo(
      hl,
      {
        backgroundColor: 'rgba(0, 0, 0, 0)',
        backgroundImage: `linear-gradient(${color}, ${color})`,
        backgroundRepeat: 'no-repeat',
        backgroundSize: '0% 100%',
      },
      {
        backgroundSize: '100% 100%',
        duration: 0.55,
        ease: 'power2.inOut',
        clearProps: 'backgroundColor,backgroundImage,backgroundRepeat,backgroundSize',
      },
      first * WORD_STAGGER + 0.15,
    );
  }
}

/** Items rise out of a clip wipe one after the other; `clearProps` hands transform/clip back to the stylesheet once they land. */
export function itemsIn(items: gsap.TweenTarget, vars: gsap.TweenVars = {}): gsap.core.Tween {
  const { x = 0, y = 24, ...rest } = vars;
  return gsap.fromTo(
    items,
    { x, y, clipPath: CLIPPED },
    { x: 0, y: 0, clipPath: OPEN, duration: 0.7, ease: EASE_OUT, stagger: 0.08, clearProps: 'transform,clipPath', ...rest },
  );
}

type Maybe = Element | null | undefined;
const present = (list: Maybe[]) => list.filter((el): el is Element => !!el);

interface HeadParts {
  /** Small elements above the title (eyebrow tags): they slide in first. */
  lead?: Maybe[];
  title?: HTMLElement | null;
  /** Elements after the title (paragraphs, notes, dots…): they rise in while the last words land. */
  rest?: Maybe[];
}

/** A heading block as one timeline: lead → title words → rest. Paused by `playOnEnter` (or by the caller). */
export function headIn({ lead = [], title, rest = [] }: HeadParts): gsap.core.Timeline {
  const tl = gsap.timeline();
  const leads = present(lead);
  const after = present(rest);
  let at = 0;
  if (leads.length) {
    tl.add(itemsIn(leads, { x: -20, y: 0, duration: 0.6 }), at);
    at += 0.12;
  }
  if (title) {
    tl.add(wordsIn(title), at);
    at += 0.35;
  }
  if (after.length) tl.add(itemsIn(after, { y: 18 }), at);
  return tl;
}

/** Plays `animation` once `trigger` reaches `start` (also when the page loads already scrolled past it). */
export function playOnEnter(animation: gsap.core.Animation, trigger: Element, start = 'top 82%'): ScrollTrigger {
  return ScrollTrigger.create({ trigger, start, once: true, animation });
}

interface BatchOptions {
  start?: string;
  y?: number;
  x?: number;
  stagger?: number;
}

/**
 * Cards of a grid or list reveal in staggered groups as they scroll in (ScrollTrigger.batch groups the ones entering
 * together, e.g. one row). The from-state is set here, by JS, and the tweens are recorded in `context` so a switch to
 * reduced motion reverts them to the visible stylesheet state.
 */
export function batchIn(items: Element[], context: gsap.Context, { start = 'top 90%', y = 32, x = 0, stagger = 0.08 }: BatchOptions = {}): void {
  if (!items.length) return;
  gsap.set(items, { clipPath: CLIPPED, y, x });
  ScrollTrigger.batch(items, {
    start,
    once: true,
    onEnter: (batch) =>
      context.add(() =>
        gsap.to(batch, {
          clipPath: OPEN,
          y: 0,
          x: 0,
          duration: 0.7,
          ease: EASE_OUT,
          stagger,
          overwrite: true,
          clearProps: 'transform,clipPath',
        }),
      ),
  });
}
