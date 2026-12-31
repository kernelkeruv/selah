#!/usr/bin/env python3
"""Chrome native messaging bridge. No socket, renderer access, or request logs."""

import json
import os
import struct
import sys

from profiles import Notice, manage, profile_dir, voice_path

ORIGIN = "chrome-extension://edijggmdldgaahlmnpgegnjalkabglmd/"
MAX_REQUEST = 1_010_000
MAX_RESPONSE = 1_040_000


def process(req):
    folder = profile_dir(req.get("profile"))
    if req.get("op") == "say":
        words = req.get("words")
        if (
            not isinstance(words, list)
            or not 1 <= len(words) <= 36
            or not all(isinstance(w, str) and 1 <= len(w) <= 150 for w in words)
            or len(" ".join(words)) > 260
        ):
            raise Notice("This phrase is too long to read.")
        if req.get("voice") == "system":
            from system_voice import web_clip

            return web_clip(words)
        path = voice_path(folder, req.get("voice"))
        from speech import render

        return render(words, path)
    if req.get("op") in ("erase", "rollback"):
        if "speech" in sys.modules:
            sys.modules["speech"].load_model.cache_clear()
    return manage(folder, req)


def serve(source, target):
    while True:
        header = source.read(4)
        if len(header) != 4:
            return
        (size,) = struct.unpack("=I", header)
        if not 1 <= size <= MAX_REQUEST:
            return
        data = source.read(size)
        if len(data) != size:
            return
        ident = None
        try:
            req = json.loads(data)
            if not isinstance(req, dict) or type(req.get("id")) is not int:
                raise Notice("Invalid request.")
            ident = req["id"]
            result = {"id": ident, "data": process(req)}
        except Notice as exc:
            result = {"id": ident, "error": str(exc)}
        except Exception:
            result = {
                "id": ident,
                "error": "Unable to process this request. Check the local voice setup.",
            }
        output = json.dumps(result, separators=(",", ":")).encode()
        if len(output) > MAX_RESPONSE:
            output = json.dumps({"id": ident, "error": "The voice clip is too long."}).encode()
        target.write(struct.pack("=I", len(output)) + output)
        target.flush()
        req = result = data = output = None
        # Reap finished trainers if the browser keeps this connection alive.
        try:
            os.waitpid(-1, os.WNOHANG)
        except ChildProcessError:
            pass


if __name__ == "__main__":
    if sys.argv[1:] != [ORIGIN]:
        sys.exit(2)
    os.umask(0o077)
    # Library progress and native diagnostics must never corrupt the framing
    # stream or write page text to the browser log.
    with os.fdopen(os.dup(1), "wb") as channel, open(os.devnull, "wb") as sink:
        os.dup2(sink.fileno(), 1)
        os.dup2(sink.fileno(), 2)
        serve(sys.stdin.buffer, channel)
