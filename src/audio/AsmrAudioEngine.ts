/**
 * Hybrid Real-Recording + Web Audio ASMR & Spatial Foley Engine.
 * Uses CC0 real recordings: the .308 SUP shot is the approved open-field
 * variant (RAW silenced shot pitched +3 st with balanced dry echoes baked in),
 * .300 SUB keeps the raw subsonic sample, and the bolt/reload/.30 shell-bounce
 * foley comes from real recordings (see public/sfx/CREDITS.md). Environment
 * sounds (crickets, wind, owl) stay on their own layers. Procedural synthesis
 * is retained only as a fallback when a sample fails to load.
 */
export class AsmrAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private outdoorReverb: ConvolverNode | null = null;
  private reverbSendGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private satCurve: Float32Array<ArrayBuffer> | null = null;
  private samples: Partial<
    Record<
      | 'boar_grunt'
      | 'boar_squeal'
      | 'rifle_shot_wild'
      | 'rifle_shot_sub'
      | 'shell_30_1'
      | 'shell_30_2'
      | 'bolt_unlock'
      | 'bolt_pull'
      | 'bolt_lock'
      | 'rifle_mag_out'
      | 'rifle_mag_in'
      | 'brass_casing_1'
      | 'brass_casing_2'
      | 'owl_hoot'
      | 'grass_rustle'
      | 'night_crickets',
      AudioBuffer
    >
  > = {};
  private lastGruntTime = -10;
  private lastSquealTime = -10;
  private lastRustleTime = -10;
  private shellDropCount = 0;
  private ambienceStarted = false;
  private realCricketsPlaying = false;
  private samplesLoading = false;
  private cricketTimer: number | null = null;
  private owlTimer: number | null = null;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.88;
      this.masterGain.connect(this.ctx.destination);

      // Shared outdoor field convolver reverb for natural environment blending
      this.outdoorReverb = this.ctx.createConvolver();
      this.outdoorReverb.buffer = this.createOutdoorImpulseResponse(2.5);
      this.reverbSendGain = this.ctx.createGain();
      this.reverbSendGain.gain.value = 0.42;
      this.outdoorReverb.connect(this.reverbSendGain);
      this.reverbSendGain.connect(this.masterGain);

      this.noiseBuffer = this.createNoiseBuffer(2.0);
      this.satCurve = this.createSaturationCurve(2.8);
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

    const loadFirstOk = async (
      key: keyof typeof this.samples,
      urls: string[]
    ): Promise<void> => {
      for (const url of urls) {
        try {
          const res = await fetch(url);
          if (!res.ok) continue;
          const arr = await res.arrayBuffer();
          if (this.ctx) {
            this.samples[key] = await this.ctx.decodeAudioData(arr);
            return;
          }
        } catch {
          // Try next candidate
        }
      }
    };

    await Promise.all([
      loadFirstOk('rifle_shot_wild', ['/sfx/rifle_shot_wild.ogg']),
      loadFirstOk('rifle_shot_sub', ['/sfx/rifle_shot_sub.ogg']),
      loadFirstOk('shell_30_1', ['/sfx/shell_30_01.ogg']),
      loadFirstOk('shell_30_2', ['/sfx/shell_30_02.ogg']),
      loadFirstOk('bolt_unlock', ['/sfx/bolt_unlock.ogg']),
      loadFirstOk('bolt_pull', ['/sfx/bolt_pull.ogg']),
      loadFirstOk('bolt_lock', ['/sfx/bolt_lock.ogg']),
      loadFirstOk('rifle_mag_out', ['/sfx/rifle_mag_out.ogg']),
      loadFirstOk('rifle_mag_in', ['/sfx/rifle_mag_in.ogg']),
      loadFirstOk('brass_casing_1', ['/sfx/brass_casing_01.ogg']),
      loadFirstOk('brass_casing_2', ['/sfx/brass_casing_02.ogg']),
      loadFirstOk('boar_grunt', ['/sfx/boar_grunt.ogg']),
      loadFirstOk('boar_squeal', ['/sfx/boar_squeal.ogg']),
      loadFirstOk('owl_hoot', ['/sfx/owl_hoot.ogg']),
      loadFirstOk('grass_rustle', ['/sfx/grass_rustle.ogg']),
      loadFirstOk('night_crickets', ['/sfx/night_crickets.ogg']),
    ]);

    this.startRealNightCrickets();
  }

  private startRealNightCrickets(): void {
    if (!this.ctx || !this.masterGain || this.realCricketsPlaying) return;
    const buf = this.samples.night_crickets;
    if (!buf) return;
    this.realCricketsPlaying = true;
    if (this.cricketTimer !== null) {
      window.clearInterval(this.cricketTimer);
      this.cricketTimer = null;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = this.ctx.createGain();
    g.gain.value = 0.16;
    src.connect(g);
    g.connect(this.masterGain);
    src.start();
  }

  public dispose(): void {
    if (this.cricketTimer !== null) {
      window.clearInterval(this.cricketTimer);
      this.cricketTimer = null;
    }
    if (this.owlTimer !== null) {
      window.clearInterval(this.owlTimer);
      this.owlTimer = null;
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

  /**
   * Generates a realistic stereo outdoor field + distant woodline impulse response.
   * Includes early flank reflections (70-180ms), ridge reflection (380ms),
   * and an exponentially decaying air-absorbed diffuse tail.
   */
  private createOutdoorImpulseResponse(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * seconds);
    const ir = ctx.createBuffer(2, len, sr);

    // Early specular reflections from left/right woodlines and distant ridge
    const reflections: Array<[number, number, number]> = [
      [0.075, 0.35, 0.12],
      [0.115, 0.1, 0.32],
      [0.19, 0.22, 0.18],
      [0.36, 0.16, 0.16],
      [0.54, 0.09, 0.11],
    ];

    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const env = Math.exp(-t * 2.2) * (1 - Math.exp(-t * 35));
        const white = Math.random() * 2 - 1;
        // Progressive air absorption smoothing
        const coeff = Math.max(0.06, 0.35 * Math.exp(-t * 1.1));
        lp = lp + coeff * (white - lp);
        data[i] = lp * env * 0.26;
      }
      for (const [timeSec, gainL, gainR] of reflections) {
        const idx = Math.floor(timeSec * sr);
        const g = ch === 0 ? gainL : gainR;
        if (idx < len) {
          data[idx] += g * (0.8 + Math.random() * 0.2);
        }
      }
    }
    return ir;
  }

  private createDistanceBus(distanceMeters: number, pan: number): AudioNode {
    const ctx = this.ctx!;
    const input = ctx.createGain();
    const distAtten = Math.max(0.12, Math.min(1.0, 56 / Math.max(20, distanceMeters)));
    input.gain.value = distAtten;

    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'lowpass';
    airFilter.frequency.value = Math.max(780, 6200 - distanceMeters * 16);

    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));

    input.connect(airFilter);
    airFilter.connect(panner);
    panner.connect(this.masterGain!);

    if (this.outdoorReverb) {
      const wet = ctx.createGain();
      wet.gain.value = Math.min(0.45, 0.14 + distanceMeters * 0.0012);
      airFilter.connect(wet);
      wet.connect(this.outdoorReverb);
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
      if (!this.ctx || this.ctx.state !== 'running' || this.realCricketsPlaying) return;
      if (Math.random() < 0.72) {
        this.playCricketChirp((Math.random() - 0.5) * 1.5);
      }
    }, 680);

    // Occasional distant owl hoot in the far woodline
    this.owlTimer = window.setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running') return;
      if (Math.random() < 0.45) {
        this.playOwlHoot();
      }
    }, 24000);
  }

  private playOwlHoot(): void {
    if (!this.ctx || !this.masterGain) return;
    const sample = this.samples.owl_hoot;
    if (!sample) return;
    const pan = (Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 0.45);
    const bus = this.createDistanceBus(190 + Math.random() * 90, pan);
    const src = this.ctx.createBufferSource();
    src.buffer = sample;
    src.playbackRate.value = 0.94 + Math.random() * 0.1;
    const g = this.ctx.createGain();
    g.gain.value = 0.34;
    src.connect(g);
    g.connect(bus);
    src.start();
  }

  /** Real grass rustling when boars bolt through tall pasture grass */
  public playGrassRustle(distanceMeters: number, pan = 0): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (now - this.lastRustleTime < 0.9) return;
    this.lastRustleTime = now;

    const sample = this.samples.grass_rustle;
    const bus = this.createDistanceBus(distanceMeters, pan);
    if (sample) {
      const src = this.ctx.createBufferSource();
      src.buffer = sample;
      src.playbackRate.value = 0.9 + Math.random() * 0.22;
      const g = this.ctx.createGain();
      g.gain.value = 0.65;
      src.connect(g);
      g.connect(bus);
      src.start();
      return;
    }

    if (!this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1800;
    f.Q.value = 0.9;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    src.connect(f);
    f.connect(g);
    g.connect(bus);
    src.start(now, Math.random() * 0.5, 0.34);
  }

  /** Close-mic soft breath inhale / exhale when holding breath */
  public playBreath(phase: 'INHALE' | 'EXHALE'): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const dur = phase === 'INHALE' ? 0.34 : 0.42;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    if (phase === 'INHALE') {
      filter.frequency.setValueAtTime(620, now);
      filter.frequency.exponentialRampToValueAtTime(1180, now + dur);
    } else {
      filter.frequency.setValueAtTime(980, now);
      filter.frequency.exponentialRampToValueAtTime(420, now + dur);
    }
    filter.Q.value = 1.6;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(phase === 'INHALE' ? 0.055 : 0.048, now + 0.09);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 0.6, dur + 0.02);
  }

  /** Subtle cheek-weld cloth brush & rubber eyecup seal on ADS toggle */
  public playAdsToggle(entering: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(entering ? 780 : 1020, now);
    filter.frequency.exponentialRampToValueAtTime(entering ? 1240 : 640, now + 0.16);
    filter.Q.value = 1.1;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.065, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 0.4, 0.18);
  }

  /** Tactile 3-tick scope turret detent when adjusting zero */
  public playTurretClick(): void {
    this.playMetallicClick(3850, 0.018, 0.12, 0);
    this.playMetallicClick(4100, 0.018, 0.1, 0.042);
    this.playMetallicClick(3700, 0.02, 0.12, 0.084);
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

  private createSaturationCurve(drive: number): Float32Array<ArrayBuffer> {
    const samples = 256;
    const curve = new Float32Array(new ArrayBuffer(samples * 4));
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / (samples - 1) - 1;
      curve[i] = Math.tanh(x * drive);
    }
    return curve;
  }

  /**
   * .308 SUP plays the approved open-field recording (`rifle_shot_wild.ogg`):
   * RAW silenced shot (qubodup, CC0) pitched +3 semitones with balanced,
   * progressively low-passed echoes baked straight into the sample. Nothing is
   * layered on top (no bell/ting, no synthetic crack) and it bypasses the
   * shared convolver so the baked echoes are not doubled; the sound stays dry
   * of environment ambience. `.300 SUB` keeps the raw silenced recording with a
   * closed-down low-pass and a light reverb send. Procedural synthesis is kept
   * only as a fallback when the sample has not finished loading yet.
   */
  public playSuppressedShot(subsonic = false): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    if (!subsonic) {
      const wildShot = this.samples.rifle_shot_wild;
      if (wildShot) {
        const src = this.ctx.createBufferSource();
        src.buffer = wildShot;
        src.playbackRate.value = 1;
        const gain = this.ctx.createGain();
        gain.gain.value = 0.95;
        src.connect(gain);
        gain.connect(this.masterGain);
        src.start(now);
        return;
      }
    } else {
      const subShot = this.samples.rifle_shot_sub;
      if (subShot) {
        const src = this.ctx.createBufferSource();
        src.buffer = subShot;
        src.playbackRate.value = 0.98 + Math.random() * 0.04;
        const gain = this.ctx.createGain();
        gain.gain.value = 0.58;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 3400;
        lp.Q.value = 0.5;
        src.connect(lp);
        lp.connect(gain);
        gain.connect(this.masterGain);
        if (this.outdoorReverb) {
          const wetSend = this.ctx.createGain();
          wetSend.gain.value = 0.14;
          gain.connect(wetSend);
          wetSend.connect(this.outdoorReverb);
        }
        src.start(now);
        return;
      }
    }

    if (!this.noiseBuffer) return;

    const shotBus = this.ctx.createGain();
    shotBus.gain.value = subsonic ? 0.62 : 0.9;

    const shaper = this.ctx.createWaveShaper();
    if (this.satCurve) {
      shaper.curve = this.satCurve;
      shaper.oversample = '2x';
    }
    shotBus.connect(shaper);
    shaper.connect(this.masterGain);

    if (this.outdoorReverb) {
      const wetSend = this.ctx.createGain();
      wetSend.gain.value = subsonic ? 0.14 : 0.44;
      shaper.connect(wetSend);
      wetSend.connect(this.outdoorReverb);
    }

    // 1. Crisp supersonic crack / firing transient (0 - 30ms)
    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    crack.playbackRate.value = 0.96 + Math.random() * 0.08;
    const crackFilter = this.ctx.createBiquadFilter();
    crackFilter.type = 'bandpass';
    crackFilter.frequency.setValueAtTime(subsonic ? 1350 : 3200, now);
    crackFilter.Q.value = 0.85;
    const crackGain = this.ctx.createGain();
    crackGain.gain.setValueAtTime(subsonic ? 0.35 : 0.95, now);
    crackGain.gain.exponentialRampToValueAtTime(0.001, now + (subsonic ? 0.025 : 0.045));
    crack.connect(crackFilter);
    crackFilter.connect(crackGain);
    crackGain.connect(shotBus);
    crack.start(now, Math.random() * 0.4, 0.06);

    // 2. Tight 7.62 chest-punch body (0 - 120ms)
    const body = this.ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(subsonic ? 115 : 165, now);
    body.frequency.exponentialRampToValueAtTime(38, now + 0.095);
    const bodyGain = this.ctx.createGain();
    bodyGain.gain.setValueAtTime(subsonic ? 0.45 : 0.72, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    body.connect(bodyGain);
    bodyGain.connect(shotBus);
    body.start(now);
    body.stop(now + 0.12);

    // 3. Propellant muzzle blast tail (0 - 260ms)
    const blast = this.ctx.createBufferSource();
    blast.buffer = this.noiseBuffer;
    blast.playbackRate.value = 0.94 + Math.random() * 0.12;
    const blastFilter = this.ctx.createBiquadFilter();
    blastFilter.type = 'lowpass';
    if (subsonic) {
      blastFilter.frequency.setValueAtTime(1100, now);
      blastFilter.frequency.exponentialRampToValueAtTime(280, now + 0.16);
    } else {
      blastFilter.frequency.setValueAtTime(5200, now);
      blastFilter.frequency.exponentialRampToValueAtTime(380, now + 0.25);
    }
    const blastGain = this.ctx.createGain();
    blastGain.gain.setValueAtTime(subsonic ? 0.38 : 0.78, now);
    blastGain.gain.exponentialRampToValueAtTime(0.001, now + (subsonic ? 0.17 : 0.27));
    blast.connect(blastFilter);
    blastFilter.connect(blastGain);
    blastGain.connect(shotBus);
    blast.start(now, Math.random() * 0.5, 0.3);
  }

  /** Discrete real pig/boar squeal with cooldown gate & distance echo */
  public playBoarSqueal(distanceMeters: number, pan = 0, force = false): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (!force && now - this.lastSquealTime < 0.85) return;
    this.lastSquealTime = now;

    const bus = this.createDistanceBus(distanceMeters, pan);
    const sample = this.samples.boar_squeal;

    if (sample) {
      const src = this.ctx.createBufferSource();
      src.buffer = sample;
      src.playbackRate.value = 0.86 + Math.random() * 0.28;
      const g = this.ctx.createGain();
      g.gain.value = 0.82;
      src.connect(g);
      g.connect(bus);
      src.start(now);
      return;
    }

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

  /** Discrete real pig/boar grunt with cooldown gate & distance echo */
  public playBoarGrunt(distanceMeters: number, pan = 0, delaySec = 0): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (now + delaySec - this.lastGruntTime < 1.15) return;
    this.lastGruntTime = now + delaySec;

    const bus = this.createDistanceBus(distanceMeters, pan);
    const sample = this.samples.boar_grunt;

    if (sample) {
      const src = this.ctx.createBufferSource();
      src.buffer = sample;
      src.playbackRate.value = 0.8 + Math.random() * 0.3;
      const g = this.ctx.createGain();
      g.gain.value = 0.72;
      src.connect(g);
      g.connect(bus);
      src.start(now + delaySec, 0, Math.min(0.6, sample.duration));
      return;
    }

    const start = now + delaySec;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(115, start);
    osc.frequency.exponentialRampToValueAtTime(62, start + 0.15);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, start);
    g.gain.linearRampToValueAtTime(0.25, start + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
    osc.connect(g);
    g.connect(bus);
    osc.start(start);
    osc.stop(start + 0.18);
  }

  /** Play a one-shot loaded sample through the master bus (0 if unavailable). */
  private playOneShotSample(
    sample: AudioBuffer | undefined,
    volume: number,
    rate: number,
    maxDuration?: number
  ): boolean {
    if (!this.ctx || !this.masterGain || !sample) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = sample;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = volume;
    src.connect(g);
    g.connect(this.masterGain);
    const duration = maxDuration === undefined ? undefined : Math.min(maxDuration, sample.duration);
    if (duration !== undefined) {
      src.start(this.ctx.currentTime, 0, duration);
    } else {
      src.start();
    }
    return true;
  }

  /** Real Mosin Nagant bolt lift/unlock clack (Zott820, CC0) */
  public playBoltUnlock(): void {
    if (!this.playOneShotSample(this.samples.bolt_unlock, 0.51, 0.98 + Math.random() * 0.06)) {
      this.playMetallicClick(2950, 0.045, 0.22);
    }
  }

  /** Real bolt extraction / strip-round slide (Zott820, CC0) */
  public playBoltPull(): void {
    if (!this.playOneShotSample(this.samples.bolt_pull, 0.56, 0.98 + Math.random() * 0.05)) {
      this.playMetallicClick(2200, 0.09, 0.18);
    }
  }

  /**
   * Real .30 shell drop/bounce takes (Danwardvs, CC0) with a subtle close-mic
   * brass trace (GrayJoy, CC0). Each take already contains a complete series
   * of bounces, so only the first ground contact triggers it; subsequent
   * physics bounces are already represented in the take. The earlier
   * per-bounce casing samples and synth clicks remain as the fallback path.
   */
  public playBrassBounce(bounceIndex: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    if (bounceIndex === 0) {
      const useFirst = this.shellDropCount % 2 === 0;
      const shellSample = useFirst
        ? (this.samples.shell_30_1 ?? this.samples.shell_30_2)
        : (this.samples.shell_30_2 ?? this.samples.shell_30_1);
      if (shellSample) {
        this.shellDropCount += 1;
        const src = this.ctx.createBufferSource();
        src.buffer = shellSample;
        src.playbackRate.value = 1;
        const g = this.ctx.createGain();
        g.gain.value = useFirst ? 0.45 : 0.43;
        const panner = this.ctx.createStereoPanner();
        panner.pan.value = 0.3;
        src.connect(g);
        g.connect(panner);
        panner.connect(this.masterGain);
        src.start(now);

        // Trace brass sparkle mixed ~9 dB under the .30 take in the approved sequence.
        const traceSample = useFirst
          ? (this.samples.brass_casing_1 ?? this.samples.brass_casing_2)
          : (this.samples.brass_casing_2 ?? this.samples.brass_casing_1);
        if (traceSample) {
          const trace = this.ctx.createBufferSource();
          trace.buffer = traceSample;
          trace.playbackRate.value = 1;
          const tg = this.ctx.createGain();
          tg.gain.value = useFirst ? 0.125 : 0.105;
          const tp = this.ctx.createStereoPanner();
          tp.pan.value = useFirst ? 0.3 : 0.34;
          trace.connect(tg);
          tg.connect(tp);
          tp.connect(this.masterGain);
          trace.start(now);
        }
        return;
      }
    } else if (this.samples.shell_30_1 || this.samples.shell_30_2) {
      return; // bounce sequence is already inside the sample
    }

    const sample =
      bounceIndex % 2 === 0
        ? (this.samples.brass_casing_1 ?? this.samples.brass_casing_2)
        : (this.samples.brass_casing_2 ?? this.samples.brass_casing_1);

    if (sample) {
      const src = this.ctx.createBufferSource();
      src.buffer = sample;
      src.playbackRate.value = 0.96 + Math.random() * 0.08 + bounceIndex * 0.015;
      // Soften the concrete brightness for outdoor grass/soil.
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 7600;
      lp.Q.value = 0.4;
      const g = this.ctx.createGain();
      g.gain.value = Math.max(0.03, 0.34 * Math.pow(0.58, bounceIndex));
      src.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain);
      src.start(now);
      return;
    }

    const vol = Math.max(0.018, 0.075 * Math.pow(0.55, bounceIndex));
    const baseFreq = 4100 + bounceIndex * 320 + Math.random() * 450;
    this.playMetallicClick(baseFreq, 0.036, vol, 0);
    this.playMetallicClick(baseFreq * 1.42, 0.025, vol * 0.65, 0.004);
  }

  /** Subtle Doppler air-zip for .300 SUB rounds in flight before impact */
  public playBulletZip(pan = 0): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1750, now);
    filter.frequency.exponentialRampToValueAtTime(620, now + 0.16);
    filter.Q.value = 2.6;

    const panner = this.ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

    src.connect(filter);
    filter.connect(g);
    g.connect(panner);
    panner.connect(this.masterGain);
    src.start(now, Math.random() * 0.4, 0.18);
  }

  /** Real bolt handle-down lock clack (Zott820, CC0) */
  public playBoltLock(): void {
    if (!this.playOneShotSample(this.samples.bolt_lock, 0.57, 0.99 + Math.random() * 0.04)) {
      this.playMetallicClick(1650, 0.055, 0.18, 0);
      this.playMetallicClick(720, 0.07, 0.2, 0.03);
    }
  }

  /** Real Sauer 404 magazine release / withdrawal (moosegravy, CC0) */
  public playMagOut(): void {
    if (!this.playOneShotSample(this.samples.rifle_mag_out, 0.75, 0.97 + Math.random() * 0.06)) {
      this.playMetallicClick(1450, 0.05, 0.16, 0);
    }
  }

  /** Real Sauer 404 magazine insertion / lock-in (moosegravy, CC0) */
  public playMagIn(): void {
    if (!this.playOneShotSample(this.samples.rifle_mag_in, 0.88, 0.97 + Math.random() * 0.05)) {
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

  public playImpact(
    kind: 'BOAR' | 'DIRT',
    distanceMeters: number,
    pan = 0,
    zone?: 'HEAD' | 'VITALS' | 'BODY' | 'LIMBS'
  ): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const bus = this.createDistanceBus(distanceMeters, pan);

    const shaper = this.ctx.createWaveShaper();
    if (this.satCurve) {
      shaper.curve = this.satCurve;
    }
    shaper.connect(bus);

    if (kind === 'BOAR') {
      // 1. Sharp hide/bone bullet-slap transient
      const slap = this.ctx.createBufferSource();
      slap.buffer = this.noiseBuffer;
      const slapFilter = this.ctx.createBiquadFilter();
      slapFilter.type = 'bandpass';
      slapFilter.frequency.value = zone === 'HEAD' ? 2450 : zone === 'LIMBS' ? 1850 : 1250;
      slapFilter.Q.value = zone === 'HEAD' ? 1.4 : 0.9;
      const sg = this.ctx.createGain();
      sg.gain.setValueAtTime(zone === 'HEAD' ? 0.85 : 0.68, now);
      sg.gain.exponentialRampToValueAtTime(0.001, now + (zone === 'HEAD' ? 0.045 : 0.075));
      slap.connect(slapFilter);
      slapFilter.connect(sg);
      sg.connect(shaper);
      slap.start(now, Math.random() * 0.4, 0.09);

      // 2. Deep wet cavitation thump
      const thump = this.ctx.createOscillator();
      const tg = this.ctx.createGain();
      thump.type = 'triangle';
      thump.frequency.setValueAtTime(zone === 'HEAD' ? 210 : 165, now);
      thump.frequency.exponentialRampToValueAtTime(36, now + 0.095);
      tg.gain.setValueAtTime(zone === 'LIMBS' ? 0.48 : 0.78, now);
      tg.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      thump.connect(tg);
      tg.connect(shaper);
      thump.start(now);
      thump.stop(now + 0.12);

      // 3. Soft low-mid body thud tail
      const meat = this.ctx.createBufferSource();
      meat.buffer = this.noiseBuffer;
      const meatFilter = this.ctx.createBiquadFilter();
      meatFilter.type = 'lowpass';
      meatFilter.frequency.setValueAtTime(620, now);
      meatFilter.frequency.exponentialRampToValueAtTime(180, now + 0.12);
      const mg = this.ctx.createGain();
      mg.gain.setValueAtTime(0.45, now);
      mg.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      meat.connect(meatFilter);
      meatFilter.connect(mg);
      mg.connect(shaper);
      meat.start(now, Math.random() * 0.4, 0.14);
    } else {
      // 1. Heavy turf thud
      const thud = this.ctx.createOscillator();
      const tg = this.ctx.createGain();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(105, now);
      thud.frequency.exponentialRampToValueAtTime(32, now + 0.085);
      tg.gain.setValueAtTime(0.45, now);
      tg.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      thud.connect(tg);
      tg.connect(shaper);
      thud.start(now);
      thud.stop(now + 0.11);

      // 2. Dirt/gravel spray burst
      const dirt = this.ctx.createBufferSource();
      dirt.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(920, now);
      filter.frequency.exponentialRampToValueAtTime(340, now + 0.16);
      filter.Q.value = 0.7;
      const dg = this.ctx.createGain();
      dg.gain.setValueAtTime(0.42, now);
      dg.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      dirt.connect(filter);
      filter.connect(dg);
      dg.connect(shaper);
      dirt.start(now, Math.random() * 0.4, 0.18);

      // 3. Occasional subtle stone ricochet zing (18% chance)
      if (Math.random() < 0.18) {
        const zing = this.ctx.createOscillator();
        zing.type = 'sine';
        const f0 = 1900 + Math.random() * 700;
        zing.frequency.setValueAtTime(f0, now + 0.02);
        zing.frequency.exponentialRampToValueAtTime(f0 * 0.45, now + 0.24);
        const zg = this.ctx.createGain();
        zg.gain.setValueAtTime(0.001, now + 0.02);
        zg.gain.linearRampToValueAtTime(0.11, now + 0.04);
        zg.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        zing.connect(zg);
        zg.connect(bus);
        zing.start(now + 0.02);
        zing.stop(now + 0.26);
      }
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
