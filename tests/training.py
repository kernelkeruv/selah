"""Exercise two real training jobs, replacement and rollback on synthetic takes."""

import base64
import json
import secrets
import sys
import time
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT / "engine"))
import numpy as np
import parselmouth
from parselmouth.praat import call
from profiles import ROOT, SAMPLE_RATE, manage, profile_dir, status, voice_path
from speech import synthesize
from train import CHECKS


def synthetic(text):
    # Shift a neutral model's pitch/formants in memory to create a known
    # target that differs from both the base and the installed study voice.
    x, _ = synthesize(text.split(), ROOT / "base/voice.onnx")
    s = parselmouth.Sound(x, SAMPLE_RATE)
    transformed = call(s, "Change gender", 70, 330, 1.09, 177, 1.0, 1.0)
    y = transformed.values[0]
    return base64.b64encode((y * (28000 / np.max(np.abs(y)))).astype("<i2")).decode()


def pitch(x):
    p = (
        parselmouth.Sound(x, SAMPLE_RATE)
        .to_pitch(pitch_floor=70, pitch_ceiling=350)
        .selected_array["frequency"]
    )
    return round(float(np.median(p[p > 0])), 1)


def check(folder):
    prompts = json.loads(
        (PROJECT / "extension/lines.js").read_text().split("=", 1)[1].strip().rstrip(";")
    )

    def save(i):
        result = manage(
            folder, dict(op="add", ownVoice=True, text=prompts[i], pcm=synthetic(prompts[i]))
        )
        print("Synthetic take", result["count"], result["seconds"])

    def wait():
        deadline = time.monotonic() + 2400
        phase = None
        while time.monotonic() < deadline:
            summary = status(folder)
            if summary["job"]["phase"] != phase:
                phase = summary["job"]["phase"]
                print("Job", summary["job"], flush=True)
            if not summary["running"]:
                return summary
            time.sleep(0.9)
        manage(folder, dict(op="cancel"))
        raise TimeoutError("Training did not complete")

    def fit():
        manage(folder, dict(op="train"))
        result = wait()
        assert result["personal"] and result["job"]["phase"] == "ready", result
        path = voice_path(folder, "personal")
        print("Model", result["current"], flush=True)
        pitches = []
        for text in CHECKS:
            x, t = synthesize(text.split(), path)
            assert len(t) == len(text.split()) and t == sorted(t)
            pitches.append(pitch(x))
        print("Median pitch in novel checks", pitches)
        return path

    try:
        print(
            "Neutral pitch", [pitch(synthesize(t.split(), ROOT / "base/voice.onnx")[0]) for t in CHECKS]
        )
        print(
            "Target pitch",
            pitch(
                np.frombuffer(base64.b64decode(synthetic(prompts[1])), dtype="<i2").astype(float) / 32768
            ),
        )
        for i in range(8):
            save(i)
        assert status(folder)["ready"]
        first = fit()
        assert not status(folder)["changed"]
        save(8)
        assert status(folder)["changed"]
        second = fit()
        assert second != first and status(folder)["previous"]
        manage(folder, dict(op="rollback"))
        assert voice_path(folder, "personal") == first
        save(9)
        manage(folder, dict(op="train"))
        manage(folder, dict(op="cancel"))
        assert wait()["job"]["phase"] == "cancelled"
        assert voice_path(folder, "personal") == first
        manage(
            folder,
            dict(
                op="add",
                ownVoice=True,
                text="Eleven fiery foxes stare at the forest under the bright new moon.",
                pcm=synthetic(prompts[10]),
            ),
        )
        manage(folder, dict(op="train"))
        assert wait()["job"]["phase"] == "failed"
        assert voice_path(folder, "personal") == first
    finally:
        if folder.exists() and not status(folder)["running"]:
            manage(folder, dict(op="erase", confirm=True))
    assert not folder.exists()
    print(
        "Training, additional take, retraining, rollback, cancel, mismatch rejection and erase passed."
    )


if __name__ == "__main__":
    check(profile_dir(secrets.token_hex(16)))
