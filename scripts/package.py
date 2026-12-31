#!/usr/bin/env python3
"""Build deterministic archives from the public source set. Never traverse user profiles."""

import hashlib
import json
import os
import re
import stat
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "dist"
MANIFEST = json.loads((ROOT / "extension/manifest.json").read_text())
VERSION = MANIFEST["version"]
# Add new files here only when they belong to the published source distribution.
PUBLIC = {
    "": ".gitignore .prettierrc.json CONTRIBUTING.md LICENSE NOTICE.md README.md START-HERE.html package.json package-lock.json ruff.toml selah",
    "cli": "audio.py backend.py documents.py main.py screen.py studio.py terminal.py",
    "engine": "host.py profiles.py pronunciation.py prosody.py runtime.py speech.py speech_level.py start.py system_voice.py train.py worker.py",
    "extension": "audio.js background.js common.css lines.js manifest.json microphone.js player.html player.js popup.css popup.html popup.js settings.js setup.js studio.css studio.html studio.js ui.js voice.js",
    "extension/media": "selah.svg selah16.png selah32.png selah48.png selah128.png sky.svg",
    "extension/reader": "dock.js outline.js read.js replies.js screen.js text.js view.js",
    "scripts": "install.py package.py voice-tools.sh",
    "tests": "chrome.cjs cli.py confirm-fixture.py desktop.py fixtures.py formatting.cjs guide.cjs harness.cjs layout.cjs lifecycle.cjs native.py ranges.cjs replies.cjs run.sh screen.cjs studio.cjs training.py virtual-display.py voice-cli.py",
    "docs": "start.css start.js",
    "docs/screens": "bar.png mini.png page.png player.png reflow.png review.png",
}
PROGRAMS = {
    "selah",
    "tests/run.sh",
    "scripts/voice-tools.sh",
    "scripts/install.py",
    "scripts/package.py",
}
SENSITIVE = re.compile(
    rb"/home/[\w.-]+/|-----BEGIN [A-Z ]*PRIVATE KEY-----|github_pat_[\w]{20,}|gh[pousr]_[A-Za-z0-9]{25,}|sk-[A-Za-z0-9_-]{28,}|[?&]X-Amz-Signature="
)


def sources():
    if not re.fullmatch(r"\d+\.\d+\.\d+", VERSION):
        raise ValueError("Unexpected version")
    for name in ("package.json", "package-lock.json"):
        if json.loads((ROOT / name).read_text())["version"] != VERSION:
            raise ValueError("Version mismatch in " + name)
    files = {}
    for folder, names in PUBLIC.items():
        for name in names.split():
            path = ROOT / folder / name
            if path.resolve() != path or not path.is_file() or path.stat().st_size > 1024 * 1024:
                raise ValueError("Unexpected release input " + str(path))
            data = path.read_bytes()
            if path.suffix == ".png":
                if not data.startswith(b"\x89PNG\r\n\x1a\n") or not data.endswith(b"IEND\xaeB\x60\x82"):
                    raise ValueError("Unexpected PNG data in " + name)
            else:
                data.decode("utf8")
                if b"\0" in data or SENSITIVE.search(data):
                    raise ValueError("Check public contents of " + name)
            files[path.relative_to(ROOT).as_posix()] = data
    if ('VERSION = "' + VERSION + '"').encode() not in files["cli/main.py"]:
        raise ValueError("CLI version mismatch")
    return files


def archive(target, members):
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as out:
        for path in sorted(members):
            name = path.removeprefix("selah/")
            info = zipfile.ZipInfo(path, (2026, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | (0o755 if name in PROGRAMS else 0o644)) << 16
            out.writestr(info, members[path], compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(target) as saved:
        if (
            saved.testzip()
            or sorted(members) != saved.namelist()
            or any(saved.read(k) != v for k, v in members.items())
        ):
            raise ValueError("Archive verification failed")
        if (
            "selah/selah" in members
            and not (saved.getinfo("selah/selah").external_attr >> 16) & stat.S_IXUSR
        ):
            raise ValueError("Missing executable bit on selah")
    return hashlib.sha256(target.read_bytes()).hexdigest() + "  " + target.name


def main():
    os.umask(0o077)
    files = sources()
    extension = {
        k.removeprefix("extension/"): v
        for k, v in files.items()
        if k.startswith("extension/") or k in ("LICENSE", "NOTICE.md")
    }
    if OUT.is_symlink():
        raise ValueError("Choose a local output directory")
    OUT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT) as scratch:
        path = Path(scratch)
        digests = [
            archive(path / f"Selah-{VERSION}.zip", {"selah/" + k: v for k, v in files.items()}),
            archive(path / f"Selah-{VERSION}-extension.zip", extension),
        ]
        (path / "SHA256SUMS").write_text("\n".join(digests) + "\n")
        for file in path.iterdir():
            os.replace(file, OUT / file.name)
    print(f"Verified {len(files)} source files and {len(extension)} browser files.")
    print("\n".join(digests))


if __name__ == "__main__":
    main()
