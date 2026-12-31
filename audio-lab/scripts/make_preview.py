#!/usr/bin/env python3
"""Build temporary ASMR suppressed-hunting-rifle previews (48 kHz stereo) in pure stdlib."""
import array, math, os, random, subprocess, wave

SR = 48000
HERE = os.path.dirname(os.path.abspath(__file__))
LAB = os.path.dirname(HERE)
REPO = os.path.dirname(LAB)
OUT = os.path.join(LAB, 'drafts')
SFX = os.path.join(REPO, 'public', 'sfx')
MORE = os.path.join(LAB, 'candidates')
os.makedirs(OUT, exist_ok=True)

def decode(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '2', '-ar', str(SR), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    a = array.array('f'); a.frombytes(raw)
    return list(a[0::2]), list(a[1::2])

def peak_of(L, R):
    return max(max((abs(v) for v in L), default=0.0), max((abs(v) for v in R), default=0.0))

def norm(L, R, target=1.0):
    p = peak_of(L, R)
    if p <= 1e-9:
        return L, R
    k = target / p
    return [v * k for v in L], [v * k for v in R]

def write_wav(name, L, R):
    path = os.path.join(OUT, name)
    n = len(L)
    data = array.array('h', [0]) * (n * 2)
    j = 0
    for i in range(n):
        l = max(-1.0, min(1.0, L[i])); r = max(-1.0, min(1.0, R[i]))
        data[j] = int(l * 32767.0); data[j + 1] = int(r * 32767.0); j += 2
    with wave.open(path, 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(data.tobytes())
    return path

def encode(name, L, R, q=7):
    wav = write_wav(name + '.wav', L, R)
    ogg = os.path.join(OUT, name + '.ogg')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', wav, '-c:a', 'libvorbis', '-q:a', str(q), ogg], check=True)
    os.remove(wav)
    return ogg

class Biquad:
    def __init__(self, kind, f0, q=0.707):
        w0 = 2 * math.pi * f0 / SR
        cs, sn = math.cos(w0), math.sin(w0)
        alpha = sn / (2 * q)
        if kind == 'lp':
            b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2
            a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha
        elif kind == 'hp':
            b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2
            a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha
        elif kind == 'bp':
            b0 = alpha; b1 = 0; b2 = -alpha
            a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha
        else:
            raise ValueError(kind)
        self.b0, self.b1, self.b2 = b0 / a0, b1 / a0, b2 / a0
        self.a1, self.a2 = a1 / a0, a2 / a0
        self.x1 = self.x2 = self.y1 = self.y2 = 0.0
    def process(self, x):
        y = self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2 - self.a1 * self.y1 - self.a2 * self.y2
        self.x2, self.x1 = self.x1, x; self.y2, self.y1 = self.y1, y
        return y

def filt(sig, *stages):
    out = sig
    for kind, f0, q in stages:
        bq = Biquad(kind, f0, q)
        out = [bq.process(v) for v in out]
    return out

def pan_gains(pan):
    return (1.0 - pan if pan > 0 else 1.0), (1.0 + pan if pan < 0 else 1.0)

def add_stereo(L, R, sL, sR, t, gain=1.0, pan=0.0, max_dur=None, fade_out=0.02):
    start = int(round(t * SR)); gl, gr = pan_gains(pan)
    n = min(len(sL), len(L) - start)
    if max_dur is not None: n = min(n, int(max_dur * SR))
    if n <= 0: return
    fo = min(n, int(fade_out * SR))
    for i in range(n):
        f = (n - 1 - i) / fo if fo and i >= n - fo else 1.0
        L[start + i] += sL[i] * gain * gl * f
        R[start + i] += sR[i] * gain * gr * f

def add_mono(L, R, sig, t, gain=1.0, pan=0.0, max_dur=None, fade_out=0.01):
    start = int(round(t * SR)); gl, gr = pan_gains(pan)
    n = min(len(sig), len(L) - start)
    if max_dur is not None: n = min(n, int(max_dur * SR))
    if n <= 0: return
    fo = min(n, int(fade_out * SR))
    for i in range(n):
        f = (n - 1 - i) / fo if fo and i >= n - fo else 1.0
        s = sig[i] * gain * f
        L[start + i] += s * gl; R[start + i] += s * gr

def add_echoes(L, R, sL, sR, echoes):
    for delay, gain, lp_hz, pan in echoes:
        bqL = Biquad('lp', lp_hz, 0.707); bqR = Biquad('lp', lp_hz, 0.707)
        eL = [bqL.process(v) for v in sL]; eR = [bqR.process(v) for v in sR]
        add_stereo(L, R, eL, eR, delay, gain, pan)

# ---------- synthesized layers ----------
def make_crack(dur=0.075, seed=11):
    n = int(dur * SR); rnd = random.Random(seed)
    noise = [rnd.uniform(-1, 1) for _ in range(n)]
    body = filt(noise, ('hp', 1500, 0.7), ('hp', 1500, 0.7), ('lp', 7800, 0.7), ('lp', 7800, 0.7))
    click = filt(noise, ('hp', 4200, 0.7), ('hp', 4200, 0.7), ('lp', 11000, 0.7))
    out = []
    for i in range(n):
        t = i / SR
        a = 1.0 if t >= 0.0004 else t / 0.0004
        out.append(body[i] * a * math.exp(-t / 0.0038) * 0.85 + click[i] * math.exp(-t / 0.0009) * 0.55)
    out = [math.tanh(v * 1.3) / 1.3 for v in out]
    p = max(abs(v) for v in out) or 1.0
    return [v / p for v in out]

def make_ping(dur=0.70, base=1900.0, seed=3):
    n = int(dur * SR); rnd = random.Random(seed)
    partials = [(1.000, 0.60, 0.240), (1.472, 0.50, 0.185), (2.090, 0.42, 0.135),
                (2.560, 0.28, 0.095), (3.180, 0.16, 0.065), (4.010, 0.09, 0.040)]
    out = [0.0] * n
    for ratio, amp, tau in partials:
        det = 1.0 + rnd.uniform(-0.004, 0.004)
        ph1 = rnd.uniform(0, 2 * math.pi); f1 = base * ratio * det; f2 = f1 * 1.006
        w1 = 2 * math.pi * f1 / SR; w2 = 2 * math.pi * f2 / SR
        for i in range(n):
            t = i / SR
            env = (1.0 - math.exp(-t / 0.0012)) * math.exp(-t / tau)
            out[i] += amp * env * (math.sin(w1 * i + ph1) + 0.35 * math.sin(w2 * i + ph1 * 0.7))
    out = filt(out, ('hp', 1200, 0.7))
    p = max(abs(v) for v in out) or 1.0
    return [v / p for v in out]

def make_thump(dur=0.30):
    n = int(dur * SR); out = [0.0] * n; phase = 0.0
    for i in range(n):
        t = i / SR
        f = 52.0 + (125.0 - 52.0) * math.exp(-t / 0.022)
        phase += 2 * math.pi * f / SR
        out[i] = math.tanh(math.sin(phase) * 1.4) * (1.0 - math.exp(-t / 0.0015)) * math.exp(-t / 0.050)
    p = max(abs(v) for v in out) or 1.0
    return [v / p for v in out]

def make_pfft(dur=0.22, seed=21):
    n = int(dur * SR); rnd = random.Random(seed)
    noise = [rnd.uniform(-1, 1) for _ in range(n)]
    body = filt(noise, ('hp', 110, 0.7), ('lp', 1300, 0.7), ('lp', 1300, 0.5))
    puff = filt(noise, ('bp', 420, 1.1))
    out = []
    for i in range(n):
        t = i / SR
        a = 1.0 - math.exp(-t / 0.0025)
        out.append(body[i] * a * math.exp(-t / 0.028) + 0.5 * puff[i] * a * math.exp(-t / 0.020))
    p = max(abs(v) for v in out) or 1.0
    return [v / p for v in out]

def make_impact(dur=0.42, seed=31):
    n = int(dur * SR); rnd = random.Random(seed)
    noise = [rnd.uniform(-1, 1) for _ in range(n)]
    thud = filt(noise, ('lp', 220, 0.8), ('lp', 220, 0.8))
    smack = filt(noise, ('bp', 750, 1.2), ('hp', 260, 0.7))
    smack2 = filt(noise, ('bp', 2600, 1.4))
    out = [0.0] * n; phase = 0.0
    for i in range(n):
        t = i / SR
        f = 72.0 + (118.0 - 72.0) * math.exp(-t / 0.018)
        phase += 2 * math.pi * f / SR
        low = math.sin(phase) * (1.0 - math.exp(-t / 0.001)) * math.exp(-t / 0.055)
        out[i] = (low * 0.95 + thud[i] * math.exp(-t / 0.035) * 0.55
                  + smack[i] * (1.0 - math.exp(-t / 0.0008)) * math.exp(-t / 0.013) * 0.60
                  + smack2[i] * (1.0 - math.exp(-t / 0.0005)) * math.exp(-t / 0.006) * 0.22)
    p = max(abs(v) for v in out) or 1.0
    return [v / p for v in out]

# ---------- samples ----------
print('loading samples...')
S = {}
for key, rel in {
    'body': 'rifle_shot_sub.ogg', 'bare': 'rifle_shot_01.ogg',
    'bolt_unlock': 'bolt_unlock.ogg', 'bolt_pull': 'bolt_pull.ogg', 'bolt_lock': 'bolt_lock.ogg',
    'brass1': 'brass_casing_01.ogg', 'brass2': 'brass_casing_02.ogg',
}.items():
    S[key] = norm(*decode(os.path.join(SFX, rel)))

RAW = {}
for key, path, ss, to in [
    ('sauer404', os.path.join(MORE, '431834.mp3'), 0.50, 2.30),
    ('blaser_r8', os.path.join(MORE, '431838.mp3'), 1.14, 2.80),
    ('lee_enfield', os.path.join(MORE, '450854.mp3'), 0.0, 1.60),
    ('sauer404_four', os.path.join(MORE, '431833.mp3'), None, None),
    ('tac50_suppressed', os.path.join(MORE, '737570.mp3'), 0.0, 3.2),
    ('single_shot_710084', os.path.join(MORE, '710084.mp3'), 0.80, 2.60),
    ('bullet_impact_789388', os.path.join(MORE, '789388.mp3'), 0.0, 0.95),
    ('wood_shot_563015', os.path.join(MORE, '563015.mp3'), 0.64, 3.20),
]:
    if not os.path.exists(path): continue
    tmp = os.path.join(OUT, f'_tmp_{key}.wav')
    cmd = ['ffmpeg', '-v', 'error', '-y', '-i', path]
    if ss is not None:
        d = max(0.02, to - ss)
        cmd += ['-af', f'atrim={ss}:{to},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.003,afade=t=out:st={max(0.01, d - 0.06):.3f}:d=0.06']
    cmd += [tmp]
    subprocess.run(cmd, check=True)
    RAW[key] = norm(*decode(tmp)); os.remove(tmp)

crack, crack2 = make_crack(seed=11), make_crack(seed=12)
ping, ping2 = make_ping(seed=3), make_ping(seed=4)
thump = make_thump(); pfft = make_pfft(seed=21)
impact, impact2 = make_impact(seed=31), make_impact(seed=32)
ECHOES = [(0.055, 0.20, 2800, 0.0), (0.115, 0.13, 2100, 0.15), (0.195, 0.085, 1600, -0.15), (0.315, 0.05, 1200, 0.2)]

def build_shot(dur, start, subsonic=False, seed=0):
    n = int(dur * SR); L = [0.0] * n; R = [0.0] * n; stems = {}
    def layer(name, fn):
        a = [0.0] * n; b = [0.0] * n
        fn(a, b); stems[name] = (a, b)
        for i in range(n):
            L[i] += a[i]; R[i] += b[i]
    def _body(a, b):
        bL, bR = S['body']
        if subsonic:
            lpL = filt(bL, ('lp', 5200, 0.7)); lpR = filt(bR, ('lp', 5200, 0.7))
            add_stereo(a, b, lpL, lpR, start, 0.72)
            add_echoes(a, b, lpL, lpR, [(d, g * 0.9, hz, p) for d, g, hz, p in ECHOES])
        else:
            add_stereo(a, b, bL, bR, start, 0.72)
            add_echoes(a, b, bL, bR, ECHOES)
    layer('body', _body)
    def _crack(a, b):
        if not subsonic:
            add_mono(a, b, crack if seed % 2 == 0 else crack2, start, 0.52, pan=0.12)
    layer('crack', _crack)
    def _ping(a, b):
        add_mono(a, b, ping if seed % 2 == 0 else ping2, start + 0.004, 0.075 if subsonic else 0.21, pan=0.32)
    layer('ping', _ping)
    def _thump(a, b):
        add_mono(a, b, thump, start, 0.34 if subsonic else 0.27, pan=0.0)
    layer('thump', _thump)
    def _pfft(a, b):
        if subsonic:
            add_mono(a, b, pfft, start, 0.46, pan=0.0)
    layer('pfft', _pfft)
    def _bolt(a, b):
        add_stereo(a, b, *S['bolt_unlock'], start + 0.14, 0.50, pan=0.18)
        add_stereo(a, b, *S['bolt_pull'], start + 0.30, 0.56, pan=0.22)
        add_stereo(a, b, *S['bolt_lock'], start + 0.58, 0.58, pan=0.22)
    layer('bolt', _bolt)
    def _brass(a, b):
        add_stereo(a, b, *S['brass1'], start + 0.72, 0.34, pan=0.28, fade_out=0.04)
        add_stereo(a, b, *S['brass2'], start + 0.88, 0.23, pan=0.38, fade_out=0.04)
        add_stereo(a, b, *S['brass1'], start + 1.04, 0.13, pan=0.30, fade_out=0.04)
    layer('brass', _brass)
    def _impact(a, b):
        add_mono(a, b, impact if seed % 2 == 0 else impact2, start + 0.23, 0.42 if subsonic else 0.27, pan=-0.08)
    layer('impact', _impact)
    return L, R, stems

def finalize(L, R, peak=0.89, fade=0.06):
    L, R = norm(L, R, peak); n = len(L)
    fo = max(1, int(fade * SR))
    for i in range(n - fo, n):
        f = (n - 1 - i) / fo; L[i] *= f; R[i] *= f
    fi = max(1, int(0.002 * SR))
    for i in range(fi):
        f = i / fi; L[i] *= f; R[i] *= f
    return L, R

def save_mix(name, L, R, wav_too=False):
    L, R = finalize(L, R); encode(name, L, R)
    if wav_too: write_wav(name + '.wav', L, R)
    print('  wrote', name)

DUR = 2.5
L, R, stems_sup = build_shot(DUR, 0.0, subsonic=False, seed=0); save_mix('preview_supersonic_layered', L, R, True)
L, R, stems_sub = build_shot(DUR, 0.0, subsonic=True, seed=0); save_mix('preview_subsonic_layered', L, R, True)

DUR2 = 3.7
L1, R1, _ = build_shot(DUR2, 0.0, subsonic=False, seed=0); L2, R2, _ = build_shot(DUR2, 1.04, subsonic=False, seed=1)
save_mix('preview_supersonic_double', [a + b for a, b in zip(L1, L2)], [a + b for a, b in zip(R1, R2)])
L1, R1, _ = build_shot(DUR2, 0.0, subsonic=True, seed=0); L2, R2, _ = build_shot(DUR2, 1.04, subsonic=True, seed=1)
save_mix('preview_subsonic_double', [a + b for a, b in zip(L1, L2)], [a + b for a, b in zip(R1, R2)])

def save_stem(name, L, R):
    L, R = finalize(L, R, peak=0.80, fade=0.03); encode(name, L, R)

def save_solo_stems(prefix, stems):
    for k, (a, b) in stems.items():
        end = len(a)
        while end > 0 and abs(a[end - 1]) < 1e-4 and abs(b[end - 1]) < 1e-4:
            end -= 1
        end = min(len(a), end + int(0.03 * SR))
        save_stem(f'{prefix}_{k}', a[:end], b[:end])

save_solo_stems('stem_sup', stems_sup)
save_solo_stems('stem_sub', stems_sub)

for key, rel in [('raw_repo_rifle_shot_sub', 'rifle_shot_sub.ogg'), ('raw_repo_rifle_shot_01', 'rifle_shot_01.ogg')]:
    L, R = finalize(*decode(os.path.join(SFX, rel)), peak=0.85, fade=0.08); encode(key, L, R)

for key, (L, R) in RAW.items():
    L2, R2 = finalize(list(L), list(R), peak=0.85, fade=0.08); encode('raw_candidate_' + key, L2, R2)

print('done')
