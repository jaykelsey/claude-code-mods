#!/usr/bin/env python3
"""Writes Clawd's two clips next to this file: done.wav and needs-you.wav.

Chiptune notes from the standard library alone: a square or a triangle wave
under a quick envelope, as PCM WAV, 16-bit mono, 22050 Hz. Each clip is under
a second and a few dozen kilobytes. Run it again after a change:

    python3 clawd/sounds/make_sounds.py
"""

import math
import os
import struct
import wave

RATE = 22050
HERE = os.path.dirname(os.path.abspath(__file__))

# Equal-tempered pitches in Hz.
C5, E5, G5, B5, C6, E6 = 523.25, 659.25, 783.99, 987.77, 1046.50, 1318.51


def square(phase):
    """A square wave, 25% duty: the thin lead of a chiptune."""
    return 1.0 if phase % 1.0 < 0.25 else -1.0


def triangle(phase):
    """A triangle wave: soft, close to a sine."""
    return 4.0 * abs(phase % 1.0 - 0.5) - 1.0


def note(wave_fn, hertz, seconds, volume, attack=0.005, release=0.06):
    """One note as floats in -1..1: a short attack, a decay to half, a release."""
    count = int(RATE * seconds)
    out = []
    for i in range(count):
        t = i / RATE
        rise = min(1.0, t / attack)
        fall = min(1.0, (seconds - t) / release)
        decay = 0.5 + 0.5 * math.exp(-t * 18.0)
        out.append(wave_fn(hertz * t) * volume * rise * fall * decay)
    return out


def write(name, samples):
    """Writes the samples as 16-bit mono PCM."""
    frames = b"".join(struct.pack("<h", int(max(-1.0, min(1.0, s)) * 32767)) for s in samples)
    with wave.open(os.path.join(HERE, name), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(RATE)
        out.writeframes(frames)


def done():
    """A happy rising arpeggio: C5 E5 G5, then C6 held."""
    samples = []
    for hertz in (C5, E5, G5):
        samples += note(square, hertz, 0.09, 0.22)
    return samples + note(square, C6, 0.30, 0.22, release=0.2)


def needs_you():
    """A gentle two-note ping: B5, then E6 ringing out."""
    return note(triangle, B5, 0.14, 0.4) + note(triangle, E6, 0.34, 0.4, release=0.28)


if __name__ == "__main__":
    write("done.wav", done())
    write("needs-you.wav", needs_you())
