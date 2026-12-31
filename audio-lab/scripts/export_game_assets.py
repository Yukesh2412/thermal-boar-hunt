#!/usr/bin/env python3
"""Export the approved production SFX from the audio-lab drafts.

Outputs (relative to repo root):
  public/sfx/rifle_shot_wild.ogg  <- approved draft wild_high3_echo_balanced.ogg
                                     (RAW rifle_shot_sub.ogg +3 st pitch + balanced dry echoes)
  public/sfx/shell_30_01.ogg      <- Danwardvs '.30 Shell Bouncing' (205126) take A
  public/sfx/shell_30_02.ogg      <- Danwardvs '.30 Shell Bouncing' (205126) take B

Run from anywhere:  python3 audio-lab/scripts/export_game_assets.py
Requires: ffmpeg with libvorbis (and the drafts/candidates folders in audio-lab/).
"""
import array, math, os, shutil, subprocess, wave

HERE = os.path.dirname(os.path.abspath(__file__))
LAB = os.path.dirname(HERE)
REPO = os.path.dirname(LAB)
DRAFTS = os.path.join(LAB, 'drafts')
CANDIDATES = os.path.join(LAB, 'candidates')
SFX = os.path.join(REPO, 'public', 'sfx')
SR = 48000

# ---------- approved game shot ----------
APPROVED_DRAFT = os.path.join(DRAFTS, 'wild_high3_echo_balanced.ogg')
SHOT_OUT = os.path.join(SFX, 'rifle_shot_wild.ogg')

# ---------- minimal stdlib + ffmpeg helpers ----------
def decode_f32(path, extra_af=None):
    cmd = ['ffmpeg', '-v', 'error', '-i', path]
    if extra_af:
        cmd += ['-af', extra_af]
    cmd += ['-ac', '2', '-ar', str(SR), '-f', 'f32le', '-']
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    a = array.array('f'); a.frombytes(raw)
    return list(a[0::2]), list(a[1::2])

class Biquad:
    def __init__(self, kind, f0, q=0.707):
        w0 = 2 * math.pi * f0 / SR
        cs, sn = math.cos(w0), math.sin(w0)
        alpha = sn / (2 * q)
        if kind == 'lp':
            b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2
        elif kind == 'hp':
            b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2
        else:
            raise ValueError(kind)
        a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha
        self.b0, self.b1, self.b2 = b0 / a0, b1 / a0, b2 / a0
        self.a1, self.a2 = a1 / a0, a2 / a0
        self.x1 = self.x2 = self.y1 = self.y2 = 0.0
    def process(self, x):
        y = self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2 - self.a1 * self.y1 - self.a2 * self.y2
        self.x2, self.x1 = self.x1, x
        self.y2, self.y1 = self.y1, y
        return y

def filter_pair(L, R, stages):
    for kind, f0, q in stages:
        bqL = Biquad(kind, f0, q); bqR = Biquad(kind, f0, q)
        L = [bqL.process(v) for v in L]
        R = [bqR.process(v) for v in R]
    return L, R

def write_wav(path, L, R):
    n = len(L)
    data = array.array('h', [0]) * (n * 2)
    for i in range(n):
        data[2 * i] = int(max(-1.0, min(1.0, L[i])) * 32767.0)
        data[2 * i + 1] = int(max(-1.0, min(1.0, R[i])) * 32767.0)
    with wave.open(path, 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(data.tobytes())

def render_shell(name, ss, to, peak=0.89):
    src = os.path.join(CANDIDATES, '205126.mp3')
    dur = max(0.02, to - ss)
    af = (f'atrim={ss}:{to},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.002,'
          f'afade=t=out:st={max(0.01, dur - 0.08):.3f}:d=0.08')
    L, R = decode_f32(src, af)
    L, R = filter_pair(L, R, [('hp', 180.0, 0.707), ('lp', 7000.0, 0.707)])
    p = max(max(abs(v) for v in L), max(abs(v) for v in R), 1e-9)
    k = peak / p
    L = [v * k for v in L]; R = [v * k for v in R]
    tmp = os.path.join(SFX, f'_tmp_{name}.wav')
    out = os.path.join(SFX, name)
    write_wav(tmp, L, R)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', tmp, '-c:a', 'libvorbis', '-q:a', '7', out], check=True)
    os.remove(tmp)
    print(f'wrote {out} ({len(L) / SR:.2f} s)')

def main():
    os.makedirs(SFX, exist_ok=True)
    if not os.path.exists(APPROVED_DRAFT):
        raise SystemExit(f'Missing approved draft: {APPROVED_DRAFT}\nRun audio-lab/scripts/make_wild.py first.')
    shutil.copyfile(APPROVED_DRAFT, SHOT_OUT)
    print(f'wrote {SHOT_OUT} (copied from audio-lab/drafts/wild_high3_echo_balanced.ogg)')
    render_shell('shell_30_01.ogg', 0.42, 1.60)
    render_shell('shell_30_02.ogg', 2.84, 4.25)

if __name__ == '__main__':
    main()
