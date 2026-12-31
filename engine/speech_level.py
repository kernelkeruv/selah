"""Loudness matching for the mono study voice, independent of the user's volume."""

import math

import numpy as np
from scipy.signal import sosfilt

RATE = 22050
TARGET = -22.0  # LUFS, measured against the chapter recordings at the same rate
STEP = RATE // 10


def _weighting():
    # K weighting, with the shelf and high pass evaluated at our sample rate.
    k = math.tan(math.pi * 1681.974450955533 / RATE)
    q = 0.7071752369554196
    g = 10 ** (3.999843853973347 / 20)
    mid = g**0.4996667741545416
    d = 1 + k / q + k * k
    shelf = [
        (g + mid * k / q + k * k) / d,
        2 * (k * k - g) / d,
        (g - mid * k / q + k * k) / d,
        1,
        2 * (k * k - 1) / d,
        (1 - k / q + k * k) / d,
    ]
    k = math.tan(math.pi * 38.13547087602444 / RATE)
    q = 0.5003270373238773
    d = 1 + k / q + k * k
    return np.array([shelf, [1, -2, 1, 1, 2 * (k * k - 1) / d, (1 - k / q + k * k) / d]])


FILTER = _weighting()


def _powers(samples):
    weighted = sosfilt(FILTER, samples)
    # Overlapping 400 ms blocks, 100 ms apart. Include a short utterance
    # in one block without counting the pause after it as quiet speech.
    frames = max(4, len(weighted) // STEP)
    if len(weighted) < 4 * STEP:
        weighted = np.pad(weighted, (0, 4 * STEP - len(weighted)))
    power = np.square(weighted[: frames * STEP]).reshape(frames, STEP).mean(axis=1)
    return np.convolve(power, np.full(4, 0.25), "valid")


def gated_level(power):
    audible = power[power > 10 ** ((-70 + 0.691) / 10)]
    if not len(audible):
        return None
    active = audible[audible >= 0.1 * audible.mean()]
    return -0.691 + 10 * math.log10(active.mean())


def balance(samples, starts):
    """Ease between phrase gains without resampling or riding individual syllables."""
    if not len(samples):
        return samples
    power = _powers(samples)
    global_level = gated_level(power)
    if global_level is None or global_level < -55:
        return samples
    y = samples.astype(np.float32, copy=True)
    edges = [0] + [round(t * RATE / 1000) for t in starts[1:]] + [len(y)]
    previous = None
    for a, b in zip(edges, edges[1:]):
        if b <= a:
            continue
        local = gated_level(power[math.ceil(a / STEP) : max(0, b // STEP - 3)])
        correction = 0 if local is None else np.clip(global_level - local, -5.0, 5.0)
        gain = 10 ** (float(np.clip(TARGET - global_level + correction, -15, 9)) / 20)
        # Begin the crossfade in the breath before the new phrase.
        size = min(round(0.06 * RATE), a, (b - a) // 2) if previous is not None else 0
        if size:
            y[a - size : a] *= np.linspace(1, gain / previous, size, dtype=np.float32)
        y[a:b] *= gain
        previous = gain
    # Match the entire clip once more after the local corrections. A soft
    # ceiling reserves headroom for MP3 decoding and touches only large peaks.
    if len(edges) > 2:
        level = gated_level(_powers(y))
        if level is not None:
            y *= 10 ** (float(np.clip(TARGET - level, -2, 2)) / 20)
    high = np.abs(y) > 0.74
    y[high] = np.sign(y[high]) * (0.74 + 0.10 * np.tanh((np.abs(y[high]) - 0.74) / 0.10))
    return y
