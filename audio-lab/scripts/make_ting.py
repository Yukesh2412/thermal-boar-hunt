#!/usr/bin/env python3
"""Strip the raw suppressed shot into bands and use ITS OWN transient/noise to
excite a metallic resonator bank (no bell-like sine ping layer)."""
import os, sys, math, random, subprocess
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import make_preview as mp

SR, OUT = mp.SR, mp.OUT
SFX = mp.SFX

rawL, rawR = mp.S['body']
raw = [(l + r) * 0.5 for l, r in zip(rawL, rawR)]
# find real acoustic onset in the raw clip (has ~33 ms lead-in silence)
on = next(i for i, v in enumerate(raw) if abs(v) > 0.03)
print('raw onset', round(on / SR, 4), 's, len', round(len(raw) / SR, 3))

def hp(sig, f, q=0.707, n=2):
    for _ in range(n):
        sig = mp.filt(sig, ('hp', f, q))
    return sig

def with_tail(sig, n, start=0):
    out = [0.0] * n
    k = min(len(sig), n - start)
    out[start:start + k] = sig[:k]
    return out

def env_gate(sig, decay, onset=on, attack=0.0003, start=None):
    """silence before onset, then exp(-t/decay) envelope from onset"""
    out = [0.0] * len(sig)
    atk = max(1, int(attack * SR))
    for i in range(onset, len(sig)):
        j = i - onset
        a = 1.0 if j >= atk else j / atk
        out[i] = sig[i] * a * math.exp(-j / SR / decay)
    return out

# ---------- stripped bands of the raw sample ----------
# upper band: the air / crack already present in the recording
strip_hi = hp(raw, 2400.0, 0.707, 2)
# short transient lift derived directly from the raw attack (for alt variant)
raw_crack = mp.norm(env_gate(hp(raw, 1500.0, 0.707, 2), 0.0065), [0.0] * len(raw))[0]
raw_crack_L = raw_crack
# mono buffer above; stereo duplicate is fine for crack

# resonator bank excited by the raw upper/mid noise (source-excited metal)
# 11 inharmonic modes, short decays (13-95 ms) -> gritty metal tang, not a sustained bell
MODES = [
    # freq,  Q,    gain
    (1480.0, 300.0, 0.55),
    (1830.0, 360.0, 0.60),
    (2170.0, 620.0, 0.78),
    (2890.0, 560.0, 0.72),
    (3640.0, 540.0, 0.66),
    (4310.0, 560.0, 0.60),
    (5120.0, 500.0, 0.54),
    (6250.0, 620.0, 0.50),
    (7380.0, 560.0, 0.42),
    (8720.0, 540.0, 0.38),
    (10100.0, 460.0, 0.30),
]
exc_base = hp(raw, 900.0, 0.707, 2)
# sharpen transient a touch so resonators see a strong edge like a real strike
exc = [math.tanh(v * 2.4) for v in exc_base]
# add a matching raw-noise burst (high band) so modes get broadband excitation
exc_hi = hp(raw, 2200.0, 0.707, 2)
exc = [a + 0.9 * b for a, b in zip(exc, exc_hi)]

ring = [0.0] * len(raw)
for f, q, g in MODES:
    bq = mp.Biquad('bp', f, q)
    out = [bq.process(v) for v in exc]
    for i in range(len(raw)):
        ring[i] += out[i] * g

# add a tiny bit of second detuned partner for 4 low modes: creates dense beat/grit
for f, q, g in [(2176.0, 520.0, 0.34), (2897.0, 470.0, 0.32), (3649.0, 450.0, 0.28), (4320.0, 430.0, 0.24)]:
    bq = mp.Biquad('bp', f, q)
    out = [bq.process(v) for v in exc]
    for i in range(len(raw)):
        ring[i] += out[i] * g

# shhh: raw's own high band with a fast decay, gives gritty air on the strike
shhh = env_gate(strip_hi, 0.055, onset=on, attack=0.0008)
ring = [r + 0.055 * s for r, s in zip(ring, shhh)]
ring = hp(ring, 1200.0, 0.707, 1)
ring = mp.norm(ring, ring)[0]

# stereo spread: slightly different length paths L/R for ting (width), raw mono-center
def stereo(mono, spread=False):
    if not spread:
        return list(mono), list(mono)
    L = list(mono); R = list(mono)
    # haas-ish micro-offset for upper content only
    d = int(0.00042 * SR)
    for i in range(len(mono) - d):
        R[i + d] = 0.78 * mono[i] + 0.22 * R[i + d]
        L[i] = 0.78 * mono[i] + 0.22 * L[i]
    return L, R

# normalize stems
def norm_mono(s):
    p = max(abs(v) for v in s) or 1.0
    return [v / p for v in s]

strip_hi = norm_mono(strip_hi)
raw_crack = norm_mono(raw_crack)
raw_crack = env_gate(raw_crack, 0.009, onset=on, attack=0.0002)
raw_crack = norm_mono(raw_crack)
thump = mp.make_thump(dur=0.9)
# find thump onset? starts immediately by design; align to raw onset
def shift(sig, delay):
    out = [0.0] * len(sig)
    k = max(0, len(sig) - delay)
    out[delay:delay + k] = sig[:k]
    return out
thump = shift(thump, on)

# ---------- mixes (each normalized later by save) ----------
def mono_to_st(L, R, g=1.0):
    return [v * g for v in L], [v * g for v in R]

# v1: raw + lifted own highs + thump (no added metal, no bell)
v1 = [0.82 * r + 0.30 * s + 0.18 * t for r, s, t in zip(raw, strip_hi, thump)]
# v2: raw + lifted highs + source-excited metal ting + thump
v2 = [0.80 * r + 0.18 * s + 0.30 * g + 0.17 * t for r, s, g, t in zip(raw, strip_hi, ring, thump)]
# v3: v2 + short crack derived from raw attack
v3 = [0.78 * r + 0.16 * s + 0.28 * g + 0.24 * c + 0.18 * t for r, s, g, c, t in zip(raw, strip_hi, ring, raw_crack, thump)]

def save_stereo(name, mono, peak=0.89, dur=None, fade=0.04):
    n = len(mono) if dur is None else min(len(mono), int(dur * SR))
    L, R = mono_to_st(mono[:n], mono[:n])
    L, R = mp.finalize(L, R, peak=peak, fade=fade)
    mp.encode(name, L, R)
    print('wrote', name, round(n / SR, 2), 's')

# lead-in: file starts with 33ms non-silent tail? no, raw has lead-in silence; keep natural start for A/B
# output mixes (2.0 s for context of tail + later blank not needed)
for name, m in [('ting_v1_raw_strip', v1), ('ting_v2_source_ting', v2), ('ting_v3_source_ting_crack', v3)]:
    save_stereo(name, m, peak=0.89, dur=1.15, fade=0.05)

# solo audition stems (mono, trimmed to natural tail)
for name, m, dur in [
    ('ting_stem_highstrip', strip_hi, 0.55),
    ('ting_stem_resonator', ring, 0.85),
    ('ting_stem_rawcrack', raw_crack, 0.20),
    ('ting_stem_thump', thump, 0.35),
]:
    save_stereo(name, m, peak=0.80, dur=dur, fade=0.03)

# ---------- full sequence with v2 shot stack, shell 205126, reload, night bed ----------
def trim_mp3(path, ss, to):
    tmp = os.path.join(OUT, '_tmp_trim.wav')
    d = max(0.02, to - ss)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', path,
                    '-af', f'atrim={ss}:{to},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.002,afade=t=out:st={max(0.01,d-0.08):.3f}:d=0.08',
                    tmp], check=True)
    L, R = mp.decode(tmp); os.remove(tmp)
    return mp.norm(L, R)

more = mp.MORE
shellA = trim_mp3(os.path.join(more, '205126.mp3'), 0.42, 1.60)
shellB = trim_mp3(os.path.join(more, '205126.mp3'), 2.84, 4.25)
for pair in (shellA, shellB):
    pair[0][:] = mp.filt(pair[0], ('hp', 180, 0.7), ('lp', 7000, 0.7))
    pair[1][:] = mp.filt(pair[1], ('hp', 180, 0.7), ('lp', 7000, 0.7))
mag_out = mp.norm(*mp.decode(os.path.join(SFX, 'rifle_mag_out.ogg')))
mag_in = mp.norm(*mp.decode(os.path.join(SFX, 'rifle_mag_in.ogg')))
crickets = mp.decode(os.path.join(SFX, 'night_crickets.ogg'))
impactA = mp.make_impact(seed=31)
impactB = mp.make_impact(seed=32)

def build_sequence(ambient=True, dur=6.5):
    n = int(dur * SR); L = [0.0] * n; R = [0.0] * n
    def add(L1, R1, t, g=1.0):
        st = int(round(t * SR)); m = min(len(L1), n - st)
        for i in range(m):
            L[st + i] += L1[i] * g; R[st + i] += R1[i] * g
    def add_mono(M, t, g=1.0):
        st = int(round(t * SR)); m = min(len(M), n - st)
        for i in range(m):
            L[st + i] += M[i] * g; R[st + i] += M[i] * g
    def shot(t, idx):
        mix = v2 if idx == 0 else v3  # shot 1 = v2, shot 2 = v3 (gives tiny natural variation)
        # note both include raw; add as stereo mono-center
        add(mix, mix, t, 1.0)
        # bolt + brass + impact layers from repo foley
        add(*mp.S['bolt_unlock'], t + 0.14, 0.50)
        add(*mp.S['bolt_pull'], t + 0.30, 0.56)
        add(*mp.S['bolt_lock'], t + 0.58, 0.58)
        add_mono(impactA if idx == 0 else impactB, t + 0.23, 0.25)
    shot(0.0, 0)
    # shell take A at 0.66s (pan right)
    gl, gr = mp.pan_gains(0.30)
    st = int(0.66 * SR)
    for i in range(min(len(shellA[0]), n - st)):
        L[st + i] += shellA[0][i] * 0.42 * gl; R[st + i] += shellA[1][i] * 0.42 * gr
    st = int(0.66 * SR)
    for i in range(min(len(mp.S['brass1'][0]), n - st)):
        L[st + i] += mp.S['brass1'][0][i] * 0.10 * gl; R[st + i] += mp.S['brass1'][1][i] * 0.10 * gr
    # reload at 1.50s, mirroring 2.2s state machine
    t0 = 1.50
    add(*mag_out, t0, 0.68); add(*mag_in, t0 + 1.05, 0.72)
    add(*mp.S['bolt_pull'], t0 + 1.60, 0.52); add(*mp.S['bolt_lock'], t0 + 1.95, 0.56)
    # shot 2 at 4.10s
    t2 = 4.10
    shot(t2, 1)
    gl, gr = mp.pan_gains(0.30); st = int((t2 + 0.66) * SR)
    for i in range(min(len(shellB[0]), n - st)):
        L[st + i] += shellB[0][i] * 0.40 * gl; R[st + i] += shellB[1][i] * 0.40 * gr
    gl, gr = mp.pan_gains(0.34); st = int((t2 + 0.66) * SR)
    for i in range(min(len(mp.S['brass2'][0]), n - st)):
        L[st + i] += mp.S['brass2'][0][i] * 0.09 * gl; R[st + i] += mp.S['brass2'][1][i] * 0.09 * gr
    if ambient:
        g = 0.42; off = int(2.0 * SR)
        for i in range(n):
            if off + i >= len(crickets[0]): break
            tt = i / SR
            env = 1.0
            if tt < 0.015: env = tt / 0.015
            if tt > dur - 0.35: env = max(0.0, (dur - tt) / 0.35)
            L[i] += crickets[0][off + i] * g * env
            R[i] += crickets[1][off + i] * g * env
    return L, R

for name, amb in [('ting_sequence_source_ting_with_night_ambience', True), ('ting_sequence_source_ting', False)]:
    L, R = build_sequence(ambient=amb)
    L, R = mp.finalize(L, R, peak=0.89, fade=0.15)
    mp.encode(name, L, R)
    print('wrote', name)

# raw unmodified reference is already in page (raw_repo_rifle_shot_sub.ogg, 0.77s)
