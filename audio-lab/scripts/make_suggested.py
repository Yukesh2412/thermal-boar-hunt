#!/usr/bin/env python3
"""Curated 'suggested final blend' sequences: shot -> bolt -> shell -> 2.2 s reload -> shot 2, with optional night ambience."""
import os, sys, subprocess
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import make_preview as mp   # builds/loads shared helpers and samples

SR, OUT = mp.SR, mp.OUT
SFX = mp.SFX

# ---- extra clips: Danwardvs .30 shell bouncing (205126), two takes ----
def trim_mp3(path, ss, to):
    tmp = os.path.join(OUT, '_tmp_trim.wav')
    d = max(0.02, to - ss)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', path,
                    '-af', f'atrim={ss}:{to},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.002,afade=t=out:st={max(0.01,d-0.08):.3f}:d=0.08',
                    tmp], check=True)
    L, R = mp.decode(tmp); os.remove(tmp)
    return mp.norm(L, R)

shellA = trim_mp3(os.path.join(mp.MORE, '205126.mp3'), 0.42, 1.60)
shellB = trim_mp3(os.path.join(mp.MORE, '205126.mp3'), 2.84, 4.25)
shellA = mp.filt(shellA[0], ('hp', 180, 0.7), ('lp', 7000, 0.7)), mp.filt(shellA[1], ('hp', 180, 0.7), ('lp', 7000, 0.7))
shellB = mp.filt(shellB[0], ('hp', 180, 0.7), ('lp', 7000, 0.7)), mp.filt(shellB[1], ('hp', 180, 0.7), ('lp', 7000, 0.7))

S = mp.S
mag_out = mp.norm(*mp.decode(os.path.join(SFX, 'rifle_mag_out.ogg')))
mag_in = mp.norm(*mp.decode(os.path.join(SFX, 'rifle_mag_in.ogg')))

# night ambience bed (first 10 s of the repo crickets loop)
crickets = mp.decode(os.path.join(SFX, 'night_crickets.ogg'))
print('crickets len', len(crickets[0]) / SR)

def build_suggested(subsonic=False, ambient=True, seed=0):
    DUR = 6.5
    n = int(DUR * SR)
    L = [0.0] * n; R = [0.0] * n

    def add(a, b):
        for i in range(n):
            L[i] += a[i]; R[i] += b[i]

    # shot 1 at 0.0
    L1, R1, st1 = mp.build_shot(DUR, 0.0, subsonic=subsonic, seed=seed)
    # remove build_shot's default brass stems, we use the Danwardvs take instead
    L1 = [x - y for x, y in zip(L1, st1['brass'][0])]
    R1 = [x - y for x, y in zip(R1, st1['brass'][1])]
    add(L1, R1)
    # .30 casing drop + natural bounce, starting just after ejection (~0.66 s)
    mp.add_stereo(L, R, shellA[0], shellA[1], 0.66, 0.42, pan=0.30, fade_out=0.06)
    mp.add_stereo(L, R, *S['brass1'], 0.66, 0.10, pan=0.30, fade_out=0.05)

    # manual reload at 1.50 s over 2.2 s (mirrors SuppressedRifle reload timing)
    t0 = 1.50
    mp.add_stereo(L, R, mag_out[0], mag_out[1], t0 + 0.00, 0.68, pan=0.22)
    mp.add_stereo(L, R, mag_in[0], mag_in[1], t0 + 1.05, 0.72, pan=0.20)
    mp.add_stereo(L, R, *S['bolt_pull'], t0 + 1.60, 0.52, pan=0.22)
    mp.add_stereo(L, R, *S['bolt_lock'], t0 + 1.95, 0.56, pan=0.22)

    # shot 2 at 4.10
    t2 = 4.10
    L2, R2, st2 = mp.build_shot(DUR, t2, subsonic=subsonic, seed=seed + 1)
    L2 = [x - y for x, y in zip(L2, st2['brass'][0])]
    R2 = [x - y for x, y in zip(R2, st2['brass'][1])]
    add(L2, R2)
    mp.add_stereo(L, R, shellB[0], shellB[1], t2 + 0.66, 0.40, pan=0.30, fade_out=0.06)
    mp.add_stereo(L, R, *S['brass2'], t2 + 0.66, 0.09, pan=0.34, fade_out=0.05)

    if ambient:
        # subtle night-cricket bed at roughly -36 dBFS RMS, under the whole sequence
        g = 0.42
        off = int(2.0 * SR)
        dur = len(L) / SR
        for i in range(len(L)):
            if off + i >= len(crickets[0]): break
            t = i / SR
            env = 1.0
            if t < 0.015: env = t / 0.015
            if t > dur - 0.35: env = max(0.0, (dur - t) / 0.35)
            L[i] += crickets[0][off + i] * g * env
            R[i] += crickets[1][off + i] * g * env
    return L, R

for mode in ('supersonic', 'subsonic'):
    sub = mode == 'subsonic'
    for amb in (False, True):
        L, R = build_suggested(subsonic=sub, ambient=amb)
        name = f'suggested_{mode}' + ('_with_night_ambience' if amb else '')
        L, R = mp.finalize(L, R, peak=0.89, fade=0.15)
        mp.encode(name, L, R)
        print('wrote', name)
