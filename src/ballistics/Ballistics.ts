import * as THREE from 'three';
import { BallisticStepResult } from '../types';

export const GRAVITY = 9.81;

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

  // Iterative refinement including drag so zeroing is accurate at 50-250m
  let pitch = 0;
  for (let iter = 0; iter < 6; iter++) {
    const pos = new THREE.Vector3(0, 0, 0);
    const vel = new THREE.Vector3(
      0,
      Math.sin(pitch) * muzzleVelocity,
      -Math.cos(pitch) * muzzleVelocity
    );
    const dt = 0.002;
    while (-pos.z < zeroMeters) {
      const next = stepBallisticState(pos, vel, new THREE.Vector3(0, 0, 0), dragFactor, dt);
      pos.copy(next.position);
      vel.copy(next.velocity);
      if (pos.y < -50) break;
    }
    // Adjust pitch by height error at zero distance
    pitch -= Math.atan2(pos.y, zeroMeters);
  }
  return pitch;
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
  const relVel = velocity.clone().sub(wind);
  const speed = relVel.length();

  // Quadratic drag acceleration: a_drag = -k * |v_rel| * v_rel
  const accel = relVel.multiplyScalar(-dragFactor * speed);
  accel.y -= GRAVITY;

  const nextVel = velocity.clone().addScaledVector(accel, dt);
  // Semi-implicit Euler (symplectic) for energy stability
  const nextPos = position.clone().addScaledVector(nextVel, dt);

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
  const d = end.clone().sub(start);
  const f = start.clone().sub(center);

  const a = d.dot(d);
  if (a < 1e-10) return null;

  const b = 2 * f.dot(d);
  const c = f.dot(f) - radius * radius;

  let discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return null;

  discriminant = Math.sqrt(discriminant);
  const t1 = (-b - discriminant) / (2 * a);
  const t2 = (-b + discriminant) / (2 * a);

  if (t1 >= 0 && t1 <= 1) return t1;
  if (t2 >= 0 && t2 <= 1) return t2;
  return null;
}
