import { ThermalPalette } from '../types';

const SVG_NS = 'http://www.w3.org/2000/svg';
const HIT_COLOR_NORMAL = 'rgb(245, 250, 255)';
const HIT_COLOR_LETHAL = 'rgb(255, 78, 58)';

/**
 * Native-DOM thermal reticle. Drawing the stadia as one crisp SVG path keeps
 * it pixel-sharp at any render scale while removing the per-pixel reticle loop
 * from the full-screen thermal shader.
 *
 * Also owns the PUBG-style interactive feedback layer: a small crosshair pulse
 * when firing and an animated hit marker (white for body hits, larger red
 * marker for lethal hits).
 */
export class ScopeOverlay {
  private readonly svg: SVGSVGElement;
  private readonly reticleGroup: SVGGElement;
  private readonly ticks: SVGPathElement;
  private readonly crosshair: SVGPathElement;
  private readonly dot: SVGCircleElement;
  private readonly hitMarker: SVGPathElement;

  private width = 1;
  private height = 1;
  private centerX = 0;
  private centerY = 0;
  private lastOpacity = -1;
  private lastPalette: ThermalPalette | -1 = -1;

  private hitTimer = 0;
  private hitDuration = 0.28;
  private hitBaseScale = 1;
  private fireTimer = 0;
  private readonly fireDuration = 0.16;
  private lastHitOpacity = -1;
  private lastHitTransform = '';
  private lastReticleTransform = '';

  constructor() {
    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('aria-hidden', 'true');
    this.svg.style.cssText = `
      position: fixed;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      z-index: 3;
      overflow: visible;
    `;

    this.reticleGroup = document.createElementNS(SVG_NS, 'g');
    this.reticleGroup.style.opacity = '0';

    this.ticks = document.createElementNS(SVG_NS, 'path');
    this.ticks.setAttribute('fill', 'none');
    this.ticks.setAttribute('stroke-linecap', 'butt');
    this.crosshair = document.createElementNS(SVG_NS, 'path');
    this.crosshair.setAttribute('fill', 'none');
    this.crosshair.setAttribute('stroke-linecap', 'butt');
    this.dot = document.createElementNS(SVG_NS, 'circle');

    this.hitMarker = document.createElementNS(SVG_NS, 'path');
    this.hitMarker.setAttribute('fill', 'none');
    this.hitMarker.setAttribute('stroke-linecap', 'round');
    this.hitMarker.setAttribute('stroke', HIT_COLOR_NORMAL);
    this.hitMarker.style.opacity = '0';

    this.reticleGroup.append(this.crosshair, this.ticks, this.dot);
    this.svg.append(this.reticleGroup, this.hitMarker);
    document.body.appendChild(this.svg);
  }

  /** Trigger a brief fire pulse on the reticle. */
  public triggerFire(): void {
    this.fireTimer = this.fireDuration;
  }

  /** Flash the hit marker when a shot connects with a boar. */
  public triggerHit(lethal: boolean): void {
    this.hitDuration = lethal ? 0.42 : 0.28;
    this.hitTimer = this.hitDuration;
    this.hitBaseScale = lethal ? 1.24 : 1.0;
    this.hitMarker.setAttribute('stroke', lethal ? HIT_COLOR_LETHAL : HIT_COLOR_NORMAL);
    this.setHitTransform(this.hitBaseScale * 0.78);
    this.setHitOpacity(1);
  }

  private setHitOpacity(opacity: number): void {
    if (Math.abs(opacity - this.lastHitOpacity) < 0.004) return;
    this.lastHitOpacity = opacity;
    this.hitMarker.style.opacity = opacity.toFixed(3);
  }

  private setHitTransform(scale: number): void {
    const transform =
      `translate(${this.centerX} ${this.centerY}) scale(${scale.toFixed(4)}) ` +
      `translate(${-this.centerX} ${-this.centerY})`;
    if (transform === this.lastHitTransform) return;
    this.lastHitTransform = transform;
    this.hitMarker.setAttribute('transform', transform);
  }

  private setReticleTransform(scale: number): void {
    if (Math.abs(scale - 1) < 0.0005) {
      if (this.lastReticleTransform === '') return;
      this.lastReticleTransform = '';
      this.reticleGroup.removeAttribute('transform');
      return;
    }
    const transform =
      `translate(${this.centerX} ${this.centerY}) scale(${scale.toFixed(4)}) ` +
      `translate(${-this.centerX} ${-this.centerY})`;
    if (transform === this.lastReticleTransform) return;
    this.lastReticleTransform = transform;
    this.reticleGroup.setAttribute('transform', transform);
  }

  public resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.svg.setAttribute('viewBox', `0 0 ${this.width} ${this.height}`);

    const w = this.width;
    const h = this.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const thickness = Math.max(1, h * 0.0036);
    const gap = h * 0.016;
    const arm = h * 0.24;
    const tickH = h * 0.008;
    const tickW = h * 0.009;

    this.crosshair.setAttribute(
      'd',
      `M${cx - arm} ${cy}H${cx - gap}M${cx + gap} ${cy}H${cx + arm}` +
        `M${cx} ${cy - arm}V${cy - gap}M${cx} ${cy + gap}V${cy + arm}`
    );
    this.crosshair.setAttribute('stroke-width', String(thickness));

    let d = '';
    for (let i = 1; i <= 4; i++) {
      const fi = i * 0.045 * h;
      // Horizontal-axis ticks (left and right).
      for (const dir of [-1, 1]) {
        const x = cx + dir * fi;
        d += `M${x} ${cy - tickH}V${cy + tickH}`;
      }
      // BDC drops below center.
      const y = cy + fi;
      const halfWidth = tickW + i * h * 0.002;
      d += `M${cx - halfWidth} ${y}H${cx + halfWidth}`;
    }
    this.ticks.setAttribute('d', d);
    this.ticks.setAttribute('stroke-width', String(Math.max(1, h * 0.003)));

    this.dot.setAttribute('cx', String(cx));
    this.dot.setAttribute('cy', String(cy));
    this.dot.setAttribute('r', String(Math.max(1, h * 0.0032)));

    this.centerX = cx;
    this.centerY = cy;
    // Four diagonal hit-marker ticks around the aiming dot.
    const inner = h * 0.012;
    const outer = h * 0.026;
    let hitPath = '';
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        hitPath +=
          `M${cx + sx * inner} ${cy + sy * inner}` +
          `L${cx + sx * outer} ${cy + sy * outer}`;
      }
    }
    this.hitMarker.setAttribute('d', hitPath);
    this.hitMarker.setAttribute('stroke-width', String(Math.max(1.5, h * 0.0042)));
    this.lastHitTransform = '';
    this.lastReticleTransform = '';
  }

  public update(dt: number, scopeAmount: number, palette: ThermalPalette): void {
    const visibility = Math.max(0, Math.min(1, (scopeAmount - 0.25) / 0.5));
    const opacity = visibility * 0.88;
    if (Math.abs(opacity - this.lastOpacity) > 0.004) {
      this.lastOpacity = opacity;
      this.reticleGroup.style.opacity = opacity.toFixed(3);
    }

    if (palette !== this.lastPalette) {
      this.lastPalette = palette;
      const colour = palette === ThermalPalette.BlackHot ? 'rgb(13,242,115)' : 'rgb(242,64,46)';
      this.crosshair.setAttribute('stroke', colour);
      this.ticks.setAttribute('stroke', colour);
      this.dot.setAttribute('fill', colour);
    }

    if (this.fireTimer > 0) {
      this.fireTimer = Math.max(0, this.fireTimer - dt);
      const progress = 1 - this.fireTimer / this.fireDuration;
      const pulse = Math.sin(Math.min(1, progress) * Math.PI) * 0.034;
      this.setReticleTransform(1 + pulse);
    } else if (this.lastReticleTransform !== '') {
      this.setReticleTransform(1);
    }

    if (this.hitTimer > 0) {
      this.hitTimer = Math.max(0, this.hitTimer - dt);
      if (this.hitTimer <= 0) {
        this.setHitOpacity(0);
        this.setHitTransform(1);
      } else {
        const remaining = this.hitTimer / this.hitDuration;
        const progress = 1 - remaining;
        const pop = 1 - Math.pow(1 - Math.min(1, progress * 1.8), 2);
        this.setHitOpacity(Math.pow(remaining, 1.35));
        this.setHitTransform(this.hitBaseScale * (0.78 + 0.42 * pop));
      }
    }
  }
}
