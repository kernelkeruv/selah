"""Test guided voice import, confirmation, saving, training and erase with simulated takes."""

import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import pexpect

ROOT = Path(__file__).resolve().parents[1]


def check(home, fixtures, train):
    source = Path.home() / ".local/share/selah/runtime"
    if not source.is_dir():
        source = Path.home() / ".local/share/revelation-reader/narration"
    dest = home / ".local/share/selah/runtime"
    dest.mkdir(parents=True)
    for name in ("venv", "base"):
        (dest / name).symlink_to(source / name, target_is_directory=True)
    cache = Path(".cache/torch/hub/checkpoints")
    (home / cache).parent.mkdir(parents=True)
    (home / cache).symlink_to(Path.home() / cache, target_is_directory=True)
    env = dict(os.environ, HOME=str(home), XDG_CONFIG_HOME=str(home / ".config"), TERM="xterm-256color")
    subprocess.run(
        ["/usr/bin/python3", "-EsB", str(ROOT / "scripts/install.py"), "--browser", "none"],
        check=True,
        stdout=subprocess.DEVNULL,
        env=env,
    )
    tool = str(home / ".local/bin/selah")
    prompts = json.loads((ROOT / "extension/lines.js").read_text().split("=", 1)[1].strip().rstrip(";"))

    def open_studio():
        terminal = pexpect.spawn(tool, ["--studio", "--mute"], env=env, encoding="utf8", timeout=15)
        terminal.expect("No microphone is active.")
        terminal.expect("studio ›")
        return terminal

    def leave(terminal):
        terminal.sendline("q")
        terminal.expect(pexpect.EOF)
        terminal.close()
        assert terminal.exitstatus == 0

    term = open_studio()
    term.sendline("i")
    term.expect("Type yes")
    term.sendline("no")
    term.expect("0 takes")
    term.expect("studio ›")
    for i in range(8):
        term.sendline("i")
        if not i:
            term.expect("Type yes")
            term.sendline("yes")
        term.expect("Local WAV path")
        term.sendline(str(fixtures / f"{i}.wav"))
        term.expect("Exact spoken words")
        term.sendline(prompts[i])
        term.expect("discard")
        term.sendline("s")
        term.expect("Saved to the terminal profile")
        term.expect(str(i + 1) + " takes")
        term.expect("studio ›")
    print("TTY consent, WAV import and eight saves passed.", flush=True)
    if train:
        term.sendline("t")
        term.expect("Type train")
        term.sendline("train")
        term.expect("Training is running")
        term.expect("studio ›")
        leave(term)
        stop = time.monotonic() + 2400
        phase = ""
        while time.monotonic() < stop:
            state = subprocess.check_output([tool, "--training-status"], env=env, text=True)
            if state.splitlines()[0].strip().split()[6:7] != phase:
                print(state.splitlines()[0], flush=True)
                phase = state.splitlines()[0].strip().split()[6:7]
            assert "failed" not in state and "interrupted" not in state, state
            if "Terminal voice ready" in state:
                break
            time.sleep(2)
        else:
            raise TimeoutError("Training stalled")
        for name in ["personal", "neutral"]:
            subprocess.run([tool, "--voice", name, "--check"], check=True, env=env)
        term = open_studio()
    term.sendline("d 2")
    term.expect("Type delete")
    term.sendline("delete")
    term.expect("7 takes")
    term.expect("studio ›")
    term.sendline("e")
    term.expect("Type ERASE")
    term.sendline("ERASE")
    term.expect("0 takes")
    term.expect("studio ›")
    leave(term)
    assert not list((home / ".local/share/selah/profiles").iterdir())
    print("TTY removal and profile erase passed.")


if __name__ == "__main__":
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="selah-training-") as tmp:
        check(Path(tmp), Path(os.environ["SELAH_FIXTURES"]).resolve(), "--train" in sys.argv)
