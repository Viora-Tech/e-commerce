# Makes assets/sounds/order_coin.wav (original, no samples, free to use): python scripts/make-order-sound.py assets/sounds/order_coin.wav
"""The Koomerce signature: three kalimba notes (E6, B6, G#6), each a sine with a few soft
partials and an exponential decay. Chosen by the owner on 18 Dec 2026 (option 12 of the sound page).
The file keeps the name order_coin.wav because the server and the Android channel refer to it."""
import math, struct, sys, wave
RATE = 22050
DUR = 1.3
n = int(RATE * DUR)
out = [0.0] * n
KAL = [(1.0, 1.0), (3.0, 0.12), (6.1, 0.05)]

def note(start, freq, amp):
    s0 = int(start * RATE)
    ph = [0.0] * len(KAL)
    for i in range(n - s0):
        t = i / RATE
        env = min(1.0, t / 0.003) * math.exp(-t * 5)
        v = 0.0
        for k, (m, a) in enumerate(KAL):
            ph[k] += 2 * math.pi * freq * m / RATE
            v += a * math.sin(ph[k])
        out[s0 + i] += amp * env * v

for k, f in enumerate([1318.5, 1975.5, 1661.2]):
    note(k * 0.11, f, 0.5)

peak = max(abs(x) for x in out)
gain = 0.89 / peak
fade = int(0.03 * RATE)
frames = bytearray()
for i, x in enumerate(out):
    if i > n - fade: x *= (n - i) / fade
    frames += struct.pack('<h', int(max(-1, min(1, x * gain)) * 32767))
with wave.open(sys.argv[1], 'wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE); w.writeframes(bytes(frames))
