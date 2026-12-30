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

  constructor() {
    this.container = document.createElement('div');
    this.container.style.cssText = `
      position: fixed;
      inset: 0;
      pointer-events: none;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      align-items: center;
      padding: max(12px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) max(14px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left));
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
    this.bottomEl.style.cssText =
      'display: flex; flex-wrap: wrap; justify-content: center; gap: clamp(6px, 2vw, 20px); background: rgba(6, 9, 11, 0.45); padding: 4px 10px; border: 1px solid rgba(218,232,238,0.14); max-width: 68vw; text-align: center;';

    this.container.appendChild(this.topEl);
    this.container.appendChild(this.nucEl);
    this.container.appendChild(this.bottomEl);
    document.body.appendChild(this.container);
  }

  public update(
    rifle: RifleStatus,
    palette: ThermalPalette,
    lrfMeters: number | null,
    windSpeed: number,
    nucPulse: number
  ): void {
    const pal = PALETTE_LABELS[palette];
    const breathTag = rifle.isHoldingBreath ? ' [HOLD]' : '';
    const ammoTag = rifle.ammoType === '300_SUB' ? '.300 SUB' : '.308 SUP';
    const nextTop = `${pal} | ${rifle.zoom.toFixed(1)}x | ${ammoTag} | Z:${rifle.zeroMeters}m | W:${windSpeed.toFixed(1)}m/s→${breathTag}`;
    if (nextTop !== this.lastTop) {
      this.lastTop = nextTop;
      this.topEl.textContent = nextTop;
    }

    const lrfText = lrfMeters !== null ? `${Math.round(lrfMeters)}m` : '---';
    const chamberLabel =
      rifle.chamber === 'SPENT'
        ? 'SPENT [B]'
        : rifle.chamber === 'EMPTY'
          ? 'EMPTY [R]'
          : rifle.chamber;
    const nextBottom = `LRF ${lrfText} | ${chamberLabel} | MAG ${rifle.magAmmo}/${rifle.magCapacity}`;
    if (nextBottom !== this.lastBottom) {
      this.lastBottom = nextBottom;
      this.bottomEl.textContent = nextBottom;
    }

    const nucVisible = nucPulse > 0.05;
    if (nucVisible !== this.lastNucVisible) {
      this.lastNucVisible = nucVisible;
      this.nucEl.style.opacity = nucVisible ? '1' : '0';
    }
  }
}
