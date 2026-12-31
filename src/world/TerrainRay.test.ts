import { describe, expect, it } from 'vitest';
import { raycastTerrainDistance } from './TerrainRay';

describe('raycastTerrainDistance', () => {
  it('finds a flat-ground hit directly below the camera', () => {
    const distance = raycastTerrainDistance({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, 900, () => 0);
    expect(distance).toBeCloseTo(10, 1);
  });

  it('returns null when the ray never reaches the ground', () => {
    const distance = raycastTerrainDistance({ x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: -1 }, 900, () => 0);
    expect(distance).toBeNull();
  });

  it('finds an uphill intersection against the analytic height field', () => {
    // Ground rises 0.2 m per metre travelled along -Z.
    const getHeight = (_x: number, z: number) => -z * 0.2;
    const dir = { x: 0, y: -Math.SQRT1_2, z: -Math.SQRT1_2 };
    const distance = raycastTerrainDistance({ x: 0, y: 10, z: 0 }, dir, 900, getHeight);
    const expectedSlopeDistance = 10 / (0.2 * Math.SQRT1_2 + Math.SQRT1_2);
    expect(distance).not.toBeNull();
    expect(distance!).toBeCloseTo(expectedSlopeDistance, 1);
  });

  it('treats an origin already below the surface as an immediate hit', () => {
    expect(
      raycastTerrainDistance({ x: 0, y: -1, z: 0 }, { x: 0, y: -1, z: 0 }, 900, () => 0)
    ).toBe(0);
  });
});
