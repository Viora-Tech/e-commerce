# Makes assets/sounds/order_coin.wav (original, no samples, free to use): python scripts/make-order-sound.py assets/sounds/order_coin.wav
"""Synthesises an original two-tone coin chime (no samples used): a soft 'cha' click, then two
bright bell tones (B5 then E6) with a few inharmonic partials and an exponential decay."""
import math, random, struct, sys, wave
RATE = 22050
DUR = 0.8
n = int(RATE * DUR)
random.seed(7)
out = [0.0] * n

def bell(start, freq, length, amp):
    partials = [(1.0, 1.0), (2.76, 0.35), (5.40, 0.18), (8.93, 0.08)]
    s0 = int(start * RATE)
    for i in range(int(length * RATE)):
        j = s0 + i
        if j >= n: break
        t = i / RATE
        attack = min(1.0, t / 0.004)
        v = 0.0
        for mult, a in partials:
            v += a * math.sin(2 * math.pi * freq * mult * t) * math.exp(-t * (6 + mult * 2.5))
        out[j] += amp * attack * v

# 'cha': 30 ms of high-passed noise
prev = 0.0
for i in range(int(0.03 * RATE)):
    w = random.uniform(-1, 1)
    hp = w - prev; prev = w
    out[i] += 0.18 * hp * math.exp(-i / RATE * 120)

bell(0.02, 987.77, 0.25, 0.45)   # B5
bell(0.11, 1318.51, 0.69, 0.55)  # E6

peak = max(abs(x) for x in out)
gain = 0.89 / peak
fade = int(0.03 * RATE)
frames = bytearray()
for i, x in enumerate(out):
    if i > n - fade: x *= (n - i) / fade
    frames += struct.pack('<h', int(max(-1, min(1, x * gain)) * 32767))
with wave.open(sys.argv[1], 'wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE); w.writeframes(bytes(frames))
