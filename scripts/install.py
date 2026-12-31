#!/usr/bin/env python3
"""Install Selah for the current Linux user. No root, model downloads or browser profile edits."""

import argparse
import base64
import hashlib
import json
import os
import shlex
import stat
import struct
import subprocess
import tempfile
from pathlib import Path

NAME = "org.selah.reader"
PROJECT = Path(__file__).resolve().parents[1]
KEY = json.loads((PROJECT / "extension/manifest.json").read_text())["key"]
EXTENSION_ID = "".join(
    chr(97 + int(c, 16)) for c in hashlib.sha256(base64.b64decode(KEY)).hexdigest()[:32]
)
ORIGIN = f"chrome-extension://{EXTENSION_ID}/"
HOME = Path.home()
TARGET = HOME / ".local/lib/selah"
BIN = HOME / ".local/bin/selah"
CONFIG = Path(os.environ.get("XDG_CONFIG_HOME") or HOME / ".config")
BROWSERS = ("google-chrome", "BraveSoftware/Brave-Browser", "chromium", "google-chrome-for-testing")
MARKER = "# Selah screen reader launcher"
ENGINE = "host profiles pronunciation prosody runtime speech speech_level start system_voice train worker".split()
CLI = "main audio backend documents terminal screen studio".split()


def save(path, data, mode):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(data)
        os.chmod(f.name, mode)
    os.replace(f.name, path)


def ask(launcher, **fields):
    payload = json.dumps(dict(id=1, profile="0" * 32, **fields)).encode()
    result = subprocess.run(
        [launcher, ORIGIN],
        input=struct.pack("=I", len(payload)) + payload,
        capture_output=True,
        timeout=40,
    )
    if len(result.stdout) < 4 or len(result.stdout) - 4 != struct.unpack("=I", result.stdout[:4])[0]:
        raise SystemExit("Selah could not start the local voice service. Check the Python installation.")
    answer = json.loads(result.stdout[4:])
    if answer.get("error"):
        raise SystemExit(answer["error"])
    return answer["data"]


def probe(launcher, audio=True):
    state = ask(launcher, op="status")
    voice = next((v for v in ("study", "neutral", "system") if state.get(v)), None)
    if voice is None:
        raise SystemExit(
            "Install eSpeak NG or run the optional voice setup before registering the companion."
        )
    print(
        "Local Selah voice",
        voice,
        "· personal training",
        "available" if state.get("trainer") else "optional",
    )
    if audio:
        words = "The reader follows every spoken word.".split()
        result = ask(launcher, op="say", voice=voice, words=words)
        sound = base64.b64decode(result["audio"], validate=True)
        times = result["times"]
        if (
            len(sound) < 1000
            or len(times) != len(words)
            or times != sorted(times)
            or not 0 <= times[0] <= times[-1] < result["ms"]
        ):
            raise SystemExit("Could not verify voice timings.")
        print("Generated", len(words), "timed words in memory.")


def launcher(path):
    return (
        "#!/bin/sh\n"
        + MARKER
        + "\nset -eu\numask 077\nexec /usr/bin/python3 -EsBu "
        + shlex.quote(str(path))
        + ' "$@"\n'
    ).encode()


def safe_dir(folder):
    if folder.is_symlink() or (
        folder.exists()
        and (
            not folder.is_dir()
            or folder.stat().st_uid != os.getuid()
            or stat.S_IMODE(folder.stat().st_mode) & 0o022
        )
    ):
        raise SystemExit(
            f"Expected a local user-owned directory protected against other writers at {folder}."
        )


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--browser",
        choices=(*BROWSERS, "auto", "none"),
        default="auto",
        help="By default register installed Chrome, Brave and Chromium profiles. 'none' installs only the CLI.",
    )
    parser.add_argument(
        "--test-profile", type=Path, help="Keep the test companion in one disposable browser directory."
    )
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument(
        "--remove",
        action="store_true",
        help="Remove only the selected browser registrations, keeping Selah and all voice data.",
    )
    modes.add_argument(
        "--check",
        action="store_true",
        help="Verify the installed code and generate a short phrase in memory.",
    )
    opts = parser.parse_args()
    target = opts.test_profile.resolve() / "test-companion" if opts.test_profile else TARGET
    host = target / "reader-host"
    if opts.test_profile:
        browsers = [opts.test_profile.resolve()]
    elif opts.browser == "auto":
        browsers = [CONFIG / name for name in BROWSERS[:3] if (CONFIG / name).is_dir()]
    elif opts.browser == "none":
        browsers = []
    else:
        browsers = [CONFIG / opts.browser]
    expected = dict(
        name=NAME,
        description="Selah offline speech and optional voice training",
        path=str(host),
        type="stdio",
        allowed_origins=[ORIGIN],
    )
    manifests = [d / "NativeMessagingHosts" / (NAME + ".json") for d in browsers]
    for path in manifests:
        if path.is_symlink() or (path.exists() and json.loads(path.read_text()) != expected):
            raise SystemExit(f"Another registration already exists at {path}. Left it in place.")
    if opts.remove:
        for path in manifests:
            path.unlink(missing_ok=True)
            print("Removed", path)
        return
    files = {
        target / "engine" / (f + ".py"): (PROJECT / "engine" / (f + ".py")).read_bytes() for f in ENGINE
    }
    files[host] = launcher(target / "engine/start.py")
    if not opts.test_profile:
        if BIN.is_symlink() or (BIN.exists() and MARKER.encode() not in BIN.read_bytes()[:110]):
            raise SystemExit(f"A different command already exists at {BIN}. Left it in place.")
        for f in CLI:
            files[target / "cli" / (f + ".py")] = (PROJECT / "cli" / (f + ".py")).read_bytes()
        files[target / "extension/lines.js"] = (PROJECT / "extension/lines.js").read_bytes()
        files[BIN] = launcher(target / "cli/main.py")
        files[target / "source-location"] = os.fsencode(PROJECT)
    safe_dir(target)
    for path in files:
        safe_dir(path.parent)
    if opts.check:
        for path, data in files.items():
            if not path.is_file() or path.read_bytes() != data:
                raise SystemExit(f"Run the installer again to update {path}.")
        for path in manifests:
            if not path.is_file():
                raise SystemExit(f"Missing browser registration at {path}.")
    else:
        for path, data in files.items():
            save(path, data, 0o700 if path in (host, BIN) else 0o600)
    probe(host, not opts.test_profile)
    for path in manifests:
        if not opts.check:
            save(path, (json.dumps(expected, indent=2) + "\n").encode(), 0o600)
        print("Verified" if opts.check else "Registered", path)
    if not opts.test_profile:
        print("Terminal command", BIN)
        print("Load unpacked in the Extensions page using", PROJECT / "extension")
        print("Extension ID", EXTENSION_ID)


if __name__ == "__main__":
    main()
