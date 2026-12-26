/**
 * Hybrid Sample + Procedural Web Audio ASMR & Spatial Foley Engine.
 * Loads real CC0 boar/rifle/reload recordings and shapes them with
 * suppressor filtering, distance air-absorption, stereo panning,
 * and 2-tap woodline echoes (with procedural fallbacks).
 */
export class AsmrAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private samples: Partial<
    Record<'boar_grunt' | 'boar_squeal' | 'bolt_chamber' | 'mag_reload' | 'rifle_fire', AudioBuffer>
  > = {};
  private ambienceStarted = false;
  private samplesLoading = false;
  private cricketTimer: number | null = null;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.82;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(2.0);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (!this.ambienceStarted) {
      this.ambienceStarted = true;
      this.startNightAmbience();
    }
    if (!this.samplesLoading) {
      this.samplesLoading = true;
      void this.preloadSamples();
    }
  }

  private async preloadSamples(): Promise<void> {
    if (!this.ctx) return;
    const files: Array<[keyof typeof this.samples, string]> = [
      ['boar_grunt', '/sfx/boar_grunt.ogg'],
      ['boar_squeal', '/sfx/boar_squeal.ogg'],
      ['bolt_chamber', '/sfx/bolt_chamber.wav'],
      ['mag_reload', '/sfx/mag_reload.wav'],
      ['rifle_fire', '/sfx/rifle_fire.ogg'],
    ];
    await Promise.all(
      files.map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          if (this.ctx) {
            this.samples[key] = await this.ctx.decodeAudioData(arr);
          }
        } catch {
          // Keep procedural fallback if offline or fetch fails
        }
      })
    );
  }

  public dispose(): void {
    if (this.cricketTimer !== null) {
      window.clearInterval(this.cricketTimer);
      this.cricketTimer = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }

  private createNoiseBuffer(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createDistanceBus(distanceMeters: number, pan: number): AudioNode {
    const ctx = this.ctx!;
    const input = ctx.createGain();
    const distAtten = Math.max(0.15, Math.min(1.0, 52 / Math.max(22, distanceMeters)));
    input.gain.value = distAtten;

    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'lowpass';
    airFilter.frequency.value = Math.max(900, 6200 - distanceMeters * 22);

    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));

    input.connect(airFilter);
    airFilter.connect(panner);
    panner.connect(this.masterGain!);

    const echoTimes = [0.21, 0.44];
    const echoGains = [0.28, 0.14];
    for (let i = 0; i < echoTimes.length; i++) {
      const delay = ctx.createDelay(1.0);
      delay.delayTime.value = echoTimes[i] + Math.random() * 0.04;
      const eFilter = ctx.createBiquadFilter();
      eFilter.type = 'lowpass';
      eFilter.frequency.value = 850 - i * 250;
      const eGain = ctx.createGain();
      eGain.gain.value = echoGains[i];

      airFilter.connect(delay);
      delay.connect(eFilter);
      eFilter.connect(eGain);
      eGain.connect(panner);
    }

    return input;
  }

  private startNightAmbience(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = this.noiseBuffer;
    windSrc.loop = true;

    const windFilter = this.ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 290;
    windFilter.Q.value = 0.7;

    const windGain = this.ctx.createGain();
    windGain.gain.value = 0.032;

    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(this.masterGain);
    windSrc.start();

    this.cricketTimer = window.setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running') return;
      if (Math.random() < 0.72) {
        this.playCricketChirp((Math.random() - 0.5) * 1.5);
      }
    }, 680);
  }

  private playCricketChirp(pan: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    panner.connect(this.masterGain);

    const baseFreq = 4150 + Math.random() * 450;
    const pulses = 3 + Math.floor(Math.random() * 2);

    for (let i = 0; i < pulses; i++) {
      const start = now + i * 0.048;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, start);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(0.011, start + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.034);
      osc.connect(g);
      g.connect(panner);
      osc.start(start);
      osc.stop(start + 0.038);
    }
  }

  /** Real suppressed rifle shot shaped for .308 Suppressed vs .300 BLK Subsonic */
  public playSuppressedShot(subsonic = false): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // 1. Tight sub-bass pressure thump
    const thump = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    thump.type = 'triangle';
    thump.frequency.setValueAtTime(subsonic ? 88 : 118, now);
    thump.frequency.exponentialRampToValueAtTime(32, now + 0.14);
    thumpGain.gain.setValueAtTime(subsonic ? 0.42 : 0.62, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    thump.connect(thumpGain);
    thumpGain.connect(this.masterGain);
    thump.start(now);
    thump.stop(now + 0.17);

    // 2. Real firearm transient shaped through suppressor lowpass
    const rifleBuf = this.samples.rifle_fire;
    if (rifleBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = rifleBuf;
      src.playbackRate.value = subsonic ? 0.84 : 1.05 + (Math.random() - 0.5) * 0.06;

      const supFilter = this.ctx.createBiquadFilter();
      supFilter.type = 'lowpass';
      supFilter.frequency.setValueAtTime(subsonic ? 1050 : 2300, now);
      supFilter.frequency.exponentialRampToValueAtTime(320, now + 0.22);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(subsonic ? 0.42 : 0.68, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

      src.connect(supFilter);
      supFilter.connect(g);
      g.connect(this.masterGain);
      src.start(now, 0.01, 0.3);
    } else {
      const gas = this.ctx.createBufferSource();
      gas.buffer = this.noiseBuffer;
      const gasFilter = this.ctx.createBiquadFilter();
      gasFilter.type = 'bandpass';
      gasFilter.frequency.setValueAtTime(subsonic ? 1200 : 2100, now);
      gasFilter.frequency.exponentialRampToValueAtTime(400, now + 0.14);
      const gasGain = this.ctx.createGain();
      gasGain.gain.setValueAtTime(subsonic ? 0.35 : 0.55, now);
      gasGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      gas.connect(gasFilter);
      gasFilter.connect(gasGain);
      gasGain.connect(this.masterGain);
      gas.start(now);
      gas.stop(now + 0.2);
    }

    // 3. Distant woodline echo tails (quieter for subsonic)
    const echoScale = subsonic ? 0.45 : 1.0;
    for (const [delay, level, cutoff] of [
      [0.24, 0.11 * echoScale, 560],
      [0.52, 0.055 * echoScale, 380],
    ]) {
      const echo = this.ctx.createBufferSource();
      echo.buffer = this.noiseBuffer;
      const echoFilter = this.ctx.createBiquadFilter();
      echoFilter.type = 'lowpass';
      echoFilter.frequency.value = cutoff;
      const echoGain = this.ctx.createGain();
      echoGain.gain.setValueAtTime(0.001, now + delay);
      echoGain.gain.linearRampToValueAtTime(level, now + delay + 0.06);
      echoGain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.65);

      echo.connect(echoFilter);
      echoFilter.connect(echoGain);
      echoGain.connect(this.masterGain);
      echo.start(now + delay);
      echo.stop(now + delay + 0.7);
    }
  }

  /** Real pig/boar squeal with pitch variation & distance echo */
  public playBoarSqueal(distanceMeters: number, pan = 0): void {
    if (!this.ctx || !this.masterGain) return;
    const bus = this.createDistanceBus(distanceMeters, pan);
    const sample = this.samples.boar_squeal;

    if (sample) {
      const src = this.ctx.createBufferSource();
      src.buffer = sample;
      src.playbackRate.value = 0.88 + Math.random() * 0.26;
      const g = this.ctx.createGain();
      g.gain.value = 0.85;
      src.connect(g);
      g.connect(bus);
      src.start();
      return;
    }

    const now = this.ctx.currentTime;
    const dur = 0.45;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(560, now);
    osc.frequency.exponentialRampToValueAtTime(840, now + 0.1);
    osc.frequency.exponentialRampToValueAtTime(420, now + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.28, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(bus);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  /** Real pig/boar grunt with pitch variation & distance echo */
  public playBoarGrunt(distanceMeters: number, pan = 0): void {
    if (!this.ctx || !this.masterGain) return;
    const bus = this.createDistanceBus(distanceMeters, pan);
    const sample = this.samples.boar_grunt;

    if (sample) {
      const src = this.ctx.createBufferSource();
      src.buffer = sample;
      src.playbackRate.value = 0.82 + Math.random() * 0.28;
      const g = this.ctx.createGain();
      g.gain.value = 0.78;
      src.connect(g);
      g.connect(bus);
      src.start(0, 0, Math.min(0.65, sample.duration));
      return;
    }

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.15);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.25, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(bus);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  public playBoltUnlock(): void {
    this.playMetallicClick(2950, 0.045, 0.22);
  }

  public playBoltPull(): void {
    if (!this.ctx || !this.masterGain) return;
    const sample = this.samples.bolt_chamber;
    if (sample) {
      const src = this.ctx.createBufferSource();
      src.buffer = sample;
      src.playbackRate.value = 0.96 + Math.random() * 0.08;
      const g = this.ctx.createGain();
      g.gain.value = 0.52;
      src.connect(g);
      g.connect(this.masterGain);
      src.start();
    } else {
      this.playMetallicClick(2200, 0.09, 0.18);
    }
    // Brass casing ground clink
    this.playMetallicClick(4200, 0.04, 0.05, 0.36);
    this.playMetallicClick(4650, 0.03, 0.03, 0.44);
  }

  public playBoltLock(): void {
    this.playMetallicClick(1650, 0.055, 0.18, 0);
    this.playMetallicClick(720, 0.07, 0.2, 0.03);
  }

  public playMagOut(): void {
    this.playMetallicClick(1450, 0.05, 0.16, 0);
  }

  public playMagIn(): void {
    if (!this.ctx || !this.masterGain) return;
    const sample = this.samples.mag_reload;
    if (sample) {
      const src = this.ctx.createBufferSource();
      src.buffer = sample;
      const g = this.ctx.createGain();
      g.gain.value = 0.58;
      src.connect(g);
      g.connect(this.masterGain);
      src.start();
    } else {
      this.playMetallicClick(380, 0.09, 0.28, 0);
    }
  }

  public playHeartbeat(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    for (const [offset, freq] of [
      [0, 56],
      [0.18, 48],
    ]) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + offset);
      osc.frequency.exponentialRampToValueAtTime(28, now + offset + 0.11);
      g.gain.setValueAtTime(0.08, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.12);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now + offset);
      osc.stop(now + offset + 0.13);
    }
  }

  public playZoomClick(): void {
    this.playMetallicClick(3600, 0.025, 0.1);
  }

  public playNucClick(): void {
    this.playMetallicClick(4100, 0.022, 0.14, 0);
    this.playMetallicClick(3200, 0.022, 0.11, 0.045);
  }

  public playDryClick(): void {
    this.playMetallicClick(2400, 0.03, 0.18, 0);
  }

  public playImpact(kind: 'BOAR' | 'DIRT', distanceMeters: number, pan = 0): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const bus = this.createDistanceBus(distanceMeters, pan);

    if (kind === 'BOAR') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.09);
      g.gain.setValueAtTime(0.65, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(g);
      g.connect(bus);
      osc.start(now);
      osc.stop(now + 0.12);

      const slap = this.ctx.createBufferSource();
      slap.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 950;
      filter.Q.value = 0.9;
      const sg = this.ctx.createGain();
      sg.gain.setValueAtTime(0.42, now);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      slap.connect(filter);
      filter.connect(sg);
      sg.connect(bus);
      slap.start(now);
      slap.stop(now + 0.09);
    } else {
      const dirt = this.ctx.createBufferSource();
      dirt.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 460;
      const dg = this.ctx.createGain();
      dg.gain.setValueAtTime(0.32, now);
      dg.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      dirt.connect(filter);
      filter.connect(dg);
      dg.connect(bus);
      dirt.start(now);
      dirt.stop(now + 0.13);
    }
  }

  private playMetallicClick(
    freq: number,
    duration: number,
    volume: number,
    delay = 0
  ): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const start = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = 4.5;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(volume, start);
    g.gain.exponentialRampToValueAtTime(0.001, start + duration);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(start);
    src.stop(start + duration + 0.01);
  }
}
