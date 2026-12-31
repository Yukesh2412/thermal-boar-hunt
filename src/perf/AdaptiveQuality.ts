export interface AdaptiveQualityOptions {
  /** Relative render-scale tiers in ascending order. */
  scales: number[];
  initialIndex?: number;
  /** Ignore startup shader/texture upload jitter. */
  warmupSeconds?: number;
  /** EMA frame time above which frames are considered over budget. */
  slowFrameMs?: number;
  /** Sustained slow time before dropping a tier. */
  slowHoldSeconds?: number;
  /** EMA frame time below which there is headroom to try a higher tier. */
  fastFrameMs?: number;
  /** Sustained fast time before trying to step back up. */
  fastHoldSeconds?: number;
  /** Minimum wait after a downgrade before probing upward again. */
  upgradeCooldownSeconds?: number;
  /** Long frames above this are treated as tab stalls, not GPU samples. */
  stallSeconds?: number;
}

export interface AdaptiveQualityResult {
  scale: number;
  changed: boolean;
  direction: -1 | 0 | 1;
  index: number;
}

/**
 * Frame-pacing adaptive resolution controller.
 *
 * It uses smoothed real frame intervals and hysteresis instead of a single
 * slow frame, so a GC pause, tab switch or one-off hitch cannot cause visible
 * resolution pumping. Downshifts are fast; upshifts require several seconds of
 * comfortable headroom and are followed by a cooldown if they fail.
 */
export class AdaptiveQuality {
  private readonly scales: number[];
  private index: number;
  private readonly warmupSeconds: number;
  private readonly slowFrameMs: number;
  private readonly slowHoldSeconds: number;
  private readonly fastFrameMs: number;
  private readonly fastHoldSeconds: number;
  private readonly upgradeCooldownSeconds: number;
  private readonly stallSeconds: number;

  private warmupRemaining: number;
  private emaMs = 16.7;
  private slowTime = 0;
  private fastTime = 0;
  private cooldown = 0;
  private initialized = false;
  private upgradeProbe = false;
  private probeAge = 0;
  private failedUpgrades = 0;

  constructor(options: AdaptiveQualityOptions) {
    if (options.scales.length === 0) throw new Error('AdaptiveQuality requires at least one scale');
    this.scales = [...options.scales].sort((a, b) => a - b);
    this.index = Math.max(
      0,
      Math.min(this.scales.length - 1, options.initialIndex ?? this.scales.length - 1)
    );
    this.warmupSeconds = options.warmupSeconds ?? 2.5;
    this.slowFrameMs = options.slowFrameMs ?? 19.5;
    this.slowHoldSeconds = options.slowHoldSeconds ?? 1.2;
    this.fastFrameMs = options.fastFrameMs ?? 17.4;
    this.fastHoldSeconds = options.fastHoldSeconds ?? 6.0;
    this.upgradeCooldownSeconds = options.upgradeCooldownSeconds ?? 15;
    // Tab switches and debugger pauses are multi-second gaps. Keeping this
    // above 1 s still lets a genuinely overloaded device running at a few FPS
    // accumulate slow time and downshift instead of treating every frame as a
    // tab stall (which would leave adaptive quality permanently stuck).
    this.stallSeconds = options.stallSeconds ?? 1.0;
    this.warmupRemaining = this.warmupSeconds;
  }

  public get currentIndex(): number {
    return this.index;
  }

  public get currentScale(): number {
    return this.scales[this.index];
  }

  public get smoothedFrameMs(): number {
    return this.emaMs;
  }

  public setIndex(index: number): void {
    this.index = Math.max(0, Math.min(this.scales.length - 1, index));
  }

  /**
   * @param frameDt Seconds since the previous presented frame.
   * @param busy True during firing/NUC transitions where a resolution change is most visible.
   */
  public update(frameDt: number, busy = false): AdaptiveQualityResult {
    const unchanged: AdaptiveQualityResult = {
      scale: this.currentScale,
      changed: false,
      direction: 0,
      index: this.index,
    };
    if (!(frameDt > 0)) return unchanged;

    // Ignore tab switches, debugger pauses and similar discontinuities.
    if (frameDt > this.stallSeconds) {
      this.initialized = false;
      this.slowTime = 0;
      this.fastTime = 0;
      return unchanged;
    }

    const ms = frameDt * 1000;
    if (!this.initialized) {
      this.emaMs = ms;
      this.initialized = true;
    } else {
      // ~12-frame time constant at 60 Hz: responsive but not single-frame jumpy.
      this.emaMs += (ms - this.emaMs) * 0.08;
    }

    if (this.warmupRemaining > 0) {
      this.warmupRemaining -= frameDt;
      return unchanged;
    }

    this.cooldown = Math.max(0, this.cooldown - frameDt);
    if (this.upgradeProbe) {
      this.probeAge += frameDt;
      // A higher tier that held for 30 s is considered genuinely sustainable;
      // a later overload is not a failed probe.
      if (this.probeAge > 30) {
        this.upgradeProbe = false;
        this.failedUpgrades = 0;
      }
    }

    if (busy) {
      this.slowTime = Math.max(0, this.slowTime - frameDt * 0.5);
      this.fastTime = 0;
      return unchanged;
    }

    if (this.emaMs > this.slowFrameMs) {
      this.slowTime += frameDt;
      this.fastTime = 0;
    } else if (this.emaMs < this.fastFrameMs) {
      this.slowTime = Math.max(0, this.slowTime - frameDt * 2);
      this.fastTime += frameDt;
    } else {
      this.slowTime = Math.max(0, this.slowTime - frameDt);
      this.fastTime = Math.max(0, this.fastTime - frameDt);
    }

    if (this.slowTime >= this.slowHoldSeconds && this.index > 0) {
      const failedProbe = this.upgradeProbe && this.probeAge < 30;
      this.index -= 1;
      this.slowTime = 0;
      this.fastTime = 0;
      if (failedProbe) {
        // Exponential backoff avoids probing the same unattainable tier every
        // 15 s and repeatedly disturbing pacing for the whole session.
        this.failedUpgrades = Math.min(this.failedUpgrades + 1, 4);
      } else {
        this.failedUpgrades = 0;
      }
      this.upgradeProbe = false;
      this.probeAge = 0;
      this.cooldown = Math.min(
        120,
        this.upgradeCooldownSeconds * Math.pow(2, Math.max(0, this.failedUpgrades - 1))
      );
      return {
        scale: this.currentScale,
        changed: true,
        direction: -1,
        index: this.index,
      };
    }

    if (this.fastTime >= this.fastHoldSeconds && this.cooldown <= 0 && this.index < this.scales.length - 1) {
      this.index += 1;
      this.slowTime = 0;
      this.fastTime = 0;
      this.upgradeProbe = true;
      this.probeAge = 0;
      return {
        scale: this.currentScale,
        changed: true,
        direction: 1,
        index: this.index,
      };
    }

    return unchanged;
  }
}
