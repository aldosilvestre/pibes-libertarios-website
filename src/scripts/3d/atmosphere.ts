/**
 * Time of day along the flight: golden hour at the summit, a low raking sun at the cliff, blue hour at the camp.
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
  // 1 manifesto: looking towards the sun, so less forward (Mie) scattering keeps the glare off the PL emblem
  { sunElevation: 2.1, exposure: 0.8, sunColor: 0xff9a52, sunIntensity: 4.2, hemiSky: 0x8a92cf, hemiGround: 0x68403d, hemiIntensity: 0.85,
    fogColor: 0xd49fb0, fogDensity: 0.0042, turbidity: 12, rayleigh: 1.2, mie: 0.0055, dusk: 0.35, stars: 0, clouds: 0.9, cloudLit: 0xffa874, cloudShade: 0x84506c, fire: 0, glare: 1.2, bloom: 0.45 },
  // 2 team
  { sunElevation: 1.7, exposure: 0.82, sunColor: 0xff9248, sunIntensity: 4.6, hemiSky: 0x868ecb, hemiGround: 0x663c40, hemiIntensity: 0.8,
    fogColor: 0xcf98ab, fogDensity: 0.004, turbidity: 12, rayleigh: 1.2, mie: 0.009, dusk: 0.4, stars: 0, clouds: 0.9, cloudLit: 0xff9a72, cloudShade: 0x7c4a6c, fire: 0, glare: 1.8, bloom: 0.45 },
  // 3 posts
  { sunElevation: 1.2, exposure: 0.84, sunColor: 0xff8a44, sunIntensity: 5, hemiSky: 0x838bc8, hemiGround: 0x62383f, hemiIntensity: 0.78,
    fogColor: 0xcb92a8, fogDensity: 0.0038, turbidity: 12, rayleigh: 1.2, mie: 0.009, dusk: 0.45, stars: 0, clouds: 0.9, cloudLit: 0xff8e72, cloudShade: 0x70446c, fire: 0, glare: 2.2, bloom: 0.5 },
  // 4 lion: low sun raking across the carved wall
  { sunElevation: 0.8, exposure: 0.85, sunColor: 0xffa458, sunIntensity: 5.5, hemiSky: 0x8a92d0, hemiGround: 0x5a3a42, hemiIntensity: 0.75,
    fogColor: 0xc98aa6, fogDensity: 0.0034, turbidity: 12, rayleigh: 1.2, mie: 0.009, dusk: 0.5, stars: 0, clouds: 0.9, cloudLit: 0xff8470, cloudShade: 0x69406e, fire: 0, glare: 2.4, bloom: 0.5 },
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
