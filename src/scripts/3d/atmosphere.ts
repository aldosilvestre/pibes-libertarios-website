/**
 * Time of day and air along the flight: golden hour in the city, a golden haze over the green valles, red dust in the
 * quebrada with a low raking sun at the carved cliff, blue hour at the camp (odd/tasks/threejs-gsap.md S12).
 * Each waypoint carries one `Atmosphere`; the world blends the two neighbours of the camera position,
 * so sky, light, fog and exposure all move together (one source of truth, no drifting lights).
 */
import { Color, MathUtils } from 'three';

export interface Atmosphere {
  /** Degrees above the horizon. */
  sunElevation: number;
  exposure: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fogColor: number;
  fogDensity: number;
  turbidity: number;
  rayleigh: number;
  mie: number;
  /** 0 = physical sky only, 1 = twilight gradient fully covers it. */
  dusk: number;
  stars: number;
  clouds: number;
  cloudLit: number;
  cloudShade: number;
  /** Warm light of the campfire (0 away from it). */
  fire: number;
  /** Ceiling of the sky's HDR radiance: lower = less glare (and bloom) round the sun. */
  glare: number;
  bloom: number;
}

/** Horizontal direction towards the sun (north-west), fixed for the whole flight. */
const AZIMUTH = Math.atan2(-0.84, -0.55);
export const SUN_HORIZONTAL = { x: Math.cos(AZIMUTH), z: Math.sin(AZIMUTH) } as const;

export const ATMOSPHERES: Atmosphere[] = [
  // 0 hero: golden hour, sun to the left and behind; warm light on the serpent, cool lavender in the shade
  { sunElevation: 2.6, exposure: 0.8, sunColor: 0xffa35c, sunIntensity: 4, hemiSky: 0x8f98d0, hemiGround: 0x6a3f3a, hemiIntensity: 0.85,
    fogColor: 0xd9a2b0, fogDensity: 0.0036, turbidity: 12, rayleigh: 1.2, mie: 0.009, dusk: 0.35, stars: 0, clouds: 0.9, cloudLit: 0xffb783, cloudShade: 0x8a5670, fire: 0, glare: 2.4, bloom: 0.45 },
  // 1 manifesto, valles: looking towards the sun, so less forward (Mie) scattering keeps the glare off the PL emblem;
  // a golden haze over the green valley floor, its bounce light green; the sun a little higher, so it still reaches
  // the valley floor over the ranges
  { sunElevation: 9, exposure: 0.8, sunColor: 0xffb06a, sunIntensity: 4.2, hemiSky: 0x8c96cf, hemiGround: 0x56603a, hemiIntensity: 0.88,
    fogColor: 0xd8b295, fogDensity: 0.0038, turbidity: 11, rayleigh: 1.15, mie: 0.0055, dusk: 0.32, stars: 0, clouds: 0.85, cloudLit: 0xffb07a, cloudShade: 0x8a5a6c, fire: 0, glare: 1.2, bloom: 0.45 },
  // 2 team, valles
  { sunElevation: 8, exposure: 0.8, sunColor: 0xffaa62, sunIntensity: 4.4, hemiSky: 0x8a92cc, hemiGround: 0x545a38, hemiIntensity: 0.84,
    fogColor: 0xd3a990, fogDensity: 0.0038, turbidity: 11, rayleigh: 1.15, mie: 0.009, dusk: 0.36, stars: 0, clouds: 0.88, cloudLit: 0xffa476, cloudShade: 0x80506a, fire: 0, glare: 1.8, bloom: 0.45 },
  // 3 posts, quebrada: red dust in the air, the canyon walls bounce red light into the shade
  { sunElevation: 5, exposure: 0.84, sunColor: 0xffa35c, sunIntensity: 4.7, hemiSky: 0x8a8fc6, hemiGround: 0x7a4232, hemiIntensity: 0.8,
    fogColor: 0xcf9b8a, fogDensity: 0.0036, turbidity: 12, rayleigh: 1.2, mie: 0.009, dusk: 0.42, stars: 0, clouds: 0.9, cloudLit: 0xff9474, cloudShade: 0x70446c, fire: 0, glare: 2.2, bloom: 0.5 },
  // 4 lion, quebrada: the low golden sun rakes the carved wall from the left (a little higher here, so on the steep
  // wall the light comes level or slightly from above, never from below); a natural, not orange, golden light and a
  // weaker cool sky fill, so the shadow sides of the carving's forms stay dark enough to read (S16)
  { sunElevation: 8, exposure: 0.84, sunColor: 0xffc28c, sunIntensity: 5, hemiSky: 0x8f9ad2, hemiGround: 0x5f463a, hemiIntensity: 0.68,
    fogColor: 0xc9988c, fogDensity: 0.0032, turbidity: 11, rayleigh: 1.2, mie: 0.008, dusk: 0.46, stars: 0, clouds: 0.9, cloudLit: 0xff9a78, cloudShade: 0x69406e, fire: 0, glare: 2.2, bloom: 0.4 },
  // 5 community: blue hour, the fire carries the scene
  { sunElevation: -1, exposure: 0.7, sunColor: 0x7d86d8, sunIntensity: 0.35, hemiSky: 0x5e6bb4, hemiGround: 0x2a1c2c, hemiIntensity: 0.9,
    fogColor: 0x5d5486, fogDensity: 0.0075, turbidity: 12, rayleigh: 2, mie: 0.01, dusk: 1, stars: 1, clouds: 0.75, cloudLit: 0xe0708a, cloudShade: 0x2c2650, fire: 1, glare: 2.4, bloom: 0.4 },
];

const NUMERIC = ['sunElevation', 'exposure', 'sunIntensity', 'hemiIntensity', 'fogDensity', 'turbidity', 'rayleigh', 'mie', 'dusk', 'stars', 'clouds', 'fire', 'glare', 'bloom'] as const;
const COLORS = ['sunColor', 'hemiSky', 'hemiGround', 'fogColor', 'cloudLit', 'cloudShade'] as const;

/** Blend of two atmospheres with colours as live `Color` objects (allocated once, reused every frame). */
export interface AtmosphereState extends Record<(typeof NUMERIC)[number], number>, Record<(typeof COLORS)[number], Color> {}

export function createAtmosphereState(): AtmosphereState {
  const state = {} as Record<string, number | Color>;
  for (const k of NUMERIC) state[k] = 0;
  for (const k of COLORS) state[k] = new Color();
  return state as unknown as AtmosphereState;
}

const tmp = new Color();
export function blendAtmosphere(out: AtmosphereState, a: Atmosphere, b: Atmosphere, t: number): void {
  for (const k of NUMERIC) out[k] = MathUtils.lerp(a[k], b[k], t);
  for (const k of COLORS) out[k].setHex(a[k]).lerp(tmp.setHex(b[k]), t);
}
