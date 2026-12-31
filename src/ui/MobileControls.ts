export interface MobileControlCallbacks {
  onUnlockAudio: () => void;
  onAimDelta: (dx: number, dy: number) => void;
  onFire: () => void;
  onToggleAds: () => void;
  onCycleBolt: () => void;
  onReload: () => void;
  onSetZoom: (zoom: number) => void;
  onStepZoom: (dir: 1 | -1) => void;
  onHoldBreath: (hold: boolean) => void;
  onCyclePalette: () => void;
  onToggleAmmo: () => void;
  onNuc: () => void;
  onStepZero: (dir: 1 | -1) => void;
}

const MIN_ZOOM = 1.5;
const MAX_ZOOM = 20.0;

const ICON_EXPAND = `
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>
  </svg>
`;

const ICON_COMPRESS = `
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/>
  </svg>
`;

export function isMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  const touch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const ua = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  return coarse || touch || ua;
}

/**
 * Minimal translucent thumb-edge touch UI & gesture handler.
 * Includes a vertical thermal zoom slider (1.5x–20x), drag-to-aim,
 * 2-finger pinch-to-zoom, and safe-area thumb buttons.
 */
export class MobileControls {
  private container: HTMLDivElement;
  private isVisible = false;
  private activeAimTouchId: number | null = null;
  private lastAimX = 0;
  private lastAimY = 0;
  private pinchStartDist: number | null = null;
  private pinchStartZoom = 3.0;
  private currentZoom = 3.0;
  private callbacks: MobileControlCallbacks;
  private targetEl: HTMLElement;

  private zoomTrack!: HTMLDivElement;
  private zoomFill!: HTMLDivElement;
  private zoomThumb!: HTMLDivElement;
  private zoomLabel!: HTMLDivElement;
  private fsBtn!: HTMLButtonElement;
  private zoomTouchId: number | null = null;

  constructor(targetEl: HTMLElement, callbacks: MobileControlCallbacks) {
    this.targetEl = targetEl;
    this.callbacks = callbacks;
    this.container = document.createElement('div');
    this.container.id = 'mobile-controls';
    this.container.style.cssText = `
      position: fixed;
      inset: 0;
      pointer-events: none;
      display: none;
      z-index: 12;
      font-family: 'Courier New', Courier, monospace;
      touch-action: none;
    `;

    this.buildButtons();
    this.buildVerticalZoomSlider();
    document.body.appendChild(this.container);
    this.updateZoomSlider(3.0);

    // Controls stay hidden behind the engagement prompt. They appear once the
    // player has actually entered the optic, avoiding prompt/button overlap and
    // stopping taps on invisible-under-overlay controls from stealing input.

    document.addEventListener('fullscreenchange', () => this.syncFullscreenLabel());
    document.addEventListener('webkitfullscreenchange', () => this.syncFullscreenLabel());
    window.addEventListener('resize', () => this.syncResponsiveLayout());
    window.addEventListener('orientationchange', () => this.syncResponsiveLayout());
    this.syncResponsiveLayout();
    this.syncFullscreenLabel();

    this.bindTouchGestures();
  }

  private vibrate(ms: number): void {
    try {
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate(ms);
      }
    } catch {
      // Ignore on unsupported browsers
    }
  }

  private isFullscreen(): boolean {
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    return Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
  }

  private syncFullscreenLabel(): void {
    if (this.fsBtn) {
      const fs = this.isFullscreen();
      this.fsBtn.innerHTML = fs ? ICON_COMPRESS : ICON_EXPAND;
      this.fsBtn.setAttribute('aria-label', fs ? 'Exit Fullscreen' : 'Enter Fullscreen');
      this.fsBtn.title = fs ? 'Exit Fullscreen' : 'Enter Fullscreen';
    }
  }

  public async toggleFullscreen(): Promise<void> {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void>;
    };
    const root = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void>;
    };

    try {
      if (!this.isFullscreen()) {
        if (root.requestFullscreen) {
          await root.requestFullscreen();
        } else if (root.webkitRequestFullscreen) {
          await root.webkitRequestFullscreen();
        }
        // Best-effort landscape lock on mobile browsers that support it
        try {
          const orientation = screen.orientation as ScreenOrientation & {
            lock?: (o: string) => Promise<void>;
          };
          if (orientation?.lock) {
            await orientation.lock('landscape');
          }
        } catch {
          // Safe to ignore when browser restricts orientation lock
        }
      } else {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      }
    } catch {
      // Safe fallback on iOS Safari where Fullscreen API may be restricted
    }
    this.syncFullscreenLabel();
  }

  private syncResponsiveLayout(): void {
    if (!this.zoomTrack) return;
    const shortLandscape = window.innerHeight < 460;
    this.zoomTrack.style.height = shortLandscape ? '122px' : '168px';
  }

  public show(): void {
    if (this.isVisible) return;
    this.isVisible = true;
    this.container.style.display = 'block';
    this.syncResponsiveLayout();
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.container.style.display = 'none';
  }

  public get visible(): boolean {
    return this.isVisible;
  }

  public updateZoomSlider(zoom: number): void {
    this.currentZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    const norm = Math.max(0, Math.min(1, (this.currentZoom - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM)));
    const pct = norm * 100;
    this.zoomFill.style.height = `${pct}%`;
    this.zoomThumb.style.bottom = `calc(${pct}% - 9px)`;
    this.zoomLabel.textContent = `${this.currentZoom.toFixed(1)}x`;
  }

  private makeBtn(
    label: string,
    extraStyle: string,
    onPress: () => void,
    onRelease?: () => void
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.style.cssText = `
      pointer-events: auto;
      touch-action: none;
      background: rgba(8, 12, 15, 0.54);
      border: 1px solid rgba(215, 228, 236, 0.3);
      color: rgba(226, 238, 244, 0.9);
      font-family: 'Courier New', Courier, monospace;
      font-size: 11px;
      letter-spacing: 0.1em;
      padding: 10px 12px;
      border-radius: 6px;
      min-width: 54px;
      user-select: none;
      -webkit-user-select: none;
      -webkit-tap-highlight-color: transparent;
      ${extraStyle}
    `;

    btn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.callbacks.onUnlockAudio();
        btn.style.background = 'rgba(215, 228, 236, 0.25)';
        onPress();
      },
      { passive: false }
    );

    const release = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      btn.style.background = 'rgba(8, 12, 15, 0.54)';
      onRelease?.();
    };
    btn.addEventListener('touchend', release, { passive: false });
    btn.addEventListener('touchcancel', release, { passive: false });

    return btn;
  }

  private buildVerticalZoomSlider(): void {
    const wrapper = document.createElement('div');
    wrapper.style.cssText = `
      position: fixed;
      left: max(14px, env(safe-area-inset-left));
      top: 50%;
      transform: translateY(-50%);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
      pointer-events: auto;
      touch-action: none;
    `;

    this.zoomLabel = document.createElement('div');
    this.zoomLabel.style.cssText = `
      font-size: 10px;
      letter-spacing: 0.08em;
      color: rgba(226, 238, 244, 0.9);
      background: rgba(8, 12, 15, 0.58);
      border: 1px solid rgba(215, 228, 236, 0.24);
      padding: 2px 6px;
      border-radius: 4px;
    `;

    this.zoomTrack = document.createElement('div');
    this.zoomTrack.style.cssText = `
      position: relative;
      width: 34px;
      height: 168px;
      background: rgba(8, 12, 15, 0.48);
      border: 1px solid rgba(215, 228, 236, 0.28);
      border-radius: 17px;
      padding: 0 13px;
      touch-action: none;
    `;

    this.zoomFill = document.createElement('div');
    this.zoomFill.style.cssText = `
      position: absolute;
      left: 13px;
      right: 13px;
      bottom: 0;
      height: 10%;
      background: rgba(120, 220, 175, 0.55);
      border-radius: 4px;
      pointer-events: none;
    `;

    this.zoomThumb = document.createElement('div');
    this.zoomThumb.style.cssText = `
      position: absolute;
      left: 4px;
      right: 4px;
      height: 18px;
      background: rgba(226, 238, 244, 0.92);
      border: 1px solid rgba(10, 15, 18, 0.8);
      border-radius: 9px;
      pointer-events: none;
    `;

    this.zoomTrack.appendChild(this.zoomFill);
    this.zoomTrack.appendChild(this.zoomThumb);
    wrapper.appendChild(this.zoomLabel);
    wrapper.appendChild(this.zoomTrack);
    this.container.appendChild(wrapper);

    const applyClientY = (clientY: number) => {
      const rect = this.zoomTrack.getBoundingClientRect();
      const norm = Math.max(0, Math.min(1, (rect.bottom - clientY) / Math.max(1, rect.height)));
      const zoom = MIN_ZOOM + norm * (MAX_ZOOM - MIN_ZOOM);
      this.updateZoomSlider(zoom);
      this.callbacks.onSetZoom(zoom);
    };

    this.zoomTrack.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.callbacks.onUnlockAudio();
        if (e.changedTouches.length > 0) {
          this.zoomTouchId = e.changedTouches[0].identifier;
          applyClientY(e.changedTouches[0].clientY);
        }
      },
      { passive: false }
    );

    this.zoomTrack.addEventListener(
      'touchmove',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        for (let i = 0; i < e.touches.length; i++) {
          if (e.touches[i].identifier === this.zoomTouchId) {
            applyClientY(e.touches[i].clientY);
            break;
          }
        }
      },
      { passive: false }
    );

    const endSlider = (e: TouchEvent) => {
      e.stopPropagation();
      this.zoomTouchId = null;
    };
    this.zoomTrack.addEventListener('touchend', endSlider, { passive: true });
    this.zoomTrack.addEventListener('touchcancel', endSlider, { passive: true });
  }

  private buildButtons(): void {
    // Left thumb cluster: ADS + HOLD breath
    const leftCluster = document.createElement('div');
    leftCluster.style.cssText = `
      position: fixed;
      left: max(12px, env(safe-area-inset-left));
      bottom: max(18px, env(safe-area-inset-bottom));
      display: flex;
      flex-direction: column;
      gap: 8px;
    `;

    const leftRowTop = document.createElement('div');
    leftRowTop.style.cssText = 'display: flex; gap: 6px;';
    leftRowTop.appendChild(this.makeBtn('ADS', 'min-width: 114px;', this.callbacks.onToggleAds));

    const leftRowBottom = document.createElement('div');
    leftRowBottom.style.cssText = 'display: flex; gap: 6px;';
    leftRowBottom.appendChild(
      this.makeBtn(
        'HOLD',
        'min-width: 114px; padding: 14px 12px;',
        () => this.callbacks.onHoldBreath(true),
        () => this.callbacks.onHoldBreath(false)
      )
    );

    leftCluster.appendChild(leftRowTop);
    leftCluster.appendChild(leftRowBottom);

    // Right thumb cluster: FIRE, BOLT, RELOAD
    const rightCluster = document.createElement('div');
    rightCluster.style.cssText = `
      position: fixed;
      right: max(12px, env(safe-area-inset-right));
      bottom: max(18px, env(safe-area-inset-bottom));
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 8px;
    `;

    const actionRow = document.createElement('div');
    actionRow.style.cssText = 'display: flex; gap: 6px;';
    actionRow.appendChild(
      this.makeBtn('BOLT', '', () => {
        this.vibrate(12);
        this.callbacks.onCycleBolt();
      })
    );
    actionRow.appendChild(
      this.makeBtn('RLD', '', () => {
        this.vibrate(12);
        this.callbacks.onReload();
      })
    );

    const fireBtn = this.makeBtn(
      'FIRE',
      'min-width: 82px; min-height: 70px; border-radius: 50%; border-color: rgba(240, 95, 80, 0.65); color: rgba(255, 220, 215, 0.95); font-size: 13px; font-weight: bold;',
      () => {
        this.vibrate(24);
        this.callbacks.onFire();
      }
    );

    rightCluster.appendChild(actionRow);
    rightCluster.appendChild(fireBtn);

    // Compact top-right utility strip
    const topRight = document.createElement('div');
    topRight.style.cssText = `
      position: fixed;
      right: max(12px, env(safe-area-inset-right));
      top: max(54px, env(safe-area-inset-top));
      display: flex;
      flex-direction: column;
      gap: 6px;
    `;
    topRight.appendChild(
      this.makeBtn('PAL', 'padding: 6px 8px; min-width: 46px; font-size: 10px;', this.callbacks.onCyclePalette)
    );
    topRight.appendChild(
      this.makeBtn('AMMO', 'padding: 6px 8px; min-width: 46px; font-size: 10px;', this.callbacks.onToggleAmmo)
    );
    topRight.appendChild(
      this.makeBtn('NUC', 'padding: 6px 8px; min-width: 46px; font-size: 10px;', this.callbacks.onNuc)
    );

    // Compact top-left zeroing + fullscreen strip
    const topLeft = document.createElement('div');
    topLeft.style.cssText = `
      position: fixed;
      left: max(12px, env(safe-area-inset-left));
      top: max(54px, env(safe-area-inset-top));
      display: flex;
      gap: 6px;
    `;
    this.fsBtn = this.makeBtn(
      '',
      'width: 44px; height: 44px; min-width: 44px; padding: 0; display: inline-flex; align-items: center; justify-content: center; border-radius: 10px; border-color: rgba(120, 220, 175, 0.72); color: rgba(190, 248, 222, 0.96); background: rgba(8, 14, 16, 0.72);',
      () => {
        this.vibrate(10);
        void this.toggleFullscreen();
      }
    );
    this.fsBtn.innerHTML = ICON_EXPAND;
    this.fsBtn.setAttribute('aria-label', 'Enter Fullscreen');
    this.fsBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onUnlockAudio();
      void this.toggleFullscreen();
    });
    topLeft.appendChild(this.fsBtn);
    topLeft.appendChild(
      this.makeBtn('Z-', 'padding: 6px 8px; min-width: 38px; font-size: 10px;', () => {
        this.vibrate(8);
        this.callbacks.onStepZero(-1);
      })
    );
    topLeft.appendChild(
      this.makeBtn('Z+', 'padding: 6px 8px; min-width: 38px; font-size: 10px;', () => {
        this.vibrate(8);
        this.callbacks.onStepZero(1);
      })
    );

    this.container.appendChild(leftCluster);
    this.container.appendChild(rightCluster);
    this.container.appendChild(topRight);
    this.container.appendChild(topLeft);
  }

  private getPinchDistance(touches: TouchList): number {
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.hypot(dx, dy);
  }

  private bindTouchGestures(): void {
    this.targetEl.addEventListener(
      'touchstart',
      (e) => {
        this.show();
        this.callbacks.onUnlockAudio();
        e.preventDefault();

        if (e.touches.length === 1 && this.activeAimTouchId === null) {
          const t = e.touches[0];
          this.activeAimTouchId = t.identifier;
          this.lastAimX = t.clientX;
          this.lastAimY = t.clientY;
        } else if (e.touches.length >= 2) {
          this.activeAimTouchId = null;
          this.pinchStartDist = Math.max(20, this.getPinchDistance(e.touches));
          this.pinchStartZoom = this.currentZoom;
        }
      },
      { passive: false }
    );

    this.targetEl.addEventListener(
      'touchmove',
      (e) => {
        e.preventDefault();
        if (e.touches.length >= 2) {
          const dist = this.getPinchDistance(e.touches);
          if (this.pinchStartDist === null) {
            this.pinchStartDist = Math.max(20, dist);
            this.pinchStartZoom = this.currentZoom;
          } else {
            const ratio = dist / Math.max(20, this.pinchStartDist);
            const targetZoom = Math.max(
              MIN_ZOOM,
              Math.min(MAX_ZOOM, this.pinchStartZoom * ratio)
            );
            this.updateZoomSlider(targetZoom);
            this.callbacks.onSetZoom(targetZoom);
          }
          return;
        }

        if (this.activeAimTouchId !== null) {
          for (let i = 0; i < e.touches.length; i++) {
            const t = e.touches[i];
            if (t.identifier === this.activeAimTouchId) {
              const dx = t.clientX - this.lastAimX;
              const dy = t.clientY - this.lastAimY;
              this.lastAimX = t.clientX;
              this.lastAimY = t.clientY;
              this.callbacks.onAimDelta(dx, dy);
              break;
            }
          }
        }
      },
      { passive: false }
    );

    const endTouch = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        this.pinchStartDist = null;
      }
      if (this.activeAimTouchId !== null) {
        let stillActive = false;
        for (let i = 0; i < e.touches.length; i++) {
          if (e.touches[i].identifier === this.activeAimTouchId) {
            stillActive = true;
            break;
          }
        }
        if (!stillActive) {
          this.activeAimTouchId = null;
        }
      }
    };

    this.targetEl.addEventListener('touchend', endTouch, { passive: true });
    this.targetEl.addEventListener('touchcancel', endTouch, { passive: true });
  }
}
