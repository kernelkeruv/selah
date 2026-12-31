"""Protocol, audio and privacy regression checks with a disposable data root."""

import base64
import hashlib
import io
import json
import os
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT / "engine"))
import profiles
from host import MAX_REQUEST, ORIGIN, serve
from profiles import Notice, manage, profile_dir, status, study
from speech import render, web_words


class LocalChecks(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.original = profiles.DATA
        self.addCleanup(setattr, profiles, "DATA", self.original)
        profiles.DATA = Path(self.temp.name)
        self.folder = profile_dir("a" * 32)

    def test_framing(self):
        frames = [
            {"id": 1, "op": "status", "profile": "a" * 32},
            {"id": 2, "op": "erase", "profile": "../../", "confirm": True},
            {"id": 3, "op": "say", "profile": "a" * 32, "words": ["example"] * 200, "voice": "study"},
            {
                "id": 4,
                "op": "say",
                "profile": "a" * 32,
                "words": ["example"],
                "voice": "/arbitrary/path",
            },
            {"id": 5, "op": "status", "profile": "a" * 32},
        ]
        stream = io.BytesIO()
        answer = io.BytesIO()
        for data in frames:
            body = json.dumps(data).encode()
            stream.write(struct.pack("=I", len(body)) + body)
        stream.write(struct.pack("=I", MAX_REQUEST + 1))
        stream.seek(0)
        serve(stream, answer)
        answer.seek(0)
        for i in range(1, 6):
            (size,) = struct.unpack("=I", answer.read(4))
            data = json.loads(answer.read(size))
            self.assertEqual(data["id"], i)
            self.assertEqual("error" in data, i in (2, 3, 4))
        self.assertFalse(answer.read())
        self.assertFalse(self.folder.exists())

    def test_registration_identity(self):
        key = json.loads((PROJECT / "extension/manifest.json").read_text())["key"]
        digest = hashlib.sha256(base64.b64decode(key)).hexdigest()
        origin = "chrome-extension://" + "".join(chr(97 + int(c, 16)) for c in digest[:32]) + "/"
        self.assertEqual(ORIGIN, origin)
        blocked = subprocess.run(
            [sys.executable, "-EsB", str(PROJECT / "engine/host.py"), "https://example.invalid/"],
            input=b"",
            capture_output=True,
            check=False,
        )
        self.assertEqual(blocked.returncode, 2)
        self.assertFalse(blocked.stdout)

    def test_web_pronunciation(self):
        values = web_words(
            ["John", "3:16", "at", "10:30", "ChatGPT", "[[test]]", "https://example.org/path?q=hi"]
        )
        self.assertEqual(
            values, ["John", "3 verse 16", "at", "10:30", "Chat G P T", "test", "example.org"]
        )

    def test_alignment(self):
        voice = study() if study().is_file() else profiles.neutral()
        self.assertTrue(voice.is_file())
        with voice.open("rb") as src:
            original = hashlib.file_digest(src, "sha256").hexdigest()
        for phrase in [
            "Each word should match its place on the page.",
            "John 3:16 at 8:45. Does ChatGPT know?",
            "AI can read messages and numbers such as 124.",
            "A short phrase, three tabs, and one bright idea!",
            "Use HTML and CSS on https://example.org/hello?world=5.",
            "An <example> of [[ordinary]] text.",
            "Punctuation… and words — including parenthetical (phrases).",
        ]:
            tokens = phrase.split()
            clip = render(tokens, voice.resolve())
            x, rate = sf.read(io.BytesIO(base64.b64decode(clip["audio"], validate=True)))
            self.assertEqual(rate, profiles.SAMPLE_RATE)
            self.assertTrue(np.isfinite(x).all() and 0.02 < np.max(abs(x)) <= 1)
            self.assertLess(abs(1000 * len(x) / rate - clip["ms"]), 3)
            times = clip["times"]
            self.assertEqual(len(times), len(tokens))
            self.assertEqual(times, sorted(times))
            self.assertTrue(0 <= times[0] <= times[-1] < clip["ms"])
            self.assertLess(len(json.dumps(clip)), 1_000_000)
        self.assertEqual(list(profiles.DATA.iterdir()), [])
        with voice.open("rb") as src:
            self.assertEqual(hashlib.file_digest(src, "sha256").hexdigest(), original)

    @unittest.skipUnless(profiles.tools_ready(), "Install personal voice tools to test saving takes.")
    def test_recording_safeguards(self):
        text = "This is an isolated microphone test."
        t = np.arange(3 * profiles.SAMPLE_RATE) / profiles.SAMPLE_RATE

        def take(samples, **extra):
            args = {
                "op": "add",
                "ownVoice": True,
                "text": text,
                "pcm": base64.b64encode(samples.astype("<i2").tobytes()).decode(),
            }
            return manage(self.folder, {**args, **extra})

        audio = 5000 * np.sin(t * 2 * np.pi * 170)
        with self.assertRaises(Notice):
            take(audio, ownVoice=False)
        with self.assertRaises(Notice):
            take(np.zeros(len(t)))
        with self.assertRaises(Notice):
            take(audio[:2000])
        with self.assertRaises(Notice):
            take(32767 * np.sign(audio))
        with self.assertRaises(Notice):
            take(audio, text="[[raw phonemes]] read these")
        with self.assertRaises(Notice):
            take(audio, pcm="???")
        saved = take(audio)
        self.assertEqual(saved["count"], 1)
        self.assertFalse(saved["ready"])
        with self.assertRaises(Notice):
            take(audio, text="These are different spoken words.")
        with self.assertRaises(Notice):
            manage(self.folder, {"op": "train"})
        with self.assertRaises(Notice):
            manage(self.folder, {"op": "erase"})
        key = saved["clips"][0]["id"]
        self.assertFalse(any(p.stat().st_mode & 0o077 for p in self.folder.iterdir()))
        with self.assertRaises(Notice):
            manage(self.folder, {"op": "remove", "key": "../other"})
        self.assertEqual(status(profile_dir("b" * 32))["count"], 0)
        manage(self.folder, {"op": "remove", "key": key})
        self.assertFalse(list(self.folder.glob("*.pcm")))
        manage(self.folder, {"op": "erase", "confirm": True})
        self.assertFalse(self.folder.exists())


if __name__ == "__main__":
    os.umask(0o077)
    unittest.main(verbosity=2)
