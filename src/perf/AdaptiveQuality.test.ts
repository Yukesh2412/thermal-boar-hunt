import { describe, expect, it } from 'vitest';
import { AdaptiveQuality } from './AdaptiveQuality';

function feed(q: AdaptiveQuality, dt: number, seconds: number, busy = false): number {
  const steps = Math.ceil(seconds / dt);
  let changes = 0;
  for (let i = 0; i < steps; i++) {
    if (q.update(dt, busy).changed) changes++;
  }
  return changes;
}

describe('AdaptiveQuality', () => {
  it('drops a tier after sustained slow frames', () => {
    const q = new AdaptiveQuality({
      scales: [0.65, 0.78, 0.9, 1],
      initialIndex: 2,
      warmupSeconds: 0,
      slowHoldSeconds: 1.2,
    });

    feed(q, 0.025, 1.0);
    expect(q.currentIndex).toBe(2);
    feed(q, 0.025, 0.4);
    expect(q.currentIndex).toBe(1);
  });

  it('ignores a single hitch and tab-switch stalls', () => {
    const q = new AdaptiveQuality({
      scales: [0.65, 0.78, 0.9, 1],
      initialIndex: 2,
      warmupSeconds: 0,
      slowHoldSeconds: 1.2,
    });

    feed(q, 1 / 60, 1.0);
    q.update(0.1);
    feed(q, 1 / 60, 0.5);
    expect(q.currentIndex).toBe(2);

    q.update(2.0);
    feed(q, 0.025, 1.0);
    expect(q.currentIndex).toBe(2);
  });

  it('downshifts when frames are consistently below 4 FPS', () => {
    const q = new AdaptiveQuality({
      scales: [0.65, 0.78, 0.9, 1],
      initialIndex: 2,
      warmupSeconds: 0,
      slowHoldSeconds: 1.2,
    });

    feed(q, 0.3, 1.5);
    expect(q.currentIndex).toBe(1);
  });

  it('climbs after several seconds of headroom and backs off after a failed probe', () => {
    const q = new AdaptiveQuality({
      scales: [0.65, 0.78, 0.9, 1],
      initialIndex: 1,
      warmupSeconds: 0,
      fastHoldSeconds: 3,
      upgradeCooldownSeconds: 10,
    });

    feed(q, 1 / 60, 3.2);
    expect(q.currentIndex).toBe(2);

    // The higher tier cannot hold; it should drop and respect the cooldown.
    feed(q, 0.03, 1.5);
    expect(q.currentIndex).toBe(1);
    feed(q, 1 / 60, 9);
    expect(q.currentIndex).toBe(1);
  });

  it('does not change resolution during busy gameplay', () => {
    const q = new AdaptiveQuality({
      scales: [0.65, 0.78, 0.9, 1],
      initialIndex: 2,
      warmupSeconds: 0,
      slowHoldSeconds: 0.8,
    });

    feed(q, 0.03, 3, true);
    expect(q.currentIndex).toBe(2);
  });
});
