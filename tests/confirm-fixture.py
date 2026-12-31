"""Press keys only on the synthetic site prompt inside the test's own Xvfb."""

import ctypes as c
import os
import socket
import struct
import sys
from pathlib import Path

pid = int(os.environ["SELAH_DISPLAY_PID"])
server = Path(f"/proc/{pid}")
assert (server / "exe").resolve().name == "Xvfb" and server.stat().st_uid == os.getuid()
display = os.environ["DISPLAY"]
assert display.startswith(":") and display[1:].isdigit()
with socket.socket(socket.AF_UNIX) as probe:
    probe.connect("/tmp/.X11-unix/X" + display[1:])
    server_pid, uid, _ = struct.unpack("3i", probe.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
    if server_pid != pid or uid != os.getuid():
        sys.exit("The private test display changed.")
x = c.CDLL("libX11.so.6")
xt = c.CDLL("libXtst.so.6")
x.XOpenDisplay.restype = c.c_void_p
d = c.c_void_p(x.XOpenDisplay(display.encode()))
assert d
buttons = {
    "allow": ["Tab", "Return"],
    "deny": ["Return"],
    "shortcut": ["Alt_L+Shift_L+v"],
    "focus": ["Alt_L+Shift_L+f"],
    "pause": ["Alt_L+Shift_L+s"],
    "stop": ["Alt_L+Shift_L+q"],
}
for combo in buttons[sys.argv[1]]:
    codes = [x.XKeysymToKeycode(d, x.XStringToKeysym(name.encode())) for name in combo.split("+")]
    assert all(codes)
    for code in codes:
        xt.XTestFakeKeyEvent(d, code, 1, 15)
    for code in reversed(codes):
        xt.XTestFakeKeyEvent(d, code, 0, 15)
x.XSync(d, False)
x.XCloseDisplay(d)
