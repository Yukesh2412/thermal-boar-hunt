import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BoarSimulation } from './BoarSimulation';

describe('BoarSimulation', () => {
  it('spawns sounders and detects anatomical head/vitals hits', () => {
    const sim = new BoarSimulation(() => 0);
    sim.spawnSounder(1, new THREE.Vector3(0, 0, -100), 4);
    expect(sim.boars.length).toBe(4);

    const boar = sim.boars[0];
    boar.heading = 0;
    boar.position.set(0, 0, -80);
    boar.scale = 1.0;

    // Broadside shot directly at vitals sphere (y=0.54, z=-80 + 0.22)
    const start = new THREE.Vector3(-5, 0.54, -79.78);
    const end = new THREE.Vector3(5, 0.54, -79.78);

    const hit = sim.checkBallisticHit(start, end);
    expect(hit).not.toBeNull();
    expect(hit!.boar.id).toBe(boar.id);
    expect(hit!.result.zone).toBe('VITALS');

    sim.applyHit(hit!.boar, hit!.result.zone!, hit!.result.point!);
    expect(boar.state).toBe('DOWNED');
    expect(sim.boars[1].state).toBe('FLEEING');
  });

  it('triggers limping struggle and ground blood spills on limb shots', () => {
    const sim = new BoarSimulation(() => 0);
    sim.spawnSounder(1, new THREE.Vector3(0, 0, -90), 1);
    const boar = sim.boars[0];
    boar.heading = 0;
    boar.position.set(0, 0, -90);
    boar.scale = 1.0;

    // Aim at lower front limbs (y=0.20, z=-90 + 0.28)
    const start = new THREE.Vector3(-4, 0.2, -89.72);
    const end = new THREE.Vector3(4, 0.2, -89.72);
    const hit = sim.checkBallisticHit(start, end);
    expect(hit).not.toBeNull();
    expect(hit!.result.zone).toBe('LIMBS');

    sim.applyHit(hit!.boar, hit!.result.zone!, hit!.result.point!);
    expect(boar.state).toBe('WOUNDED');
    expect(boar.woundKind).toBe('LIMBS');

    for (let i = 0; i < 20; i++) {
      sim.update(0.05);
    }
    expect(sim.bloodSpills.length).toBeGreaterThan(0);
  });

  it('cools downed boars thermally over time', () => {
    const sim = new BoarSimulation(() => 0);
    sim.spawnSounder(1, new THREE.Vector3(0, 0, -80), 1);
    const boar = sim.boars[0];
    boar.state = 'DOWNED';
    const initialTemp = boar.temperature;

    for (let i = 0; i < 100; i++) {
      sim.update(0.1);
    }

    expect(boar.temperature).toBeLessThan(initialTemp);
  });
});
