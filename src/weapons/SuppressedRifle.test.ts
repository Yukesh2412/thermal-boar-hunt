import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { AsmrAudioEngine } from '../audio/AsmrAudioEngine';
import { SuppressedRifle } from './SuppressedRifle';

function makeRifle(): SuppressedRifle {
  return new SuppressedRifle(new THREE.Scene(), new AsmrAudioEngine());
}

function advance(rifle: SuppressedRifle, seconds: number): void {
  const step = 0.02;
  let elapsed = 0;
  while (elapsed < seconds - 1e-6) {
    rifle.update(Math.min(step, seconds - elapsed), () => 0);
    elapsed += step;
  }
}

describe('SuppressedRifle', () => {
  it('auto-cycles the bolt with a realistic shot gap and decrements rounds', () => {
    const rifle = makeRifle();
    expect(rifle.getStatus().chamber).toBe('READY');
    expect(rifle.getStatus().magAmmo).toBe(7);

    expect(rifle.tryFire()).toBe(true);
    expect(rifle.getStatus().magAmmo).toBe(6);
    // Trigger is locked during the post-shot pause / bolt cycle.
    expect(rifle.tryFire()).toBe(false);

    advance(rifle, 0.5);
    expect(rifle.getStatus().chamber).toBe('CYCLING');
    expect(rifle.tryFire()).toBe(false);

    advance(rifle, 0.55);
    expect(rifle.getStatus().chamber).toBe('READY');
    expect(rifle.getStatus().magAmmo).toBe(6);
  });

  it('allows exactly seven shots then auto-reloads after the last cycle', () => {
    const rifle = makeRifle();

    for (let shot = 1; shot <= 7; shot++) {
      expect(rifle.tryFire()).toBe(true);
      expect(rifle.getStatus().magAmmo).toBe(7 - shot);
      advance(rifle, 0.35);
      expect(rifle.tryFire()).toBe(false);
      advance(rifle, 0.65);
      if (shot < 7) {
        expect(rifle.getStatus().chamber).toBe('READY');
      }
    }

    // Last casing ejected, magazine empty: reload starts automatically and is
    // not completed early.
    expect(rifle.getStatus().magAmmo).toBe(0);
    expect(rifle.getStatus().chamber).toBe('RELOADING');
    advance(rifle, 1.0);
    expect(rifle.getStatus().chamber).toBe('RELOADING');
    expect(rifle.tryFire()).toBe(false);
    advance(rifle, 1.0);
    expect(rifle.getStatus().chamber).toBe('RELOADING');
    expect(rifle.getStatus().magAmmo).toBe(0);
    advance(rifle, 0.3);
    expect(rifle.getStatus().chamber).toBe('READY');
    expect(rifle.getStatus().magAmmo).toBe(7);
  });

  it('allows a manual mid-magazine reload and only refills when it finishes', () => {
    const rifle = makeRifle();
    expect(rifle.tryFire()).toBe(true);
    advance(rifle, 1.0);
    expect(rifle.getStatus().chamber).toBe('READY');
    expect(rifle.getStatus().magAmmo).toBe(6);

    rifle.startReload();
    expect(rifle.getStatus().chamber).toBe('RELOADING');
    advance(rifle, 1.0);
    expect(rifle.getStatus().chamber).toBe('RELOADING');
    expect(rifle.getStatus().magAmmo).toBe(6);
    expect(rifle.tryFire()).toBe(false);

    advance(rifle, 1.3);
    expect(rifle.getStatus().chamber).toBe('READY');
    expect(rifle.getStatus().magAmmo).toBe(7);
  });

  it('can reload while the bolt is cycling without leaving the action stuck', () => {
    const rifle = makeRifle();
    expect(rifle.tryFire()).toBe(true);
    advance(rifle, 0.3);
    expect(rifle.getStatus().chamber).toBe('CYCLING');

    rifle.startReload();
    expect(rifle.getStatus().chamber).toBe('RELOADING');
    expect(rifle.tryFire()).toBe(false);
    advance(rifle, 2.3);
    expect(rifle.getStatus().chamber).toBe('READY');
    expect(rifle.getStatus().magAmmo).toBe(7);
  });
});
