/**
 * Where the stop cameras stand and look, so scene content can be placed inside their view and can react to how
 * close the flying camera is. The poses come straight from `ROUTE` in `../flight` (the single source of truth for
 * the camera stops); nothing here changes the flight.
 */
import { MathUtils, Matrix4, Vector3, type PerspectiveCamera } from 'three';
import { heightAt } from '../field';
import { ROUTE } from '../flight';

export interface StopView {
  /** Camera position at the stop. */
  readonly eye: Vector3;
  /** Point the stop camera looks at. */
  readonly target: Vector3;
}

type Place = readonly [number, number, number] | { readonly rel: readonly [number, number, number] };

function resolve(p: Place, out: Vector3): Vector3 {
  if ('rel' in p) {
    const [x, z, above] = p.rel;
    return out.set(x, heightAt(x, z) + above, z);
  }
  return out.set(p[0], p[1], p[2]);
}

/** Pose of the camera at stop `index` (see `STOPS` in `../flight`). */
export function stopView(index: number): StopView {
  const control = ROUTE.find((c) => c.stop === index);
  if (!control) throw new Error(`[3d] no camera stop ${index}`);
  const eye = resolve(control.pos as Place, new Vector3());
  // the same soft floor the flight applies, so the pose matches the real camera
  const floor = heightAt(eye.x, eye.z) + 4;
  const d = eye.y - floor;
  eye.y = floor + 0.5 * (d + Math.sqrt(d * d + 9));
  return { eye, target: resolve(control.look as Place, new Vector3()) };
}

const basis = new Matrix4();
const right = new Vector3();
const up = new Vector3();
const back = new Vector3();
const UP = new Vector3(0, 1, 0);

/**
 * World point that the stop camera sees at `ndc` (−1..1, +y up) and `distance` units away, using the live camera's
 * field of view and aspect (set on resize). Build / resize time only.
 */
export function placeInView(out: Vector3, view: StopView, camera: PerspectiveCamera, ndcX: number, ndcY: number, distance: number): Vector3 {
  basis.lookAt(view.eye, view.target, UP);
  basis.extractBasis(right, up, back);
  const tanV = Math.tan(MathUtils.degToRad(camera.fov) / 2);
  const tanH = tanV * camera.aspect;
  return out
    .copy(view.eye)
    .addScaledVector(back, -distance)
    .addScaledVector(right, ndcX * tanH * distance)
    .addScaledVector(up, ndcY * tanV * distance);
}

/** World size of one NDC unit (horizontal, vertical) at `distance` in front of the camera. */
export function ndcScale(camera: PerspectiveCamera, distance: number): { x: number; y: number } {
  const tanV = Math.tan(MathUtils.degToRad(camera.fov) / 2);
  return { x: tanV * camera.aspect * distance, y: tanV * distance };
}

/** 1 when the camera is within `near` of `eye`, 0 beyond `far`, smooth in between. */
export function nearness(camera: PerspectiveCamera, eye: Vector3, near: number, far: number): number {
  const d = camera.position.distanceTo(eye);
  const t = MathUtils.clamp((d - near) / (far - near), 0, 1);
  return 1 - t * t * (3 - 2 * t);
}
