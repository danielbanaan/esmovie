# Synthesizes Esmovie's built-in sound-effect library (all original, procedurally generated).
import json
import os
import sys

import numpy as np
from scipy import signal
from scipy.io import wavfile

SR = 44100
OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)


def tt(d):
    return np.arange(int(SR * d)) / SR


def env_exp(d, k):
    return np.exp(-tt(d) * k)


def adsr(n, a=0.01, r=0.05):
    e = np.ones(n)
    na, nr = min(n // 2, int(a * SR)), min(n // 2, int(r * SR))
    if na:
        e[:na] = np.linspace(0, 1, na)
    if nr:
        e[-nr:] *= np.linspace(1, 0, nr)
    return e


def sweep(f0, f1, d, kind="exp"):
    t = tt(d)
    if kind == "exp":
        f = f0 * (f1 / f0) ** (t / d)
    else:
        f = f0 + (f1 - f0) * t / d
    return 2 * np.pi * np.cumsum(f) / SR


def saw(ph):
    return 2 * ((ph / (2 * np.pi)) % 1) - 1


def sq(ph):
    return np.sign(np.sin(ph))


def noise(d):
    return rng.standard_normal(int(SR * d))


def bp(x, lo, hi, order=2):
    sos = signal.butter(order, [lo, hi], btype="band", fs=SR, output="sos")
    return signal.sosfilt(sos, x)


def lp(x, f, order=2):
    return signal.sosfilt(signal.butter(order, f, btype="low", fs=SR, output="sos"), x)


def hp(x, f, order=2):
    return signal.sosfilt(signal.butter(order, f, btype="high", fs=SR, output="sos"), x)


def reverb(x, d=1.2, mix=0.25):
    ir = noise(d) * env_exp(d, 6 / d)
    ir = lp(ir, 6000)
    wet = signal.fftconvolve(x, ir)[: len(x) + len(ir)]
    wet /= np.max(np.abs(wet)) + 1e-9
    dry = np.concatenate([x, np.zeros(len(wet) - len(x))])
    return dry * (1 - mix) + wet * mix * np.max(np.abs(x))


def place(buf, x, at):
    i = int(at * SR)
    end = min(len(buf), i + len(x))
    buf[i:end] += x[: end - i]
    return buf


def note(f, d, wave="saw", vib=0.0, a=0.01, r=0.08):
    t = tt(d)
    ph = 2 * np.pi * np.cumsum(f * (1 + vib * np.sin(2 * np.pi * 5.5 * t))) / SR
    w = {"saw": saw, "sq": sq, "sin": np.sin}[wave](ph)
    return w * adsr(len(t), a, r)


def bell(f, d, k=4):
    t = tt(d)
    parts = [(1, 1), (2.76, 0.5), (5.4, 0.25), (8.93, 0.12)]
    return sum(a * np.sin(2 * np.pi * f * m * t) * np.exp(-t * k * (1 + m / 3)) for m, a in parts)


def thump(f0=150, f1=45, d=0.5, k=7):
    return np.sin(sweep(f0, f1, d)) * env_exp(d, k)


def snare(d=0.25):
    n = hp(noise(d), 1500) * env_exp(d, 18)
    tone = np.sin(2 * np.pi * 190 * tt(d)) * env_exp(d, 30)
    return n * 0.7 + tone * 0.6


def cymbal(d=1.6):
    return hp(noise(d), 6000, 4) * env_exp(d, 3)


def mix(*xs):
    n = max(len(x) for x in xs)
    out = np.zeros(n)
    for x in xs:
        out[: len(x)] += x
    return out


SFX = []


def add(id_, name, cat, x):
    x = np.asarray(x, dtype=float)
    x = x / (np.max(np.abs(x)) + 1e-9)
    rms = np.sqrt(np.mean(x[np.abs(x) > 0.01] ** 2))  # loudness of the audible part
    x = x * min(0.89, 0.2 / (rms + 1e-9))
    nz = np.where(np.abs(x) > 1e-3)[0]
    x = x[: nz[-1] + 1] if len(nz) else x
    fade = min(len(x), int(0.01 * SR))
    x[-fade:] *= np.linspace(1, 0, fade)
    wavfile.write(os.path.join(OUT, id_ + ".wav"), SR, (x * 32767).astype(np.int16))
    SFX.append({"id": id_, "name": name, "category": cat, "file": id_ + ".wav", "duration": round(len(x) / SR, 2)})


# ---- Impact ----
d = 2.2
boom = np.sin(sweep(95, 38, d)) * env_exp(d, 2.2) + 0.5 * np.sin(2 * sweep(95, 38, d)) * env_exp(d, 4)
boom[: int(0.004 * SR)] += noise(0.004) * 0.8
boom = np.tanh(boom * 2.5)
add("boom", "Boom (dramatische bas)", "Impact", reverb(lp(boom, 900), 1.5, 0.3))

d = 1.8
hit = thump(180, 40, d, 3) * 1.2 + lp(noise(d), 2500) * env_exp(d, 9) * 0.7
add("impact", "Harde klap (impact)", "Impact", reverb(np.tanh(hit * 2), 2.0, 0.35))

d = 2.0
add("subdrop", "Bass drop", "Impact", np.tanh(1.8 * np.sin(sweep(140, 28, d)) * env_exp(d, 1.3)))

d = 3.0
braam = sum(saw(sweep(55 * k, 52 * k, d, "lin")) for k in (1, 1.007, 0.993, 2.003))
braam = lp(braam, 700, 4) * np.minimum(1, tt(d) / 0.08) * env_exp(d, 0.9)
add("braam", "Bwaaam (spanning)", "Impact", reverb(np.tanh(braam), 2.0, 0.3))

# ---- Overgangen ----
d = 0.9
w = noise(d)
env = np.sin(np.pi * tt(d) / d) ** 2
f = 300 * (12 ** (tt(d) / d))
seg = 512
out = np.zeros_like(w)
for i in range(0, len(w), seg):
    fc = f[i]
    out[i:i + seg] = bp(w[max(0, i - 2048):i + seg], fc * 0.6, min(fc * 1.6, 18000))[-len(w[i:i + seg]):]
add("whoosh", "Whoosh", "Overgang", out * env)

d = 0.4
w2 = bp(noise(d), 800, 6000) * np.sin(np.pi * tt(d) / d) ** 3
add("swoosh", "Snelle swoosh", "Overgang", w2)

d = 2.5
t_ = tt(d)
rise = 0.6 * hp(noise(d), 1500) * (t_ / d) ** 2 + 0.5 * saw(sweep(200, 1600, d)) * (t_ / d) ** 1.5
rise += 0.4 * saw(sweep(201.5, 1610, d)) * (t_ / d) ** 1.5
add("riser", "Riser (opbouw)", "Overgang", lp(rise, 7000))

d = 0.7
g = np.zeros(int(SR * d))
pos = 0
while pos < len(g):
    n = int(SR * rng.uniform(0.015, 0.06))
    kind = rng.integers(3)
    t0 = np.arange(n) / SR
    if kind == 0:
        s = sq(2 * np.pi * rng.uniform(200, 2000) * t0)
    elif kind == 1:
        s = rng.standard_normal(n)
    else:
        s = np.zeros(n)
    g[pos:pos + n] = s[: len(g[pos:pos + n])] * 0.7
    pos += n
add("glitch", "Glitch", "Overgang", g)

d = 1.2
sc = noise(d)
rate = 7 + 5 * np.sin(2 * np.pi * 2.2 * tt(d))
fc = 1200 + 1000 * np.sin(2 * np.pi * np.cumsum(rate) / SR)
scr = np.zeros_like(sc)
for i in range(0, len(sc), 256):
    c = fc[i]
    scr[i:i + 256] = bp(sc[max(0, i - 1024):i + 256], c * 0.5, c * 1.5)[-len(sc[i:i + 256]):]
scr *= np.abs(np.sin(2 * np.pi * 4.4 * tt(d))) ** 0.5 * env_exp(d, 1.2)
add("scratch", "Plaat-kras (record scratch)", "Overgang", scr)

# ---- Grappig ----
sad = np.concatenate([
    note(392, 0.45, "saw", 0.0, 0.03, 0.1),
    note(370, 0.45, "saw", 0.0, 0.03, 0.1),
    note(349, 0.45, "saw", 0.0, 0.03, 0.1),
    note(330, 1.4, "saw", 0.025, 0.03, 0.4),
])
add("sadtrombone", "Wah wah wahhh (fail)", "Grappig", reverb(lp(sad, 1800), 1.0, 0.2))

horn = np.zeros(int(SR * 2.0))
for at, dd in [(0, 0.22), (0.3, 0.22), (0.6, 1.1)]:
    x = sum(saw(2 * np.pi * f * tt(dd)) for f in (466, 470, 462, 699)) * adsr(int(SR * dd), 0.01, 0.05)
    place(horn, x, at)
add("airhorn", "Toeter (air horn)", "Grappig", np.tanh(1.5 * lp(horn, 5000)))

d = 0.9
boing = np.sin(2 * np.pi * np.cumsum(220 + 160 * np.sin(2 * np.pi * 14 * tt(d)) * env_exp(d, 3)) / SR) * env_exp(d, 4)
add("boing", "Boing", "Grappig", boing)

rim = np.zeros(int(SR * 2.0))
place(rim, snare(0.2), 0.0)
place(rim, mix(thump(160, 110, 0.35, 9), snare(0.15) * 0.3), 0.22)
place(rim, mix(cymbal(1.6), snare(0.25) * 0.8), 0.55)
add("rimshot", "Ba-dum-tss", "Grappig", rim)

d = 0.9
add("slideup", "Fluitje omhoog", "Grappig", np.sin(sweep(500, 2000, d)) * adsr(int(SR * d), 0.05, 0.1))
add("slidedown", "Fluitje omlaag (vallen)", "Grappig", np.sin(sweep(2000, 350, 1.1)) * adsr(int(SR * 1.1), 0.03, 0.15))

d = 4.0
cr = np.zeros(int(SR * d))
for k in range(4):
    for j in range(3):
        at = k * 1.0 + j * 0.07
        cd = 0.05
        place(cr, np.sin(2 * np.pi * 4600 * tt(cd)) * np.sin(np.pi * tt(cd) / cd), at)
add("crickets", "Krekels (ongemakkelijke stilte)", "Grappig", reverb(cr, 0.6, 0.3))

dun = np.zeros(int(SR * 3.0))
for at, f, dd in [(0, 147, 0.25), (0.35, 175, 0.25), (0.75, 139, 1.6)]:
    x = sum(note(f * m, dd, "saw", 0.006 if dd > 1 else 0, 0.01, 0.3) * a for m, a in ((1, 1), (0.5, 0.8), (1.5, 0.4)))
    place(dun, x, at)
add("dundun", "Dun dun duuun (drama)", "Grappig", reverb(lp(dun, 1500), 1.5, 0.3))

d = 0.25
add("pew", "Pew (laser)", "Grappig", sq(sweep(1800, 250, d)) * env_exp(d, 8) * 0.6)

# ---- UI / Tekst ----
add("pop", "Pop", "Tekst & UI", np.sin(sweep(900, 250, 0.09)) * env_exp(0.09, 40))
add("ding", "Ding", "Tekst & UI", bell(1318, 1.6, 2.5))
pl = np.zeros(int(SR * 1.0))
place(pl, bell(1568, 0.8, 5), 0)
place(pl, bell(2093, 0.9, 5), 0.09)
add("notification", "Melding (pling)", "Tekst & UI", pl)
ok = np.zeros(int(SR * 1.2))
for i, f in enumerate((1047, 1319, 1568)):
    place(ok, bell(f, 0.9, 5) * 0.8, i * 0.09)
add("correct", "Goed antwoord", "Tekst & UI", ok)
err = np.zeros(int(SR * 0.8))
place(err, sq(2 * np.pi * 110 * tt(0.25)) * adsr(int(SR * 0.25), 0.005, 0.02), 0)
place(err, sq(2 * np.pi * 104 * tt(0.4)) * adsr(int(SR * 0.4), 0.005, 0.05), 0.3)
add("wrong", "Fout (zoemer)", "Tekst & UI", lp(err, 3000))
tw = np.zeros(int(SR * 1.6))
for k in range(11):
    at = k * 0.12 + rng.uniform(-0.02, 0.02) + 0.02
    place(tw, hp(noise(0.03), 2000) * env_exp(0.03, 120) + np.sin(2 * np.pi * 900 * tt(0.03)) * env_exp(0.03, 150) * 0.4, at)
place(tw, bell(2637, 0.6, 7) * 0.5, 1.4)
add("typing", "Typen (typemachine)", "Tekst & UI", tw[: int(SR * 2.2)] if len(tw) > 0 else tw)
cam = np.zeros(int(SR * 0.35))
place(cam, bp(noise(0.03), 1500, 9000) * env_exp(0.03, 90), 0)
place(cam, bp(noise(0.05), 800, 7000) * env_exp(0.05, 60) * 0.9, 0.11)
add("camera", "Camera-klik", "Tekst & UI", cam)
ch = np.zeros(int(SR * 1.6))
place(ch, hp(noise(0.04), 1200) * env_exp(0.04, 60), 0)
for i, f in enumerate((2637, 3136, 3951)):
    place(ch, bell(f, 1.2, 3.5) * 0.6, 0.12 + i * 0.03)
add("kaching", "Ka-ching (geld)", "Tekst & UI", ch)

# ---- Spanning ----
hb = np.zeros(int(SR * 2.0))
for b in (0, 0.9):
    place(hb, thump(90, 40, 0.25, 14), b)
    place(hb, thump(80, 38, 0.25, 14) * 0.7, b + 0.22)
add("heartbeat", "Hartslag", "Spanning", lp(hb, 300))
tk = np.zeros(int(SR * 2.0))
for k in range(4):
    f = 2400 if k % 2 == 0 else 1800
    place(tk, bp(noise(0.02), f * 0.8, f * 1.2) * env_exp(0.02, 200) + np.sin(2 * np.pi * f * tt(0.02)) * env_exp(0.02, 250) * 0.5, k * 0.5)
add("ticktock", "Tik-tak (klok)", "Spanning", tk)
d = 2.6
roll = np.zeros(int(SR * d))
n = 0
at = 0.0
while at < 2.0:
    place(roll, snare(0.08) * (0.25 + 0.75 * at / 2.0), at)
    at += 0.045
place(roll, mix(cymbal(1.2) * 1.2, thump(120, 50, 0.6, 5)), 2.05)
add("drumroll", "Tromgeroffel + bekken", "Spanning", roll)
tada = np.zeros(int(SR * 2.0))
for at, dd in [(0, 0.12), (0.15, 1.3)]:
    x = sum(note(f, dd, "saw", 0.004 if dd > 1 else 0, 0.01, 0.4) for f in (523, 659, 784, 1047))
    place(tada, x, at)
add("tada", "Ta-daa!", "Spanning", reverb(lp(tada, 4000), 1.2, 0.25))

with open(os.path.join(OUT, "library.json"), "w", encoding="utf-8") as fh:
    json.dump(SFX, fh, ensure_ascii=False, indent=1)
print(len(SFX), "effects")
