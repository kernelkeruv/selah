"""Local voice enrollment for the terminal profile. Never start the microphone on entry."""

import base64
import json
import os
import select
import shutil
import subprocess
import sys
import time
import wave
from pathlib import Path

from audio import Speaker
from backend import PROJECT, Clip, Problem
from terminal import safe

RATE = 22050
LIMIT = RATE * 16 * 2


def status(voice, details=False):
    state = voice.ask("status", details=details)
    job = state["job"]
    print(f"  {state['count']} takes · {state['seconds']:g} seconds · {safe(job['phase'])}", end="")
    if job.get("total"):
        print(f" {job.get('step', 0)}/{job['total']}", end="")
    print()
    if job.get("message"):
        print("  " + safe(job["message"]))
    if not state["trainer"]:
        print("  Training tools are optional. See the voice setup in the guide.")
    elif state["running"]:
        print("  Training is running. Check later with selah --training-status.")
    elif not state["ready"]:
        print("  Save eight different English lines and at least 25 seconds of clear speech.")
    elif state["personal"] and not state["changed"]:
        print("  Terminal voice ready. Try selah --voice personal --demo.")
    else:
        print("  Ready to train from your saved takes.")
    return state


def record():
    if not shutil.which("parec"):
        raise Problem("Install parec for microphone capture, or import a WAV.")
    take = bytearray()
    print("  Recording now. Press Enter to stop, up to 16 seconds.", flush=True)
    command = [
        "parec",
        "--raw",
        "--rate=22050",
        "--channels=1",
        "--format=s16le",
        "--latency-msec=80",
        "--client-name=Selah",
    ]
    with subprocess.Popen(
        command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL
    ) as child:
        try:
            start = time.monotonic()
            while len(take) < LIMIT:
                ready, _, _ = select.select([child.stdout, sys.stdin], [], [], 0.15)
                if sys.stdin in ready:
                    sys.stdin.readline()
                    break
                if child.stdout in ready:
                    piece = os.read(child.stdout.fileno(), 4096)
                    if not piece:
                        if child.poll() not in (0, None):
                            raise Problem(
                                "No microphone input. Check the selected source or import a WAV."
                            )
                        break
                    take.extend(piece[: LIMIT - len(take)])
                if time.monotonic() - start > 17:
                    break
        finally:
            child.terminate()
            try:
                child.wait(timeout=2)
            except subprocess.TimeoutExpired:
                child.kill()
    if not take:
        raise Problem("No speech was captured.")
    return bytes(take)


def import_take(name):
    path = Path(name).expanduser()
    if not path.is_file() or path.stat().st_size > 10_000_000:
        raise Problem("Choose a short local WAV file under 10 MB.")
    try:
        with wave.open(str(path), "rb") as f:
            if f.getnchannels() == 1 and f.getsampwidth() == 2 and f.getframerate() == RATE:
                return f.readframes(LIMIT // 2 + 1)
    except (wave.Error, EOFError) as exc:
        raise Problem("Choose a PCM WAV recording.") from exc
    if not shutil.which("sox"):
        raise Problem("Install SoX for resampling or use a 22,050 Hz mono 16-bit WAV.")
    try:
        result = subprocess.run(
            [
                "sox",
                "-G",
                str(path.resolve()),
                "-t",
                "raw",
                "-b",
                "16",
                "-r",
                str(RATE),
                "-c",
                "1",
                "-e",
                "signed-integer",
                "-L",
                "-",
                "trim",
                "0",
                "16.1",
            ],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=15,
        )
    except subprocess.TimeoutExpired as exc:
        raise Problem("Audio conversion timed out.") from exc
    if result.returncode or not result.stdout:
        raise Problem("That WAV could not be converted.")
    return result.stdout


def play(pcm, opt):
    with Speaker(1, opt.volume, opt.mute) as player:
        player.play(Clip([], pcm, RATE, []))
        while player.position() is not None:
            time.sleep(0.025)


def choose(state, number):
    if not number.isdecimal() or len(number) > 4 or not 1 <= int(number) <= len(state["clips"]):
        raise Problem("Choose the number of a saved take from the list.")
    return state["clips"][int(number) - 1]


def menu(opt, voice):
    if not sys.stdin.isatty():
        raise Problem("Open selah --studio in an interactive terminal.")
    import readline

    readline.set_auto_history(False)
    prompts = json.loads(
        (PROJECT / "extension/lines.js").read_text().split("=", 1)[1].strip().rstrip(";")
    )
    print("\n  ✦  Selah   /   Voice studio")
    print("  Your terminal voice is separate from browser profiles and the study voice.")
    print("  Only approved takes are saved. No microphone is active.")
    consent = False
    skip = 0
    while True:
        state = status(voice, True)
        if not state["trainer"]:
            return
        used = {c["text"].casefold() for c in state["clips"]}
        remaining = [p for p in prompts if p.casefold() not in used]
        line = remaining[skip % len(remaining)] if remaining else None
        if not state["running"] and line:
            print("\n  " + line)
        print("\n  R record   I import WAV   N next prompt   L list   P # play   D # delete")
        print("  T train    U restore previous   C cancel training   E erase   Q leave")
        try:
            cmd, _, arg = input("  studio › ").strip().partition(" ")
            cmd = cmd.lower()
            if cmd in ("q", "quit", "exit"):
                return
            if not cmd:
                continue
            if cmd == "c":
                if state["running"]:
                    voice.ask("cancel")
                continue
            if cmd == "l":
                for n, row in enumerate(state["clips"], 1):
                    print(f"  {n}. {safe(row['text'])} ({row['duration']} s)")
                continue
            if cmd in ("p", "d"):
                row = choose(state, arg.strip())
                if cmd == "p":
                    play(base64.b64decode(voice.ask("listen", key=row["id"])["pcm"]), opt)
                elif input("  Delete this take? Type delete to confirm › ").strip() == "delete":
                    voice.ask("remove", key=row["id"])
                continue
            if state["running"]:
                continue
            if cmd == "n":
                skip += 1
                continue
            if cmd == "t":
                if not state["ready"]:
                    continue
                if (
                    input("  Train locally on all saved takes? Type train to confirm › ").strip()
                    == "train"
                ):
                    voice.ask("train")
                continue
            if cmd == "u":
                if input("  Restore the previous terminal voice? Type restore › ").strip() == "restore":
                    voice.ask("rollback")
                continue
            if cmd == "e":
                if (
                    input("  Delete all terminal takes and voice versions? Type ERASE › ").strip()
                    == "ERASE"
                ):
                    voice.ask("erase", confirm=True)
                    consent = False
                    if voice.name in ("personal", "terminal"):
                        voice.pick()
                continue
            if cmd not in ("r", "i"):
                continue
            if not consent:
                consent = (
                    input("  This is my voice and I want to train it locally. Type yes › ")
                    .strip()
                    .lower()
                    == "yes"
                )
                if not consent:
                    continue
            if cmd == "r":
                if not line:
                    line = input("  Enter a new line of 4 to 26 English words › ").strip()
                print("\n  " + safe(line))
                if input("  Enter starts the microphone. Type q to cancel › ").strip():
                    continue
                raw = record()
            else:
                path = input("  Local WAV path › ").strip().strip("'\"")
                if not path:
                    continue
                line = input("  Exact spoken words › ").strip()
                raw = import_take(path)
            if len(raw) > LIMIT:
                raise Problem("Choose a shorter take, at most 16 seconds.")
            while True:
                action = (
                    input(f"  {len(raw) / (2 * RATE):.1f} seconds. P preview, S save, Enter discard › ")
                    .strip()
                    .lower()
                )
                if action == "p":
                    play(raw, opt)
                    continue
                if action == "s":
                    voice.ask("add", text=line, ownVoice=True, pcm=base64.b64encode(raw).decode("ascii"))
                    print("  Saved to the terminal profile.")
                break
        except (EOFError, KeyboardInterrupt):
            print()
            return
        except (Problem, OSError) as error:
            print("  " + safe(str(error)))
