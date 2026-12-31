import { describe, expect, it } from 'vitest';
import { computeMaxRenderScale } from './RenderScale';

describe('computeMaxRenderScale', () => {
  it('uses the capped device pixel ratio on high-density phones', () => {
    const scale = computeMaxRenderScale(390, 844, 3, true);
    expect(scale).toBeGreaterThan(2);
    expect(scale).toBeLessThanOrEqual(2.5);
    // Backing buffer stays within the mobile pixel budget.
    expect(390 * 844 * scale * scale).toBeLessThanOrEqual(2_000_000 + 1);
  });

  it('renders native 1x desktop displays at CSS resolution', () => {
    expect(computeMaxRenderScale(1920, 1080, 1, false)).toBe(1);
  });

  it('stays crisp on retina desktops but respects the pixel budget', () => {
    const scale = computeMaxRenderScale(1440, 900, 2, false);
    expect(scale).toBeGreaterThan(1.25);
    expect(1440 * 900 * scale * scale).toBeLessThanOrEqual(4_000_000 + 1);
  });

  it('never drops below one CSS pixel on very large canvases', () => {
    expect(computeMaxRenderScale(3840, 2160, 1, false)).toBe(1);
  });
});
