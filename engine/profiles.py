"""Private data for one browser profile. No browser-provided filenames."""

import base64
import fcntl
import hashlib
import importlib.util
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path

from runtime import DATA, NEURAL, ROOT, STUDY

ASR = Path.home() / ".cache/torch/hub/checkpoints/wav2vec2_fairseq_base_ls960_asr_ls960.pth"
BASE_SHA = "fdb0654d663cde949cf231a0d8cb6f1c1dc467b81995df68b2409f6a924047b6"
ASR_SHA = "488fd4f16de84438ffc945334278c1b9fb9b7159a806c1080b16111a958c945d"
SAMPLE_RATE = 22050
MIN_CLIPS = 8
MIN_SECONDS = 25
MAX_CLIPS = 300
MAX_SECONDS = 16
ID = re.compile("[a-f0-9]{32}")


class Notice(Exception):
    """Only fixed, user-readable messages may go back across the bridge."""


def read(path, default=None):
    if not path.is_file():
        return default
    return json.loads(path.read_text(encoding="utf8"))


def write(path, value):
    """The browser can disconnect at any time. Never expose half a file."""
    data = value if isinstance(value, bytes) else json.dumps(value).encode()
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(data)
        tmp.flush()
        os.fsync(tmp.fileno())
    os.replace(tmp.name, path)


def verify(path, expected):
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
            raise Notice("A voice tool failed its integrity check. Run the local setup again.")


def study():
    return STUDY / "active.onnx"


def neutral():
    return ROOT / "base/voice.onnx"


def tools_ready():
    return (
        NEURAL
        and all(p.is_file() for p in (ROOT / "base/train.ckpt", ROOT / "base/voice.onnx.json", ASR))
        and all(
            importlib.util.find_spec(module) is not None
            for module in ("torch", "torchaudio", "lightning", "piper_tts", "librosa")
        )
        and any(
            (ROOT / "venv/lib").glob(
                "python*/site-packages/piper_tts/train/vits/monotonic_align/monotonic_align/core*.so"
            )
        )
    )


def profile_dir(profile):
    if not isinstance(profile, str) or not ID.fullmatch(profile):
        raise Notice("Invalid browser profile.")
    return DATA / "profiles" / profile


def checked_file(folder, ident, suffix):
    if not isinstance(ident, str) or not ID.fullmatch(ident):
        raise Notice("Invalid recording or voice.")
    return folder / (ident + suffix)


@contextmanager
def exclusive(path):
    with path.open("a+b") as f:
        try:
            fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Notice("A voice operation is already running. Try again shortly.") from None
        # The trainer inherits this descriptor. Closing the parent copy
        # leaves the job locked until the child exits, even on a crash.
        yield f


def busy(folder):
    if not (folder / "job.lock").exists():
        return False
    try:
        with exclusive(folder / "job.lock"):
            return False
    except Notice:
        return True


def index(folder):
    return read(folder / "clips.json", [])


def voices(folder):
    return [
        v for v in read(folder / "models.json", []) if checked_file(folder, v["id"], ".onnx").is_file()
    ]


def voice_path(folder, voice):
    if voice == "study":
        path = study()
    elif voice == "neutral":
        path = neutral()
    elif voice == "personal":
        models = voices(folder)
        if not models:
            raise Notice("Train a voice in Selah first, or choose the study voice.")
        path = checked_file(folder, models[0]["id"], ".onnx")
    else:
        raise Notice("Unknown voice.")
    if not path.is_file():
        raise Notice("Voice unavailable. Check the local setup or choose another voice.")
    return path.resolve()


def status(folder, details=False):
    from system_voice import available

    clips = index(folder)
    models = voices(folder)
    running = busy(folder)
    job = read(folder / "job.json", {"phase": "idle"})
    if not running and job["phase"] in ("starting", "checking", "training", "exporting", "testing"):
        job = {"phase": "interrupted", "message": "Training was interrupted. You can train again."}
    seconds = sum(c["samples"] for c in clips) / SAMPLE_RATE
    ids = [c["id"] for c in clips]
    result = {
        "study": NEURAL and study().is_file(),
        "system": available(),
        "neutral": NEURAL and neutral().is_file(),
        "trainer": tools_ready(),
        "personal": bool(models),
        "count": len(clips),
        "seconds": round(seconds, 2),
        "minimum": MIN_CLIPS,
        "minSeconds": MIN_SECONDS,
        "maximum": MAX_CLIPS,
        "maxSeconds": MAX_SECONDS,
        "ready": len(clips) >= MIN_CLIPS and seconds >= MIN_SECONDS,
        "changed": not models or models[0]["clips"] != ids,
        "running": running,
        "job": job,
        "previous": len(models) > 1,
        "current": {k: v for k, v in models[0].items() if k not in ("clips", "id", "style")}
        if models
        else None,
    }
    if details:
        result["clips"] = [
            {"id": c["id"], "text": c["text"], "duration": round(c["samples"] / SAMPLE_RATE, 1)}
            for c in clips
        ]
    return result


def add_clip(folder, req):
    if not NEURAL:
        raise Notice("Install Selah’s optional local voice tools before saving takes.")
    import numpy as np

    clips = index(folder)
    if len(clips) >= MAX_CLIPS:
        raise Notice("The recording library is full. Remove an older take first.")
    if req.get("ownVoice") is not True:
        raise Notice("Confirm you are recording your own voice.")
    text = req.get("text")
    if not isinstance(text, str) or not 10 <= len(text) <= 180:
        raise Notice("Enter the words spoken in this clip.")
    text = " ".join(text.split())
    if not re.fullmatch(r"""[a-zA-Z ,.!?"’'–—-]+""", text) or not 4 <= len(text.split()) <= 26:
        raise Notice("Use 4 to 26 English words with numbers written out.")
    if any(c["text"].lower() == text.lower() for c in clips):
        raise Notice("That line is already saved. Record another line or remove its old take.")
    encoded = req.get("pcm")
    if not isinstance(encoded, str) or len(encoded) > MAX_SECONDS * SAMPLE_RATE * 8 // 3 + 4:
        raise Notice("Record a shorter take.")
    try:
        raw = base64.b64decode(encoded, validate=True)
    except ValueError:
        raise Notice("Cannot decode this take. Record again.") from None
    if len(raw) % 2 or not 3 * SAMPLE_RATE <= len(raw) <= MAX_SECONDS * SAMPLE_RATE * 2:
        raise Notice("Record a clear take lasting between 1.5 and 16 seconds.")
    x = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768
    if np.mean(abs(x) >= 0.997) > 0.004:
        raise Notice("Audio is clipping. Move a little farther from the microphone.")
    x -= x.mean()
    peak = np.max(np.abs(x))
    if peak < 0.018:
        raise Notice("Too quiet. Move closer to the microphone.")
    frame = SAMPLE_RATE // 50
    rms = np.sqrt(np.mean(x[: len(x) // frame * frame].reshape(-1, frame) ** 2, axis=1))
    voiced = np.flatnonzero(rms > max(0.002, 0.035 * peak))
    if len(voiced) < 35:
        raise Notice("Too little speech. Try reading the whole line again.")
    x = x[max(0, voiced[0] * frame - 2600) : (voiced[-1] + 1) * frame + 3100]
    if not 1.2 <= len(x) / SAMPLE_RATE <= MAX_SECONDS or not 4 < len(text) * SAMPLE_RATE / len(x) < 27:
        raise Notice("The length of the recording does not fit the line. Try again at a steady pace.")
    samples = np.rint(x * (30000 / peak)).astype("<i2").tobytes()
    digest = hashlib.sha256(samples).hexdigest()
    if any(c["digest"] == digest for c in clips):
        raise Notice("This take has already been saved.")
    entry = {"id": secrets.token_hex(16), "text": text, "digest": digest, "samples": len(x)}
    write(checked_file(folder, entry["id"], ".pcm"), samples)
    write(folder / "clips.json", [*clips, entry])


def read_clip(folder, key):
    if not any(c["id"] == key for c in index(folder)):
        raise Notice("Take not found.")
    return {"pcm": base64.b64encode(checked_file(folder, key, ".pcm").read_bytes()).decode("ascii")}


def start(folder):
    state = status(folder)
    if not state["trainer"]:
        raise Notice("Training tools are missing. Check the local voice setup.")
    if not state["ready"]:
        raise Notice("Save at least eight different lines and 25 seconds of clear speech first.")
    if not state["changed"]:
        raise Notice("Add a new take before updating the voice.")
    if shutil.disk_usage(folder).free < 2 * 1024**3:
        raise Notice("Free at least 2 GB before training.")
    with exclusive(folder / "job.lock") as lock, exclusive(DATA / "device.lock") as device:
        (folder / "cancel").unlink(missing_ok=True)
        write(folder / "job.json", {"phase": "starting"})
        # The only user-dependent argument is a validated random profile id.
        subprocess.Popen(
            [sys.executable, "-EsBu", str(Path(__file__).with_name("train.py")), folder.name],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            cwd=folder,
            start_new_session=True,
            pass_fds=(lock.fileno(), device.fileno()),
            env={**os.environ, "HF_HUB_OFFLINE": "1", "TORCH_FORCE_WEIGHTS_ONLY_LOAD": "1"},
        )


def manage(folder, req):
    op = req["op"]
    if op == "status":
        return status(folder, req.get("details") is True)
    if op == "listen":
        return read_clip(folder, req.get("key"))
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    with exclusive(folder / "edit.lock"):
        if op == "cancel":
            if busy(folder):
                (folder / "cancel").touch()
            return status(folder, True)
        if busy(folder):
            raise Notice("Wait for training to finish or cancel it before making changes.")
        if op == "add":
            add_clip(folder, req)
        elif op == "remove":
            clips = index(folder)
            key = req.get("key")
            path = checked_file(folder, key, ".pcm")
            write(folder / "clips.json", [c for c in clips if c["id"] != key])
            path.unlink(missing_ok=True)
        elif op == "train":
            start(folder)
        elif op == "rollback":
            models = voices(folder)
            if len(models) < 2:
                raise Notice("There is no previous version yet.")
            write(folder / "models.json", models[::-1])
            write(folder / "job.json", {"phase": "restored"})
        elif op == "erase" and req.get("confirm") is True:
            # Erase only this browser's voice profile. The study voice is
            # outside this tree. Rename first so a fresh install starts clean.
            old = folder.with_name(".erasing-" + secrets.token_hex(16))
            folder.rename(old)
            shutil.rmtree(old)
        else:
            raise Notice("Unknown voice studio action.")
    return status(folder, True)
