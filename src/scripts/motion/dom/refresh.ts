/**
 * Keeps every ScrollTrigger in step with the one layout change that is not a window resize: the 3D stage adds or
 * removes `html.has-3d` (src/scripts/3d/stage.ts), which changes section heights and paddings (src/styles/world.css),
 * so every start/end measured before it is stale. Imported by each DOM motion module; the observer is set up once.
 */
import { ScrollTrigger } from '../gsap';

let watching = false;

export function watchLayout(): void {
  if (watching) return;
  watching = true;
  const root = document.documentElement;
  let has3d = root.classList.contains('has-3d');
  let queued = 0;
  new MutationObserver(() => {
    const now = root.classList.contains('has-3d');
    if (now === has3d) return; // other classes on <html> do not move anything
    has3d = now;
    cancelAnimationFrame(queued);
    queued = requestAnimationFrame(() => ScrollTrigger.refresh());
  }).observe(root, { attributes: true, attributeFilter: ['class'] });
}
