#!/usr/bin/env python3
"""
sfx.py — Sinh hiệu ứng âm thanh bằng thuật toán (không cần tải file) và trộn vào tiếng gốc.

  Dùng độc lập:   python3 sfx.py preview whoosh out.wav
  Trong render:   render.py gọi mix(sfx_list, src_audio, dst_wav, music=None)

Bộ âm có sẵn (đo theo video mẫu):
  whoosh   0.45s  — lướt qua khi đổi cảnh / vào B-roll          (đỉnh ~ -8 dB)
  impact   0.60s  — "bụp" trầm khi chữ hero bật lên, zoom-blur   (đỉnh ~ -4 dB)
  riser    1.20s  — dâng dần vào outro
  tick     0.05s  — click rất nhỏ khi hộp/nhãn bật lên
  pop      0.12s  — bật nhẹ cho hình thoi, bullet
"""
import math, subprocess, sys, tempfile
from pathlib import Path
import numpy as np

SR = 48000


def _env(n, a, d):
    e = np.ones(n)
    ai, di = int(a * SR), int(d * SR)
    e[:ai] = np.linspace(0, 1, ai)
    e[n - di:] = np.linspace(1, 0, di)
    return e


def _noise(n):
    return np.random.default_rng(7).standard_normal(n)


def _lowpass(x, cutoff):
    # bộ lọc 1 cực đơn giản, đủ cho whoosh/impact
    rc = 1 / (2 * math.pi * cutoff); dt = 1 / SR; a = dt / (rc + dt)
    y = np.zeros_like(x); acc = 0.0
    for i in range(len(x)):
        acc += a * (x[i] - acc); y[i] = acc
    return y


def _sweep_filter(x, f0, f1):
    n = len(x); y = np.zeros(n); acc = 0.0; dt = 1 / SR
    fs = np.geomspace(f0, f1, n)
    for i in range(n):
        rc = 1 / (2 * math.pi * fs[i]); a = dt / (rc + dt)
        acc += a * (x[i] - acc); y[i] = acc
    return y


def whoosh(dur=0.45):
    n = int(dur * SR)
    x = _sweep_filter(_noise(n), 300, 6000) * _env(n, 0.12, 0.25)
    return x / (np.abs(x).max() + 1e-9) * 0.4


def impact(dur=0.6):
    n = int(dur * SR); t = np.arange(n) / SR
    f = 110 * np.exp(-t * 9) + 42
    body = np.sin(2 * math.pi * np.cumsum(f) / SR) * np.exp(-t * 6)
    click = _lowpass(_noise(n), 1800) * np.exp(-t * 40)
    x = body * 0.9 + click * 0.5
    return x / (np.abs(x).max() + 1e-9) * 0.63


def riser(dur=1.2):
    n = int(dur * SR)
    x = _sweep_filter(_noise(n), 200, 9000) * np.linspace(0, 1, n) ** 2
    return x / (np.abs(x).max() + 1e-9) * 0.35


def tick(dur=0.05):
    n = int(dur * SR); t = np.arange(n) / SR
    x = np.sin(2 * math.pi * 2400 * t) * np.exp(-t * 180)
    return x * 0.18


def pop(dur=0.12):
    n = int(dur * SR); t = np.arange(n) / SR
    f = 600 * np.exp(-t * 30) + 180
    x = np.sin(2 * math.pi * np.cumsum(f) / SR) * np.exp(-t * 28)
    return x * 0.32


BANK = {"whoosh": whoosh, "impact": impact, "riser": riser, "tick": tick, "pop": pop}


def write_wav(x, path):
    import wave
    x = np.clip(x, -1, 1)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((x * 32767).astype(np.int16).tobytes())


def mix(sfx_list, dur):
    """Trả về mảng mono dài `dur` giây chứa toàn bộ SFX đã đặt đúng mốc."""
    out = np.zeros(int(dur * SR) + SR)
    cache = {}
    for s in sfx_list:
        k = s["type"]
        if k not in BANK:
            continue
        if k not in cache:
            cache[k] = BANK[k]()
        x = cache[k] * float(s.get("gain", 1.0))
        i = int(float(s["t"]) * SR)
        j = min(len(out), i + len(x))
        if i < 0 or i >= len(out):
            continue
        out[i:j] += x[: j - i]
    return out[: int(dur * SR)]


if __name__ == "__main__":
    if len(sys.argv) >= 4 and sys.argv[1] == "preview":
        write_wav(BANK[sys.argv[2]](), sys.argv[3]); print("Xong:", sys.argv[3])
    else:
        print(__doc__)
