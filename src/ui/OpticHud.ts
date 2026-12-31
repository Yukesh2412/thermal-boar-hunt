import { RifleStatus, ThermalPalette } from '../types';

const PALETTE_LABELS: Record<ThermalPalette, string> = {
  [ThermalPalette.WhiteHot]: 'WH',
  [ThermalPalette.BlackHot]: 'BH',
  [ThermalPalette.Ironbow]: 'IR',
};

export class OpticHud {
  private container: HTMLDivElement;
  private topEl: HTMLDivElement;
  private bottomEl: HTMLDivElement;
  private nucEl: HTMLDivElement;
  private lastTop = '';
  private lastBottom = '';
  private lastNucVisible = false;
  private visible = false;
  private lastPalette = -1;
  private lastZoom = Number.NaN;
  private lastAmmoType = '';
  private lastZero = Number.NaN;
  private lastHold = false;
  private lastLrf: number | null | undefined = undefined;
  private lastChamber = '';
  private lastMagAmmo = -1;
  private lastMagCapacity = -1;
  private lastWind = Number.NaN;

  constructor(isTouchDevice = false) {
    this.container = document.createElement('div');
    this.container.id = 'optic-hud';
    // Keep the readout at the very bottom (like desktop). On touch screens it
    // is compacted horizontally into the free gap between the left/right thumb
    // clusters instead of being lifted up into the scope/reticle view.
    const bottomPadding = isTouchDevice
      ? 'max(6px, env(safe-area-inset-bottom))'
      : 'max(14px, env(safe-area-inset-bottom))';
    this.container.style.cssText = `
      position: fixed;
      inset: 0;
      pointer-events: none;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      align-items: center;
      padding: max(12px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) ${bottomPadding} max(12px, env(safe-area-inset-left));
      opacity: 0;
      visibility: hidden;
      font-family: 'Courier New', Courier, monospace;
      font-size: clamp(9px, 2.2vw, 12px);
      letter-spacing: clamp(0.05em, 0.25vw, 0.12em);
      color: rgba(218, 232, 238, 0.85);
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
      z-index: 4;
    `;

    this.topEl = document.createElement('div');
    this.topEl.style.cssText =
      'display: flex; flex-wrap: wrap; justify-content: center; gap: clamp(6px, 2vw, 20px); background: rgba(6, 9, 11, 0.45); padding: 4px 10px; border: 1px solid rgba(218,232,238,0.14); max-width: 94vw; text-align: center;';

    this.nucEl = document.createElement('div');
    this.nucEl.textContent = 'NUC';
    this.nucEl.style.cssText =
      'opacity: 0; transition: opacity 80ms; font-size: 11px; padding: 2px 8px; background: rgba(220, 70, 50, 0.35); border: 1px solid rgba(240, 100, 80, 0.6);';

    this.bottomEl = document.createElement('div');
    this.bottomEl.style.cssText = isTouchDevice
      ? [
          'display: flex',
          'justify-content: center',
          'white-space: nowrap',
          'background: rgba(6, 9, 11, 0.55)',
          'padding: 2px 5px',
          'border: 1px solid rgba(218,232,238,0.14)',
          'font-size: clamp(8px, 2.05vw, 11px)',
          'letter-spacing: 0.02em',
          'line-height: 1.25',
          // Left cluster is 32px wider than the right FIRE cluster, so shift
          // the bar 16px right to sit exactly in the inter-cluster gap.
          'position: relative',
          'left: 16px',
        ].join(';')
      : 'display: flex; flex-wrap: wrap; justify-content: center; gap: clamp(6px, 2vw, 20px); background: rgba(6, 9, 11, 0.45); padding: 4px 10px; border: 1px solid rgba(218,232,238,0.14); max-width: 68vw; text-align: center;';

    this.container.appendChild(this.topEl);
    this.container.appendChild(this.nucEl);
    this.container.appendChild(this.bottomEl);
    document.body.appendChild(this.container);
  }

  public setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    this.container.style.opacity = visible ? '1' : '0';
    this.container.style.visibility = visible ? 'visible' : 'hidden';
  }

  public update(
    rifle: RifleStatus,
    palette: ThermalPalette,
    lrfMeters: number | null,
    windSpeed: number,
    nucPulse: number
  ): void {
    const roundedLrf = lrfMeters !== null ? Math.round(lrfMeters) : null;

    // Build strings and touch the DOM only when a displayed value changed.
    // The previous implementation formatted two strings every frame even when
    // the rounded readout was identical.
    if (
      palette !== this.lastPalette ||
      rifle.zoom !== this.lastZoom ||
      rifle.ammoType !== this.lastAmmoType ||
      rifle.zeroMeters !== this.lastZero ||
      rifle.isHoldingBreath !== this.lastHold ||
      windSpeed !== this.lastWind
    ) {
      const pal = PALETTE_LABELS[palette];
      const breathTag = rifle.isHoldingBreath ? ' [HOLD]' : '';
      const ammoTag = rifle.ammoType === '300_SUB' ? '.300 SUB' : '.308 SUP';
      const nextTop = `${pal} | ${rifle.zoom.toFixed(1)}x | ${ammoTag} | Z:${rifle.zeroMeters}m | W:${windSpeed.toFixed(1)}m/s→${breathTag}`;
      this.lastPalette = palette;
      this.lastZoom = rifle.zoom;
      this.lastAmmoType = rifle.ammoType;
      this.lastZero = rifle.zeroMeters;
      this.lastHold = rifle.isHoldingBreath;
      this.lastWind = windSpeed;
      if (nextTop !== this.lastTop) {
        this.lastTop = nextTop;
        this.topEl.textContent = nextTop;
      }
    }

    if (
      roundedLrf !== this.lastLrf ||
      rifle.chamber !== this.lastChamber ||
      rifle.magAmmo !== this.lastMagAmmo ||
      rifle.magCapacity !== this.lastMagCapacity
    ) {
      const lrfText = roundedLrf !== null ? `${roundedLrf}m` : '---';
      const chamberLabel =
        rifle.chamber === 'SPENT' || rifle.chamber === 'CYCLING'
          ? 'CYCLING'
          : rifle.chamber === 'EMPTY'
            ? 'EMPTY [R]'
            : rifle.chamber;
      const nextBottom = `LRF ${lrfText} | ${chamberLabel} | MAG ${rifle.magAmmo}/${rifle.magCapacity}`;
      this.lastLrf = roundedLrf;
      this.lastChamber = rifle.chamber;
      this.lastMagAmmo = rifle.magAmmo;
      this.lastMagCapacity = rifle.magCapacity;
      if (nextBottom !== this.lastBottom) {
        this.lastBottom = nextBottom;
        this.bottomEl.textContent = nextBottom;
      }
    }

    const nucVisible = nucPulse > 0.05;
    if (nucVisible !== this.lastNucVisible) {
      this.lastNucVisible = nucVisible;
      this.nucEl.style.opacity = nucVisible ? '1' : '0';
    }
  }
}
