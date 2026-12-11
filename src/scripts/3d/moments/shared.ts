/**
 * Lighting terms shared by the hand-patched materials (serpent skin, PL logo, rock sweep): one set of uniform
 * objects, updated once per frame by `world.ts`, that every patched shader references (no per-material copies).
 *
 *  - `uSunView`: direction towards the sun (or the after-glow once it has set) in VIEW space
 *  - `uSunColor`: sun colour × intensity
 *  - `uSkyColor`: hemisphere sky colour, used to tint rims
 *  - `uTime`: scene time in seconds
 */
import { Color, Vector3, type Matrix4 } from 'three';

export const sceneUniforms = {
  uSunView: { value: new Vector3(0, 1, 0) },
  uSunColor: { value: new Color(1, 1, 1) },
  uSkyColor: { value: new Color(0.5, 0.55, 0.8) },
  uTime: { value: 0 },
};

/** Per-frame update; `lightDirection` is the world direction towards the sun. Allocates nothing. */
export function syncSceneUniforms(viewMatrix: Matrix4, lightDirection: Vector3, sunColor: Color, sunIntensity: number, sky: Color, time: number): void {
  sceneUniforms.uSunView.value.copy(lightDirection).transformDirection(viewMatrix);
  sceneUniforms.uSunColor.value.copy(sunColor).multiplyScalar(sunIntensity);
  sceneUniforms.uSkyColor.value.copy(sky);
  sceneUniforms.uTime.value = time;
}

/** Uniform declarations for the patched fragment shaders. */
export const SCENE_PARS = /* glsl */ `
  uniform vec3 uSunView;
  uniform vec3 uSunColor;
  uniform vec3 uSkyColor;
  uniform float uTime;
`;

/**
 * Skin light for organic / lacquered surfaces, added to `outgoingLight` just before `<opaque_fragment>`:
 *  - wrap: light that bleeds past the terminator, tinted warm (a cheap stand-in for subsurface scattering)
 *  - rim: a Fresnel edge, stronger when the sun is behind the surface (back light), tinted by sun and sky
 * `SKIN_WRAP` / `SKIN_RIM` must be defined (floats) by the material.
 */
export const SKIN_LIGHT = /* glsl */ `
  {
    vec3 V = normalize( vViewPosition );
    float ndv = clamp( dot( normal, V ), 0.0, 1.0 );
    float ndl = dot( normal, uSunView );
    float wrap = clamp( ( ndl + 0.5 ) / 1.5, 0.0, 1.0 ) - clamp( ndl, 0.0, 1.0 );
    outgoingLight += diffuseColor.rgb * uSunColor * wrap * vec3( 1.0, 0.42, 0.22 ) * SKIN_WRAP;
    float back = clamp( -dot( V, uSunView ), 0.0, 1.0 );
    float rim = pow( 1.0 - ndv, 3.0 );
    outgoingLight += ( uSunColor * 0.06 * back + uSkyColor * 0.18 ) * rim * SKIN_RIM;
  }
`;
