#!/usr/bin/env python3
"""Regenerate public/clips/*.wav with the CC0 Chaowen Piper voice.

Requirements (Python 3.10-3.12 recommended):

    pip install "piper-tts[zh]>=1.5" numpy

The ~63 MB voice is downloaded from rhasspy/piper-voices on first run. Output is
22.05 kHz mono 16-bit PCM, trimmed and peak-normalised for snappy countdown cues.
"ding.wav" is synthesized here (no voice model needed for that file).

Usage:
    python tools/generate_clips.py [--out public/clips] [--cache .cache/piper]
"""
from __future__ import annotations

import argparse
import io
import math
import urllib.request
import wave
from pathlib import Path

import numpy as np

RATE = 22050
MODEL_URL = "https://huggingface.co/rhasspy/piper-voices/resolve/main/zh/zh_CN/chaowen/medium/"

DIGITS = "零一二三四五六七八九"
TEXTS: dict[str, str] = {str(i): DIGITS[i] for i in range(10)}
TEXTS.update({"10": "十", "x0": "十", "1xx": "一百", "2xx": "二百", "second": "秒"})
TEXTS.update({f"x{i}": "十" + DIGITS[i] for i in range(1, 10)})
TEXTS.update({f"{i}x": DIGITS[i] for i in range(2, 10)})
TEXTS.update({"arrive": "地震到达", "alert": "警报"})


def ensure_model(cache: Path) -> Path:
    cache.mkdir(parents=True, exist_ok=True)
    model = cache / "zh_CN-chaowen-medium.onnx"
    config = cache / "zh_CN-chaowen-medium.onnx.json"
    for dst, name in ((model, model.name), (config, config.name)):
        if not dst.exists():
            print(f"downloading {name} ...")
            urllib.request.urlretrieve(MODEL_URL + name, dst)
    return model


def encode(x: np.ndarray) -> bytes:
    """Apply short edge fades, peak-normalise to -1 dBFS and encode 16-bit PCM."""
    n = min(int(0.008 * RATE), len(x) // 2)
    if n > 0:
        ramp = np.linspace(0.0, 1.0, n)
        x = x.copy()
        x[:n] *= ramp
        x[-n:] *= ramp[::-1]
    peak = float(np.max(np.abs(x))) or 1.0
    x = x * (0.9 / peak)
    out = io.BytesIO()
    with wave.open(out, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(RATE)
        wf.writeframes((x * 32767).astype("<i2").tobytes())
    return out.getvalue()


def trim_and_encode(raw: bytes) -> bytes:
    with wave.open(io.BytesIO(raw), "rb") as rf:
        if (rf.getframerate(), rf.getnchannels(), rf.getsampwidth()) != (RATE, 1, 2):
            raise ValueError("expected 22.05 kHz mono 16-bit PCM from Piper")
        x = np.frombuffer(rf.readframes(rf.getnframes()), dtype="<i2").astype(np.float64) / 32768.0
    idx = np.flatnonzero(np.abs(x) > 10 ** (-46 / 20))
    if len(idx):
        margin = int(0.012 * RATE)
        x = x[max(0, idx[0] - margin) : min(len(x), idx[-1] + margin + 1)]
    return encode(x)


def make_ding() -> bytes:
    t = np.arange(int(0.11 * RATE)) / RATE
    env = np.exp(-t / 0.028) * np.minimum(1.0, t / 0.004)
    tail = int(0.006 * RATE)
    env[-tail:] *= np.linspace(1.0, 0.0, tail)
    tone = 0.75 * np.sin(2 * math.pi * 880 * t) * env + 0.15 * np.sin(2 * math.pi * 1760 * t) * env
    return encode(tone)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default=str(Path(__file__).resolve().parent.parent / "public" / "clips"))
    parser.add_argument("--cache", default=str(Path(__file__).resolve().parent.parent / ".cache" / "piper"))
    args = parser.parse_args()

    from piper import PiperVoice  # imported lazily so --help works without piper

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    voice = PiperVoice.load(str(ensure_model(Path(args.cache))))
    for name, text in TEXTS.items():
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            voice.synthesize_wav(text, wf)
        (out / f"{name}.wav").write_bytes(trim_and_encode(buf.getvalue()))
    (out / "ding.wav").write_bytes(make_ding())
    print(f"wrote {len(TEXTS) + 1} clips to {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
