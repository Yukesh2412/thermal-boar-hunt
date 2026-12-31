#!/usr/bin/env python3
"""Open-wild variants of RAW rifle_shot_sub.ogg: no ting, no bell, no synthetic crack.
Only pitch shift (rubberband) and open-field echoes/low-passed reflections of the raw shot."""
import os, sys, math, subprocess
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import make_preview as mp

SR, OUT = mp.SR, mp.OUT
SFX = mp.SFX
RAW = os.path.join(SFX, 'rifle_shot_sub.ogg')
MORE = mp.MORE

def pitch_shift(src, semitones):
    if abs(semitones) < 1e-9:
        return mp.decode(src)
    ratio = 2.0 ** (semitones / 12.0)
    tmp = os.path.join(OUT, '_tmp_rb.wav')
    cmd = ['ffmpeg', '-v', 'error', '-y', '-i', src, '-af',
           f'rubberband=pitch={ratio:.6f}:transients=crisp:detector=percussive:pitchq=quality',
           '-ar', str(SR), '-ac', '2', '-c:a', 'pcm_f32le', tmp]
    subprocess.run(cmd, check=True)
    L, R = mp.decode(tmp)
    os.remove(tmp)
    return L, R

def filt_pair(L, R, stages):
    return mp.filt(L, *stages), mp.filt(R, *stages)

def add_st(L, R, sL, sR, t, gain, pan=0.0):
    st = int(round(t * SR)); gl, gr = mp.pan_gains(pan)
    n = min(len(sL), len(L) - st)
    if n <= 0:
        return
    for i in range(n):
        L[st + i] += sL[i] * gain * gl
        R[st + i] += sR[i] * gain * gr

# ---------- echo patterns (s, gain, lp_hz, hp_hz, pan) ----------
ECHO_BALANCED = [
    (0.075, 0.360, 5000, 150, -0.28),
    (0.140, 0.300, 3800, 160,  0.32),
    (0.240, 0.240, 2800, 180, -0.38),
    (0.380, 0.185, 2000, 190,  0.38),
    (0.580, 0.135, 1500, 200, -0.32),
    (0.840, 0.095, 1100, 200,  0.28),
    (1.150, 0.065,  850, 200, -0.22),
]
ECHO_WIDE = [
    (0.110, 0.440, 4800, 140, -0.36),
    (0.210, 0.375, 3600, 150,  0.40),
    (0.360, 0.300, 2600, 170, -0.44),
    (0.570, 0.230, 1900, 180,  0.42),
    (0.850, 0.170, 1400, 190, -0.36),
    (1.200, 0.120, 1050, 190,  0.30),
    (1.650, 0.080,  800, 180, -0.24),
]

def render_shot(Lp, Rp, echoes, dry_len=0):
    """Returns stereo buffer: dry at 0 + low-passed echoes of the same raw shot."""
    last = echoes[-1][0] if echoes else 0.0
    dur = max(dry_len, last + len(Lp) / SR + 0.08)
    n = int(round(dur * SR))
    L = [0.0] * n; R = [0.0] * n
    add_st(L, R, Lp, Rp, 0.0, 1.0, 0.0)
    for delay, gain, lp_hz, hp_hz, pan in echoes:
        eL, eR = filt_pair(Lp, Rp, [('hp', hp_hz, 0.707), ('lp', lp_hz, 0.707), ('lp', lp_hz, 0.707)])
        add_st(L, R, eL, eR, delay, gain, pan)
    return L, R

def echoes_only(Lp, Rp, echoes):
    last = echoes[-1][0]
    n = int(round((last + len(Lp) / SR + 0.05) * SR))
    L = [0.0] * n; R = [0.0] * n
    for delay, gain, lp_hz, hp_hz, pan in echoes:
        eL, eR = filt_pair(Lp, Rp, [('hp', hp_hz, 0.707), ('lp', lp_hz, 0.707), ('lp', lp_hz, 0.707)])
        add_st(L, R, eL, eR, delay, gain, pan)
    return L, R

def save(name, L, R, peak=0.89, fade=0.18):
    L, R = mp.finalize(list(L), list(R), peak=peak, fade=fade)
    mp.encode(name, L, R)
    print('wrote', name, round(len(L) / SR, 2), 's')

# pitched sources
raw0 = pitch_shift(RAW, 0.0)
raw3 = pitch_shift(RAW, 3.0)
raw45 = pitch_shift(RAW, 4.5)
print('lengths', [round(len(x[0]) / SR, 3) for x in (raw0, raw3, raw45)])

# base / dry / echo-only / mixes
save('wild_base_raw', *mp.norm(*raw0, target=0.85))

# high pitch dry (+3 st)
save('wild_high_pitch_dry', *raw3, fade=0.05)

# echo only, 0 st (balanced)
eL, eR = echoes_only(*raw0, ECHO_BALANCED)
save('wild_echo_only_balanced', eL, eR, peak=0.80)

# natural echo, no pitch
save('wild_echo_balanced_0st', *render_shot(*raw0, ECHO_BALANCED))

# recommended: +3 st with balanced open echoes
L3e, R3e = render_shot(*raw3, ECHO_BALANCED)
save('wild_high3_echo_balanced', L3e, R3e)

# stronger: +4.5 st with wide/long echoes
L45e, R45e = render_shot(*raw45, ECHO_WIDE)
save('wild_high45_echo_wide', L45e, R45e)

# also +3 st with wide echoes? Useful middle ground (+3 pitch, wide echo)
L3w, R3w = render_shot(*raw3, ECHO_WIDE)
save('wild_high3_echo_wide', L3w, R3w)

# ---------- full sequence with shell / reload / night ambience ----------
def trim_mp3(path, ss, to):
    tmp = os.path.join(OUT, '_tmp_trim.wav')
    d = max(0.02, to - ss)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', path,
                    '-af', f'atrim={ss}:{to},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.002,afade=t=out:st={max(0.01,d-0.08):.3f}:d=0.08',
                    tmp], check=True)
    L, R = mp.decode(tmp); os.remove(tmp)
    return mp.norm(L, R)

shellA = trim_mp3(os.path.join(MORE, '205126.mp3'), 0.42, 1.60)
shellB = trim_mp3(os.path.join(MORE, '205126.mp3'), 2.84, 4.25)
for pair in (shellA, shellB):
    pair[0][:] = mp.filt(pair[0], ('hp', 180, 0.7), ('lp', 7000, 0.7))
    pair[1][:] = mp.filt(pair[1], ('hp', 180, 0.7), ('lp', 7000, 0.7))
mag_out = mp.norm(*mp.decode(os.path.join(SFX, 'rifle_mag_out.ogg')))
mag_in = mp.norm(*mp.decode(os.path.join(SFX, 'rifle_mag_in.ogg')))
bolt_unlock = mp.norm(*mp.decode(os.path.join(SFX, 'bolt_unlock.ogg')))
bolt_pull = mp.norm(*mp.decode(os.path.join(SFX, 'bolt_pull.ogg')))
bolt_lock = mp.norm(*mp.decode(os.path.join(SFX, 'bolt_lock.ogg')))
brass1 = mp.norm(*mp.decode(os.path.join(SFX, 'brass_casing_01.ogg')))
brass2 = mp.norm(*mp.decode(os.path.join(SFX, 'brass_casing_02.ogg')))
crickets = mp.decode(os.path.join(SFX, 'night_crickets.ogg'))

def build_sequence(shot_choice, dur=6.8, ambient=True):
    n = int(dur * SR); L = [0.0] * n; R = [0.0] * n
    src = shot_choice
    def add(sigL, sigR, t, gain=1.0, pan=0.0):
        st = int(round(t * SR)); m = min(len(sigL), n - st)
        if m <= 0: return
        gl, gr = mp.pan_gains(pan)
        for i in range(m):
            L[st + i] += sigL[i] * gain * gl
            R[st + i] += sigR[i] * gain * gr
    # Shot 1 at 0.0 (normalized to 0.89 peak so layers have same relative balance as mixes)
    sL, sR = mp.finalize(list(src[0]), list(src[1]), peak=0.89, fade=0.15)
    add(sL, sR, 0.0, 1.0)
    add(*bolt_unlock, 0.14, 0.50, 0.18)
    add(*bolt_pull, 0.30, 0.56, 0.22)
    add(*bolt_lock, 0.58, 0.58, 0.22)
    add(*shellA, 0.66, 0.42, 0.30)
    add(*brass1, 0.66, 0.10, 0.30)
    # reload at 1.50, mirroring 2.2s state machine
    t0 = 1.50
    add(*mag_out, t0, 0.68, 0.22)
    add(*mag_in, t0 + 1.05, 0.72, 0.20)
    add(*bolt_pull, t0 + 1.60, 0.52, 0.22)
    add(*bolt_lock, t0 + 1.95, 0.56, 0.22)
    # Shot 2 at 4.10
    t2 = 4.10
    add(sL, sR, t2, 1.0)
    add(*bolt_unlock, t2 + 0.14, 0.50, 0.18)
    add(*bolt_pull, t2 + 0.30, 0.56, 0.22)
    add(*bolt_lock, t2 + 0.58, 0.58, 0.22)
    add(*shellB, t2 + 0.66, 0.40, 0.30)
    add(*brass2, t2 + 0.66, 0.09, 0.34)
    if ambient:
        g = 0.42; off = int(2.0 * SR)
        for i in range(n):
            if off + i >= len(crickets[0]): break
            tt = i / SR
            env = 1.0
            if tt < 0.015: env = tt / 0.015
            if tt > dur - 0.45: env = max(0.0, (dur - tt) / 0.45)
            L[i] += crickets[0][off + i] * g * env
            R[i] += crickets[1][off + i] * g * env
    L, R = mp.finalize(L, R, peak=0.89, fade=0.25)
    return L, R

for name, src, amb in [
    ('wild_sequence_high3_echo_balanced_dry', (L3e, R3e), False),
    ('wild_sequence_high45_echo_wide_dry', (L45e, R45e), False),
    ('wild_sequence_high3_echo_balanced_night', (L3e, R3e), True),
    ('wild_sequence_high45_echo_wide_night', (L45e, R45e), True),
]:
    L, R = build_sequence(src, ambient=amb)
    mp.encode(name, L, R)
    print('wrote', name)
