import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  computeZeroPitch,
  intersectSegmentSphere,
  stepBallisticState,
} from './Ballistics';

describe('Ballistics', () => {
  it('computes a zero pitch that lands near y=0 at zero distance', () => {
    const muzzleVelocity = 760;
    const dragFactor = 0.00055;
    const zeroMeters = 100;

    const pitch = computeZeroPitch(zeroMeters, muzzleVelocity, dragFactor);
    expect(pitch).toBeGreaterThan(0);

    const pos = new THREE.Vector3(0, 0, 0);
    const vel = new THREE.Vector3(
      0,
      Math.sin(pitch) * muzzleVelocity,
      -Math.cos(pitch) * muzzleVelocity
    );

    const dt = 0.001;
    while (-pos.z < zeroMeters) {
      const next = stepBallisticState(pos, vel, new THREE.Vector3(), dragFactor, dt);
      pos.copy(next.position);
      vel.copy(next.velocity);
    }

    expect(Math.abs(pos.y)).toBeLessThan(0.03);
  });

  it('applies gravity drop and wind drift over flight time', () => {
    const pos = new THREE.Vector3(0, 1.5, 0);
    const vel = new THREE.Vector3(0, 0, -400);
    const wind = new THREE.Vector3(4, 0, 0); // 4 m/s crosswind to +X

    for (let i = 0; i < 50; i++) {
      const next = stepBallisticState(pos, vel, wind, 0.0005, 0.01);
      pos.copy(next.position);
      vel.copy(next.velocity);
    }

    expect(pos.y).toBeLessThan(1.5);
    expect(pos.x).toBeGreaterThan(0);
    expect(-pos.z).toBeGreaterThan(150);
  });

  it('detects segment-sphere hit accurately', () => {
    const start = new THREE.Vector3(0, 0, 0);
    const end = new THREE.Vector3(0, 0, -10);
    const center = new THREE.Vector3(0, 0.1, -5);

    const hitT = intersectSegmentSphere(start, end, center, 0.25);
    expect(hitT).not.toBeNull();
    expect(hitT!).toBeGreaterThan(0.45);
    expect(hitT!).toBeLessThan(0.55);

    const missT = intersectSegmentSphere(start, end, new THREE.Vector3(2, 0, -5), 0.25);
    expect(missT).toBeNull();
  });
});
