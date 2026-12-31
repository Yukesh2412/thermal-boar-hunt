/**
 * Allocation-free analytic rangefinder cast.
 *
 * Replaces raycasting the 160x160 terrain mesh (51,200 triangle tests every
 * 160 ms). A short coarse march followed by bisection on the shared height
 * function is precise to centimeters at the ranges the LRF displays and costs
 * roughly a hundred scalar height evaluations instead of tens of thousands of
 * triangle intersections.
 */
export function raycastTerrainDistance(
  origin: { x: number; y: number; z: number },
  direction: { x: number; y: number; z: number },
  maxDistance: number,
  getHeight: (x: number, z: number) => number
): number | null {
  if (maxDistance <= 0) return null;

  const sampleDelta = (t: number): number => {
    const x = origin.x + direction.x * t;
    const y = origin.y + direction.y * t;
    const z = origin.z + direction.z * t;
    return y - getHeight(x, z);
  };

  let prevT = 0;
  let prevDelta = sampleDelta(0);
  // Camera/tool starts slightly below a steep surface: treat as immediate hit.
  if (prevDelta <= 0) return 0;

  let t = 0;
  while (t < maxDistance) {
    const step = t < 120 ? 3 : t < 360 ? 8 : 15;
    t = Math.min(maxDistance, t + step);
    const delta = sampleDelta(t);

    if (delta <= 0) {
      let lo = prevT;
      let hi = t;
      // Ten iterations resolve a 15 m bracket to ~1.5 cm.
      for (let i = 0; i < 10; i++) {
        const mid = (lo + hi) * 0.5;
        if (sampleDelta(mid) > 0) lo = mid;
        else hi = mid;
      }
      const hit = (lo + hi) * 0.5;
      return hit <= maxDistance ? hit : null;
    }

    prevT = t;
    prevDelta = delta;
  }

  return null;
}
