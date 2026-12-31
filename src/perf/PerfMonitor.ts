export interface PerfSnapshot {
  fps: number;
  frameMsAvg: number;
  frameMsP95: number;
  frameMsMax: number;
  renderScale: number;
  drawWidth: number;
  drawHeight: number;
  cssWidth: number;
  cssHeight: number;
  qualityIndex: number;
  tierChanges: number;
}

/**
 * Opt-in (`?perf=1`) frame-pacing readout. It never runs DOM work unless that
 * query flag is present; the production path only calls a no-op record().
 */
export class PerfMonitor {
  private readonly enabled: boolean;
  private readonly samples: number[] = [];
  private readonly overlay: HTMLDivElement | null = null;
  private sampleIndex = 0;
  private sampleCount = 0;
  private uiTimer = 0;
  private tierChanges = 0;
  private lastQualityIndex: number;
  private snapshot: PerfSnapshot = {
    fps: 0,
    frameMsAvg: 0,
    frameMsP95: 0,
    frameMsMax: 0,
    renderScale: 1,
    drawWidth: 0,
    drawHeight: 0,
    cssWidth: 0,
    cssHeight: 0,
    qualityIndex: 0,
    tierChanges: 0,
  };

  constructor(enabled: boolean, initialQualityIndex: number) {
    this.enabled = enabled;
    this.lastQualityIndex = initialQualityIndex;
    if (!enabled || typeof document === 'undefined') return;

    this.overlay = document.createElement('div');
    this.overlay.id = 'perf-overlay';
    this.overlay.style.cssText = `
      position: fixed;
      left: 8px;
      top: 8px;
      z-index: 40;
      pointer-events: none;
      padding: 5px 7px;
      background: rgba(2, 5, 7, 0.82);
      border: 1px solid rgba(170, 210, 200, 0.3);
      color: #cfe9df;
      font: 10px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace;
      white-space: pre;
    `;
    document.body.appendChild(this.overlay);

    (window as unknown as { __thermalPerf?: PerfSnapshot }).__thermalPerf = this.snapshot;
  }

  public record(
    frameDt: number,
    qualityIndex: number,
    renderScale: number,
    drawWidth: number,
    drawHeight: number,
    cssWidth: number,
    cssHeight: number
  ): void {
    if (!this.enabled) return;

    if (qualityIndex !== this.lastQualityIndex) {
      this.lastQualityIndex = qualityIndex;
      this.tierChanges += 1;
    }

    // Ignore tab-switch gaps; keep a rolling window. The threshold is much
    // looser than AdaptiveQuality's so even a software-rendered test browser at
    // ~1 s/frame produces a useful diagnostic readout.
    if (frameDt > 0 && frameDt < 5.0) {
      this.samples[this.sampleIndex] = frameDt * 1000;
      this.sampleIndex = (this.sampleIndex + 1) % 120;
      this.sampleCount = Math.min(120, this.sampleCount + 1);
      this.uiTimer += frameDt;
    }

    if (this.uiTimer < 0.5 || this.sampleCount === 0) return;
    this.uiTimer = 0;

    const values = this.samples.slice(0, this.sampleCount).sort((a, b) => a - b);
    const sum = values.reduce((a, b) => a + b, 0);
    const avg = sum / values.length;
    const p95 = values[Math.min(values.length - 1, Math.floor(values.length * 0.95))];
    this.snapshot = {
      fps: 1000 / avg,
      frameMsAvg: avg,
      frameMsP95: p95,
      frameMsMax: values[values.length - 1],
      renderScale,
      drawWidth,
      drawHeight,
      cssWidth,
      cssHeight,
      qualityIndex,
      tierChanges: this.tierChanges,
    };
    (window as unknown as { __thermalPerf?: PerfSnapshot }).__thermalPerf = this.snapshot;

    if (this.overlay) {
      this.overlay.textContent =
        `${(1000 / avg).toFixed(1)} fps  avg ${avg.toFixed(1)}ms  p95 ${p95.toFixed(1)}ms\n` +
        `${drawWidth}x${drawHeight} @ ${renderScale.toFixed(2)}x  tier ${qualityIndex} (${this.tierChanges} changes)`;
    }
  }
}
