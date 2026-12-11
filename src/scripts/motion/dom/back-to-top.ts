/**
 * Floating "back to top" button (src/components/BackToTop.astro).
 *
 *  - Hidden while the hero is still on screen (the reader is already at the top); shown once the page has scrolled past
 *    `SHOW_AFTER` viewport heights. Hidden = moved below the screen edge + `visibility: hidden` + out of the tab order,
 *    so it can neither be seen, clicked nor focused (no opacity fade, odd/tasks/threejs-gsap.md S14).
 *  - Click / Enter: scrolls to the top (smooth, or instant with reduced motion), then moves focus to the skip link's
 *    target so keyboard and screen-reader users land at the start of the page too.
 */
import { gsap, REDUCED, ScrollTrigger } from '../gsap';

const SHOW_AFTER = 0.8; // viewport heights

export function backToTop(button: HTMLAnchorElement): void {
  const reduced = () => matchMedia(REDUCED).matches;
  let shown = true; // the no-JS state; corrected on the first refresh below

  const setShown = (on: boolean, instant = false) => {
    if (on === shown) return;
    shown = on;
    button.classList.toggle('is-hidden', !on);
    button.tabIndex = on ? 0 : -1;
    button.setAttribute('aria-hidden', String(!on));
    gsap.to(button, {
      yPercent: on ? 0 : 160,
      duration: instant || reduced() ? 0 : on ? 0.45 : 0.3,
      ease: on ? 'back.out(1.6)' : 'power2.in',
      overwrite: 'auto',
    });
  };

  const update = (y: number, instant = false) => setShown(y > innerHeight * SHOW_AFTER, instant);

  ScrollTrigger.create({
    start: 0,
    end: 'max',
    onRefresh: (self) => update(self.scroll(), true),
    onUpdate: (self) => update(self.scroll()),
  });
  update(scrollY, true);

  button.addEventListener('click', (event) => {
    event.preventDefault();
    scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' });
    // Land keyboard / screen-reader focus at the top without jumping the scroll back down.
    const header = document.querySelector<HTMLElement>('header');
    const target = header?.querySelector<HTMLElement>('a[href], button') ?? null;
    target?.focus({ preventScroll: true });
  });
}
