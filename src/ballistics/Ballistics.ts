import * as THREE from 'three';
import { BallisticStepResult } from '../types';

export const GRAVITY = 9.81;

// Module-level scratch vectors to eliminate per-step GC allocations
const _relVel = new THREE.Vector3();
const _accel = new THREE.Vector3();
const _d = new THREE.Vector3();
const _f = new THREE.Vector3();
const _zeroWind = new THREE.Vector3(0, 0, 0);

/**
 * Computes the upward pitch angle (radians) required to zero a rifle
 * at `zeroMeters` given muzzle velocity and simplified quadratic drag.
 */
export function computeZeroPitch(
  zeroMeters: number,
  muzzleVelocity: number,
  dragFactor: number
): number {
  if (zeroMeters <= 0 || muzzleVelocity <= 0) return 0;

  let pitch = 0;
  const pos = new THREE.Vector3();
  const vel = new THREE.Vector3();
  for (let iter = 0; iter < 6; iter++) {
    pos.set(0, 0, 0);
    vel.set(0, Math.sin(pitch) * muzzleVelocity, -Math.cos(pitch) * muzzleVelocity);
    const dt = 0.002;
    while (-pos.z < zeroMeters) {
      stepBallisticInPlace(pos, vel, _zeroWind, dragFactor, dt);
      if (pos.y < -50) break;
    }
    pitch -= Math.atan2(pos.y, zeroMeters);
  }
  return pitch;
}

/** Zero-allocation in-place ballistic integrator (symplectic semi-implicit Euler). */
export function stepBallisticInPlace(
  position: THREE.Vector3,
  velocity: THREE.Vector3,
  wind: THREE.Vector3,
  dragFactor: number,
  dt: number
): void {
  _relVel.copy(velocity).sub(wind);
  const speed = _relVel.length();

  _accel.copy(_relVel).multiplyScalar(-dragFactor * speed);
  _accel.y -= GRAVITY;

  velocity.addScaledVector(_accel, dt);
  position.addScaledVector(velocity, dt);
}

/**
 * Advances a projectile by `dt` seconds under gravity, quadratic air drag, and wind.
 */
export function stepBallisticState(
  position: THREE.Vector3,
  velocity: THREE.Vector3,
  wind: THREE.Vector3,
  dragFactor: number,
  dt: number
): BallisticStepResult {
  const nextPos = position.clone();
  const nextVel = velocity.clone();
  stepBallisticInPlace(nextPos, nextVel, wind, dragFactor, dt);

  return {
    position: nextPos,
    velocity: nextVel,
    age: dt,
  };
}

/**
 * Tests segment-sphere intersection, returning the closest hit t in [0, 1] or null.
 */
export function intersectSegmentSphere(
  start: THREE.Vector3,
  end: THREE.Vector3,
  center: THREE.Vector3,
  radius: number
): number | null {
  _d.copy(end).sub(start);
  _f.copy(start).sub(center);

  const a = _d.dot(_d);
  if (a < 1e-10) return null;

  const b = 2 * _f.dot(_d);
  const c = _f.dot(_f) - radius * radius;

  let discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return null;

  discriminant = Math.sqrt(discriminant);
  const t1 = (-b - discriminant) / (2 * a);
  const t2 = (-b + discriminant) / (2 * a);

  if (t1 >= 0 && t1 <= 1) return t1;
  if (t2 >= 0 && t2 <= 1) return t2;
  return null;
}
