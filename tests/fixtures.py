"""Produce local speech for the disposable profile. Never use an actual microphone."""

import base64
import json
import sys
import wave
from pathlib import Path

from training import SAMPLE_RATE, synthetic

directory = Path(sys.argv[1])
prompts = json.loads(
    (Path(__file__).resolve().parents[1] / "extension/lines.js")
    .read_text()
    .split("=", 1)[1]
    .strip()
    .rstrip(";")
)
for i, text in enumerate(prompts[:10]):
    with wave.open(str(directory / f"{i}.wav"), "wb") as out:
        out.setparams((1, 2, SAMPLE_RATE, 0, "NONE", ""))
        out.writeframes(base64.b64decode(synthetic(text)))
