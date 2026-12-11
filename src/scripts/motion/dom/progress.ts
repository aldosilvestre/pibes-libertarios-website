/**
 * Reading-progress bar via ScrollTrigger (S4): scaleX follows the whole page's scroll progress. It mirrors the scroll
 * position instead of decorating it, so it also runs with reduced motion. Without JS it stays at its CSS width 0.
 */
import { gsap, ScrollTrigger } from '../gsap';
import { watchLayout } from './refresh';

export function scrollProgress(bar: HTMLElement): void {
  watchLayout();
  const setScale = gsap.quickSetter(bar, 'scaleX') as (v: number) => void;
  ScrollTrigger.create({
    start: 0,
    end: 'max',
    onUpdate: (self) => setScale(self.progress),
    onRefresh: (self) => setScale(self.progress),
  });
}
