"""Run the CLI in a private user directory. Never touch the real microphone or clipboard."""

import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import wave
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "cli"))
import backend  # noqa:E402
import documents as doc  # noqa:E402
from audio import Speaker  # noqa:E402
from terminal import word_rows  # noqa:E402


class CLI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.scratch = tempfile.TemporaryDirectory(prefix="selah-test-")
        cls.home = Path(cls.scratch.name) / "Selah's fresh home"
        cls.home.mkdir(mode=0o700)
        cls.env = {
            **os.environ,
            "HOME": str(cls.home),
            "TERM": "xterm-256color",
            "XDG_CONFIG_HOME": str(cls.home / ".config"),
        }
        cls.env.pop("NO_COLOR", None)
        cls.cli = cls.home / ".local/bin/selah"
        cls.tool = str(cls.cli)
        cls.install = [
            "/usr/bin/python3",
            "-EsB",
            str(ROOT / "scripts/install.py"),
            "--browser",
            "chromium",
        ]
        for args in [[], ["--check"]]:
            subprocess.run(
                cls.install + args, cwd=cls.home, env=cls.env, check=True, capture_output=True
            )

    @classmethod
    def tearDownClass(cls):
        cls.scratch.cleanup()

    def invoke(self, *args, data="", error=False):
        p = subprocess.run(
            [self.tool, *args],
            input=data,
            capture_output=True,
            env=self.env,
            cwd=self.home,
            text=True,
            timeout=15,
        )
        self.assertEqual(p.returncode != 0, error, (p.stdout, p.stderr))
        self.assertNotIn("Traceback", p.stderr)
        return p.stdout + p.stderr

    def test_install(self):
        self.assertIn("System", self.invoke("--check"))
        self.assertEqual(self.invoke("--extension").strip(), str(ROOT / "extension"))
        self.assertIn(str(ROOT / "scripts/install.py"), self.invoke("--where"))
        self.assertIn("default", self.invoke("--voices"))
        self.assertIn("unavailable", self.invoke("-v", "personal", "hi", error=True))
        self.assertIn("optional", self.invoke("--training-status"))
        self.assertIn("interactive terminal", self.invoke("--studio", error=True))
        self.assertIn("speed", self.invoke("--speed", "nan", "hello", error=True))
        self.assertIn("No readable", self.invoke(data="", error=True))
        self.assertIn(
            "No readable", self.invoke("--json", data='{"role":"user","content":"ignored"}', error=True)
        )

    def test_wav_and_files(self):
        path = self.home / "new take.wav"
        self.invoke("--output", str(path), data="A short sentence.\nThen another one.")
        original = path.read_bytes()
        with wave.open(io.BytesIO(original)) as f:
            self.assertEqual(f.getnchannels(), 1)
            self.assertEqual(f.getsampwidth(), 2)
            self.assertGreater(f.getnframes(), f.getframerate())
            self.assertTrue(any(f.readframes(f.getnframes())))
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        self.assertIn("already exists", self.invoke("-o", str(path), "other", error=True))
        self.assertEqual(original, path.read_bytes())
        test = self.home / "story.md"
        test.write_text("# Welcome\nThese are *notes*.\n~~~js\nskip\n~~~\n")
        self.invoke("-o", "story.wav", str(test))
        self.assertTrue((self.home / "story.wav").is_file())
        self.assertIn("document", self.invoke("-f", "missing.txt", error=True))
        self.assertIn("UTF-8", self.invoke("-f", str(path), error=True))
        self.assertFalse((self.home / ".local/share/selah/profiles").exists())

    def test_events(self):
        entries = [
            ({"message": {"role": "user", "content": "Never"}}, ""),
            ({"type": "item.completed", "item": {"type": "command_execution", "text": "Never"}}, ""),
            ({"type": "item.completed", "item": {"type": "agent_message", "text": "Done."}}, "Done.\n"),
            ({"choices": [{"delta": {"content": "A"}}]}, "A"),
            ({"choices": [{"delta": {"reasoning_content": "Never"}}]}, ""),
            ({"type": "response.output_text.delta", "delta": "abcd"}, "abcd"),
            ({"message": {"role": "assistant", "content": "streamed"}}, "streamed"),
            ({"type": "response.output_text.done", "text": "Duplicated."}, ""),
            ({"type": "content_block_delta", "delta": {"type": "text_delta", "text": "here"}}, "here"),
            (
                {
                    "type": "assistant",
                    "message": {
                        "role": "assistant",
                        "content": [
                            {"type": "tool_use", "text": "hidden"},
                            {"type": "text", "text": "reply"},
                        ],
                    },
                },
                "reply",
            ),
        ]
        for event, want in entries:
            self.assertEqual(doc.events("data: " + json.dumps(event)), want)
        with self.assertRaises(backend.Problem):
            doc.events("not JSON")
        self.assertEqual(doc.clean("\033[31mhello\033[0m\033]52;c;example\007"), "hello")
        self.assertEqual(doc.clean("start\u202eend"), "startend")
        self.assertIn(
            "Saved 2 words",
            self.invoke(
                "--json",
                "-o",
                "reply.wav",
                data='data: {"choices":[{"delta":{"content":"Hello "}}]}\n\ndata: {"choices":[{"delta":{"content":"there."}}]}\n\ndata: [DONE]\n',
            ),
        )
        self.assertIn(
            "Saved 3 words",
            self.invoke("-o", "code.wav", data="Some text.\n~~~js\nignore me\n~~~\nEnd.\n"),
        )

    def test_paragraphs(self):
        article = "# Spring\nHere is a\nwrapped line\n\nNext paragraph\n- A point\n- One more"
        self.assertEqual(
            [" ".join(p) for p in doc.phrases(article)],
            ["Spring", "Here is a wrapped line", "Next paragraph", "A point", "One more"],
        )
        sample = doc.html("<h1>Title</h1><p>First <b>paragraph</b></p><p>Second</p>")
        self.assertEqual(list(doc.phrases(sample)), [["Title"], ["First", "paragraph"], ["Second"]])

    def test_documents(self):
        page = "<html><head><title>skip</title></head><body><p>Wel<b>come</b> to &amp; the garden.</p><textarea>never</textarea><nav>no</nav><p>Done.</p></body></html>"
        text = doc.html(page)
        self.assertIn("Welcome", text)
        self.assertNotIn("never", text)
        self.assertNotIn("skip", text)
        book = self.home / "story.epub"
        with zipfile.ZipFile(book, "w") as z:
            z.writestr("META-INF/container.xml", '<root><rootfile full-path="B/root.opf"/></root>')
            z.writestr(
                "B/root.opf",
                '<package><manifest><item id="c2" href="next.xhtml"/><item id="c1" href="first.xhtml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>',
            )
            z.writestr("B/next.xhtml", "<p>Later.</p>")
            z.writestr("B/first.xhtml", "<p>Earlier.</p>")
        self.assertEqual(doc.document(book).split(), ["Earlier.", "Later."])
        with zipfile.ZipFile(self.home / "story.docx", "w") as z:
            z.writestr(
                "word/document.xml", '<document xmlns="test"><p><r><t>Document.</t></r></p></document>'
            )
        self.assertEqual(doc.document(self.home / "story.docx"), "Document.")
        if shutil.which("pdftotext"):
            try:
                from reportlab.pdfgen.canvas import Canvas
            except ImportError:
                return
            p = self.home / "story.pdf"
            pdf = Canvas(str(p))
            pdf.drawString(20, 500, "Notes from the valley.")
            pdf.save()
            self.assertEqual(doc.document(p).strip(), "Notes from the valley.")

    def test_clipboard_opt_in(self):
        folder = self.home / "test-bin"
        folder.mkdir()
        tool = folder / "wl-paste"
        tool.write_text('#!/bin/sh\nprintf "Selected text.\\n"\n')
        tool.chmod(0o700)
        existing = self.env
        self.env = {
            **self.env,
            "WAYLAND_DISPLAY": "test-only",
            "PATH": str(folder) + ":" + self.env["PATH"],
        }
        try:
            self.assertIn("Saved 2 words", self.invoke("--selection", "-o", "selected.wav"))
            self.assertIn("Saved 2 words", self.invoke("--clipboard", "-o", "clipboard.wav"))
        finally:
            self.env = existing

    def test_unicode_and_timing(self):
        self.assertEqual(word_rows(["one", "二", "end"], 6), [[(0, "one"), (1, "二")], [(2, "end")]])
        with backend.Voice("system") as voice, Speaker(muted=True) as a:
            clip = voice.render("Café words have their own positions.".split())
            self.assertEqual(len(clip.times), 6)
            self.assertTrue(all(j > i for i, j in zip(clip.times, clip.times[1:])))
            a.play(clip)
            start = time.monotonic()
            while (a.position() or -1) < 120:
                self.assertLess(time.monotonic() - start, 6)
                time.sleep(0.02)
            a.set("pause", "yes")
            before = a.position()
            time.sleep(0.22)
            self.assertLess(abs(before - a.position()), 120)
            a.seek(clip.times[3])
            time.sleep(0.12)
            self.assertLess(abs(a.position() - clip.times[3]), 210)
            a.set("speed", 2)
            a.set("pause", "no")
            while a.position() is not None:
                self.assertLess(time.monotonic() - start, 8)
                time.sleep(0.02)

    def terminal(self, args):
        try:
            import pexpect
        except ImportError:
            self.skipTest("Install pexpect for TTY integration tests")
        r = pexpect.spawn(
            self.tool,
            args,
            env=self.env,
            cwd=str(self.home),
            dimensions=(24, 100),
            encoding="utf-8",
            timeout=8,
        )
        self.addCleanup(r.close, force=True)
        return r

    def test_interactive(self):
        import pexpect

        term = self.terminal(["--mute"])
        term.expect("S E L A H")
        term.expect("›")
        term.sendline("/speed 1.2")
        term.expect("1.2×")
        term.expect("›")
        term.sendline("/demo")
        term.expect("READING")
        term.expect("With")
        term.send(" ")
        term.expect("PAUSED")
        term.send("+")
        term.expect("1.3×")
        term.send("c")
        term.expect("48;5;121")
        term.send("\033[C")
        term.expect("Word 2/")
        term.setwinsize(14, 46)
        term.expect("pause")
        term.send("q")
        term.expect("›")
        term.sendline("/quit")
        term.expect(pexpect.EOF)
        term.close()
        self.assertEqual(term.exitstatus, 0)

    def test_pipe_does_not_wait_for_eof(self):
        import pexpect

        # Both pipe ends are controlled locally. The producer won't exit until
        # after the first phrase is visibly playing.
        r = pexpect.spawn(
            "/bin/bash",
            [
                "--noprofile",
                "--norc",
                "-c",
                '(printf "Early words. ";sleep 7;printf "Late words.") | "$1" --mute',
                "_",
                self.tool,
            ],
            env=self.env,
            cwd=str(self.home),
            encoding="utf-8",
            timeout=4,
        )
        self.addCleanup(r.close, force=True)
        r.expect("READING")
        r.expect("Early")
        r.send(" ")
        r.expect("PAUSED")
        r.send("q")
        r.close(force=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
