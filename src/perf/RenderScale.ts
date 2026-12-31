const MOBILE_PIXEL_BUDGET = 2_000_000;
const DESKTOP_PIXEL_BUDGET = 4_000_000;
const MOBILE_DPR_CAP = 2.5;
const DESKTOP_DPR_CAP = 2.0;

/**
 * Computes the maximum crisp render scale in CSS-pixel units.
 *
 * DOM UI is rasterised at the device's native DPR, so rendering the WebGL
 * canvas from a fixed CSS-relative scale made the scene look soft on phones.
 * This starts from the device DPR (capped) and limits the backing buffer by a
 * pixel budget so very large/high-density screens do not allocate an enormous
 * scene target. Adaptive quality then steps this maximum down only if the
 * device cannot sustain frame rate.
 */
export function computeMaxRenderScale(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
  touchDevice: boolean
): number {
  const width = Math.max(1, cssWidth);
  const height = Math.max(1, cssHeight);
  const safeDpr = Math.max(1, Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1);
  const dprCap = Math.min(safeDpr, touchDevice ? MOBILE_DPR_CAP : DESKTOP_DPR_CAP);
  const budget = touchDevice ? MOBILE_PIXEL_BUDGET : DESKTOP_PIXEL_BUDGET;
  const budgetScale = Math.sqrt(budget / (width * height));

  // Never start below 1 CSS pixel per CSS pixel; keep native 1x displays sharp.
  return Math.max(1, Math.min(dprCap, budgetScale));
}
