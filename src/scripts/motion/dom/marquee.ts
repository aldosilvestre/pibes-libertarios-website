/**
 * Yellow marquee (S4) driven by the GSAP ticker: a constant drift whose speed, direction and skew follow the scroll
 * velocity (scrolling down pushes the phrases left, scrolling up pulls them right, a fast flick leans them). The track
 * holds the phrases twice and each phrase carries its own trailing space, so wrapping at exactly half the track width
 * is seamless. Ticks only while the marquee is on screen (and the ticker sleeps with the tab); static without JS or
 * with reduced motion.
 */
import { gsap, ScrollTrigger } from '../gsap';
import { whenMotion } from './reveal';

interface MarqueeOptions {
  /** Base drift in px per second. */
  speed?: number;
}

export function marquee(root: HTMLElement, { speed = 70 }: MarqueeOptions = {}): void {
  const track = root.querySelector<HTMLElement>('.marquee-track');
  if (!track) return;

  whenMotion(() => {
    let half = track.scrollWidth / 2;
    const resize = new ResizeObserver(() => {
      half = track.scrollWidth / 2;
    });
    resize.observe(track);

    const setX = gsap.quickSetter(track, 'x', 'px') as (v: number) => void;
    const setSkew = gsap.quickSetter(track, 'skewX', 'deg') as (v: number) => void;
    const skewOf = gsap.utils.clamp(-10, 10);
    let x = 0;
    let dir = -1; // -1 = drifting left (scrolling down), 1 = right (scrolling up)
    let visible = ScrollTrigger.isInViewport(root);
    const kick = { v: 0 }; // latest scroll velocity in px/s, easing back to 0 once the scroll stops

    ScrollTrigger.create({
      start: 0,
      end: 'max',
      onUpdate(self) {
        dir = self.direction === 1 ? -1 : 1;
        const v = self.getVelocity();
        if (Math.abs(v) > Math.abs(kick.v)) {
          kick.v = v;
          gsap.to(kick, { v: 0, duration: 0.9, ease: 'power3.out', overwrite: true });
        }
      },
    });
    ScrollTrigger.create({
      trigger: root,
      start: 'top bottom',
      end: 'bottom top',
      onToggle: (self) => {
        visible = self.isActive;
      },
    });

    const tick = (_time: number, deltaMs: number) => {
      if (!visible || !half) return;
      const boost = 1 + Math.min(Math.abs(kick.v) / 300, 6);
      x = gsap.utils.wrap(-half, 0, x + (dir * speed * boost * deltaMs) / 1000);
      setX(x);
      setSkew(skewOf(kick.v / 150));
    };
    gsap.ticker.add(tick);

    return () => {
      gsap.ticker.remove(tick);
      resize.disconnect();
      gsap.killTweensOf(kick);
      gsap.set(track, { clearProps: 'transform' });
    };
  });
}
