"""Private bidirectional pipe to a long-lived synthesizer. No network or text log."""

from __future__ import annotations

import base64
import json
import os
import selectors
import subprocess
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[1]
ENGINE = PROJECT / "engine"
sys.path.insert(0, str(ENGINE))
from runtime import PYTHON, environment  # noqa: E402


class Problem(Exception):
    """A message safe to display in the terminal."""


@dataclass
class Clip:
    words: list[str]
    pcm: bytes
    rate: int
    times: list[int]

    @property
    def duration(self):
        return len(self.pcm) * 0.5 / self.rate


def title(key):
    return {
        "system": "System · eSpeak NG",
        "personal": "My voice",
        "neutral": "English narrator",
        "study": "Study voice",
        "terminal": "My terminal voice",
    }.get(key, key)


class Voice:
    def __init__(self, preferred=None):
        self.lock = threading.Lock()
        self.stopped = False
        # Use the actual data home, never a path chosen by an input document.
        self.proc = subprocess.Popen(
            [str(PYTHON), "-EsBu", str(ENGINE / "worker.py")],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
            env=environment(),
            bufsize=0,
        )
        try:
            self.pick(preferred)
        except BaseException:
            self.close()
            raise

    def pick(self, preferred=None):
        self.status = self.ask("voices")
        self.name = preferred or self.status["default"]
        if self.name is None:
            raise Problem("Install eSpeak NG or a local Selah voice first. See the setup guide.")
        if self.name not in self.status["voices"]:
            raise Problem("That voice is unavailable. Run selah --voices to see installed voices.")

    def close(self):
        self.stopped = True
        if self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=1)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait()
        self.proc.stdout.close()
        self.proc.stdin.close()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

    def ask(self, op, **fields):
        with self.lock:
            if self.stopped:
                raise Problem("Stopped.")
            try:
                raw = json.dumps(dict(op=op, **fields), ensure_ascii=False).encode() + b"\n"
                dest = self.proc.stdin.fileno()
                while raw:
                    raw = raw[os.write(dest, raw) :]
                deadline = time.monotonic() + 45
                data = bytearray()
                with selectors.DefaultSelector() as selector:
                    fd = self.proc.stdout.fileno()
                    selector.register(fd, selectors.EVENT_READ)
                    while not data.endswith(b"\n"):
                        remaining = deadline - time.monotonic()
                        if remaining <= 0 or not selector.select(remaining):
                            self.close()
                            raise Problem("Voice service timed out. Check the model with selah --check.")
                        piece = os.read(fd, 65536)
                        if not piece or len(data) > 5_000_000:
                            raise ValueError()
                        data.extend(piece)
                reply = json.loads(data)
                if "error" in reply:
                    raise Problem(reply["error"])
                return reply["ok"]
            except (OSError, ValueError, KeyError) as err:
                raise Problem("Local voice service stopped. Run selah --check.") from err

    def render(self, words):
        response = self.ask("speech", voice=self.name, words=words)
        data = base64.b64decode(response["audio"], validate=True)
        clip = Clip(words, data, response["rate"], response["times"])
        if not (
            8000 <= clip.rate <= 48000
            and len(words) == len(clip.times)
            and clip.times == sorted(clip.times)
            and 0 <= clip.times[0] <= clip.times[-1] <= clip.duration * 1000 + 1
        ):
            raise Problem("Unexpected timing from the local voice service.")
        return clip
