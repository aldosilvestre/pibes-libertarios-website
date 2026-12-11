/**
 * Sticky header on scroll (S4): it shrinks once the page leaves the top, slides away while reading down and comes back
 * as soon as the reader scrolls up. Transform-only (the header keeps its box, so nothing below moves): the bar rises by
 * `SHRINK` px, the nav drops by half of it to stay centred in what is left and the logo chip scales down.
 *
 * It never hides while the dropdown menu is open or focus is inside it (keyboard users always see where they are).
 * Reduced motion: a plain static sticky header.
 */
import { gsap, ScrollTrigger } from '../gsap';
import { whenMotion } from './reveal';

const SHRINK = 12; // px the bar loses when compact
const COMPACT_AT = 40; // scroll position where it turns compact
const HIDE_AFTER = 240; // never hides above this scroll position
const TOLERANCE = 8; // px of travel before a direction change counts (ignores trackpad jitter)

export function headerOnScroll(header: HTMLElement): void {
  const nav = header.querySelector<HTMLElement>('nav');
  const chip = header.querySelector<HTMLElement>('.logo-chip');
  const toggle = header.querySelector<HTMLElement>('.menu-toggle');

  whenMotion(() => {
    const compact = gsap
      .timeline({ paused: true, defaults: { duration: 0.35, ease: 'power3.out' } })
      .to(header, { y: -SHRINK }, 0)
      .to(nav, { y: SHRINK / 2 }, 0)
      .to(chip, { scale: 0.84 }, 0);

    let isCompact = false;
    const setCompact = (on: boolean) => {
      if (on === isCompact) return;
      isCompact = on;
      if (on) compact.play();
      else compact.reverse();
    };

    let hidden = false;
    const setHidden = (on: boolean) => {
      if (on === hidden) return;
      hidden = on;
      gsap.to(header, { yPercent: on ? -100 : 0, duration: on ? 0.3 : 0.45, ease: on ? 'power2.out' : 'power3.out', overwrite: 'auto' });
    };

    const pinnedOpen = () => toggle?.getAttribute('aria-expanded') === 'true' || header.contains(document.activeElement);
    let anchor = 0; // scroll position of the last direction decision

    ScrollTrigger.create({
      start: 0,
      end: 'max',
      onRefresh: (self) => setCompact(self.scroll() > COMPACT_AT),
      onUpdate(self) {
        const y = self.scroll();
        setCompact(y > COMPACT_AT);
        if (pinnedOpen()) {
          setHidden(false);
          anchor = y;
          return;
        }
        const travel = y - anchor;
        if (Math.abs(travel) < TOLERANCE) return;
        anchor = y;
        if (travel > 0 && y > HIDE_AFTER) setHidden(true);
        else if (travel < 0) setHidden(false);
      },
    });

    const show = () => setHidden(false);
    header.addEventListener('focusin', show);
    toggle?.addEventListener('click', show);
    return () => {
      header.removeEventListener('focusin', show);
      toggle?.removeEventListener('click', show);
      const parts = [header, nav, chip].filter((el): el is HTMLElement => !!el);
      gsap.killTweensOf(parts);
      gsap.set(parts, { clearProps: 'transform' });
    };
  });
}
