"""Run Chrome's real permission prompts on a dedicated local X display."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

path = os.environ.get("XVFB") or shutil.which("Xvfb")
if not path:
    sys.exit("Set XVFB to an Xvfb executable for the interactive test.")
read, write = os.pipe()
with tempfile.TemporaryFile(mode="w+") as diagnostics:
    server = subprocess.Popen(
        [
            path,
            "-displayfd",
            str(write),
            "-screen",
            "0",
            "1440x1000x24",
            "-nolisten",
            "tcp",
            "-noreset",
            "-extension",
            "GLX",
            "+extension",
            "XTEST",
        ],
        stdin=subprocess.DEVNULL,
        pass_fds=(write,),
        stderr=diagnostics,
    )
    os.close(write)
    try:
        with os.fdopen(read, "r") as ready:
            number = ready.readline().strip()
        if not number.isdigit() or server.poll() is not None:
            diagnostics.seek(0)
            sys.exit("Cannot start the private test display.\n" + diagnostics.read())
        env = dict(os.environ, DISPLAY=":" + number, SELAH_DISPLAY_PID=str(server.pid))
        env.pop("WAYLAND_DISPLAY", None)
        tab = Path(__file__).with_name("screen.cjs" if "--screen" in sys.argv else "replies.cjs")
        sys.exit(subprocess.call(["node", str(tab)], env=env))
    finally:
        server.terminate()
        server.wait(timeout=8)
