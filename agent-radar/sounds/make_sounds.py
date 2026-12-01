#!/usr/bin/env python3
"""Writes the radar's sound clips next to this file. Standard library only.

  python3 make_sounds.py

champion.wav: a chiptune fanfare, 1.3 s, for the moment the colosseum turns back into the studio
after a gauntlet's closing step. PCM WAV, 16-bit, mono, 22050 Hz: under 100 KB, and the format an
app that shows the session can be handed.
"""

import math
import struct
import wave
from pathlib import Path

RATE = 22050
PEAK = 0.45 * 32767

# Notes as (frequency in Hz, length in seconds): a rising C major call, then the held top note.
C5, E5, G5, C6 = 523.25, 659.25, 783.99, 1046.50
FANFARE = [(C5, 0.11), (E5, 0.11), (G5, 0.11), (C6, 0.22), (G5, 0.11), (C6, 0.64)]


def pulse(phase: float, duty: float) -> float:
    """A pulse wave, the square-ish voice of an 8-bit console."""
    return 1.0 if phase % 1.0 < duty else -1.0


def note(frequency: float, seconds: float) -> list[int]:
    count = int(RATE * seconds)
    samples = []
    for i in range(count):
        t = i / RATE
        # A quarter-duty lead over a quiet square one octave down.
        voice = 0.7 * pulse(frequency * t, 0.25) + 0.3 * pulse(frequency / 2 * t, 0.5)
        # A 4 ms attack, a decay to 60%, and a 30 ms release, so no note clicks.
        attack = min(1.0, t / 0.004)
        decay = 0.6 + 0.4 * math.exp(-t * 9)
        release = min(1.0, (seconds - t) / 0.03)
        samples.append(int(PEAK * voice * attack * decay * release))
    return samples


def main() -> None:
    samples = [sample for frequency, seconds in FANFARE for sample in note(frequency, seconds)]
    out = Path(__file__).resolve().parent / "champion.wav"
    with wave.open(str(out), "wb") as clip:
        clip.setnchannels(1)
        clip.setsampwidth(2)
        clip.setframerate(RATE)
        clip.writeframes(struct.pack(f"<{len(samples)}h", *samples))
    print(f"{out.name}: {len(samples) / RATE:.2f} s, {out.stat().st_size} bytes")


if __name__ == "__main__":
    main()
