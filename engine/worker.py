"""Private local CLI channel. Keep models warm and audio in memory between phrases."""

import base64
import json
import os
import sys

from profiles import ID, Notice, manage, profile_dir, voice_path, voices
from runtime import CLI_PROFILE, DATA, NEURAL, SHARE
from system_voice import speak

TERMINAL = profile_dir(CLI_PROFILE)


def trained():
    """Find model metadata only. The old profile, if present, is read-only."""
    if not NEURAL:
        return {}
    result = {}
    for root, label in (
        (DATA / "profiles", "browser"),
        (SHARE / "revelation-reader-chrome/profiles", "imported"),
    ):
        if not root.is_dir() or root.is_symlink():
            continue
        for folder in sorted(root.iterdir()):
            if (
                folder == TERMINAL
                or not ID.fullmatch(folder.name)
                or folder.is_symlink()
                or not folder.is_dir()
            ):
                continue
            try:
                models = voices(folder)
            except (OSError, ValueError, TypeError, KeyError, Notice):
                continue
            if not models:
                continue
            path = folder / (models[0]["id"] + ".onnx")
            if path.is_symlink() or not path.is_file():
                continue
            key = label + "-" + folder.name[:8]
            result[key] = (path.resolve(), models[0].get("style", {}))
    return result


def available():
    state = manage(TERMINAL, {"op": "status"})
    options = trained()
    result = {v: v for v in ("study", "neutral", "system") if state[v]}
    primary = next(iter(result), None)
    if state["personal"]:
        result["personal"] = "terminal"
    elif len(options) == 1:
        result["personal"] = next(iter(options))
    elif len([k for k in options if k.startswith("browser-")]) == 1:
        result["personal"] = next(k for k in options if k.startswith("browser-"))
    result.update({v: v for v in options})
    return {"voices": result, "default": primary, "trainer": state["trainer"]}


def model(voice):
    if voice in ("study", "neutral"):
        return voice_path(TERMINAL, voice), None
    if voice == "personal":
        voice = available()["voices"].get("personal")
    if voice == "terminal":
        return voice_path(TERMINAL, "personal"), None
    if entry := trained().get(voice):
        return entry
    raise Notice("Personal voice unavailable. Use selah --voices to choose a voice.")


def generate(words, voice):
    if (
        not words
        or not all(isinstance(w, str) and 0 < len(w) <= 150 for w in words)
        or len(" ".join(words)) > 270
    ):
        raise Notice("This passage needs a shorter phrase.")
    if voice == "system":
        return speak(words)
    import numpy as np
    from speech import RATE, synthesize, web_words

    path, style = model(voice)

    def render(items):
        try:
            values, starts = synthesize(web_words(items), path, style)
        except ValueError as exc:
            if len(items) < 2 or "too long" not in str(exc):
                raise
            unit = len(items) // 2
            a, t = render(items[:unit])
            b, u = render(items[unit:])
            return a + b, t + [round(500 * len(a) / RATE) + ms for ms in u]
        if not np.isfinite(values).all() or len(values) > RATE * 50:
            raise Notice("Invalid speech data.")
        pcm = np.rint(np.clip(values, -1, 1) * 32767).astype("<i2")
        return pcm.tobytes(), starts

    data, times = render(words)
    return data, RATE, times


def answer(request):
    op = request.get("op")
    if op == "voices":
        return available()
    if op == "speech":
        pcm, rate, times = generate(request["words"], request["voice"])
        return {"audio": base64.b64encode(pcm).decode("ascii"), "rate": rate, "times": times}
    if op in ("status", "add", "listen", "train", "rollback", "cancel", "remove", "erase"):
        return manage(TERMINAL, request)
    raise Notice("Unknown voice request.")


def run(inp, out):
    for line in inp:
        try:
            response = {"ok": answer(json.loads(line))}
        except Notice as error:
            response = {"error": str(error)}
        except Exception as exc:
            response = {
                "error": "The local speech engine could not finish ("
                + type(exc).__name__
                + "). Run selah --check."
            }
        out.write(json.dumps(response, separators=(",", ":")).encode() + b"\n")
        out.flush()
        response = line = None


if __name__ == "__main__":
    os.umask(0o077)
    with os.fdopen(os.dup(1), "wb") as pipe, open(os.devnull, "wb") as sink:
        os.dup2(sink.fileno(), 1)
        os.dup2(sink.fileno(), 2)
        run(sys.stdin.buffer, pipe)
