"""A private GTK window and a real AT-SPI bus, with no access to the desktop under test."""

import os
import shutil
import subprocess
import sys
import tempfile
import time
from contextlib import ExitStack
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def stop(child):
    if child.poll() is None:
        child.terminate()
        try:
            child.wait(timeout=4)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()


def test_session():
    with tempfile.TemporaryDirectory(prefix="selah-desktop-") as scratch, ExitStack() as exit_stack:
        d = Path(scratch)
        path = os.environ.get("XVFB") or shutil.which("Xvfb")
        if not path:
            raise SystemExit("This test needs Xvfb.")
        r, w = os.pipe()
        display = subprocess.Popen(
            [path, "-displayfd", str(w), "-screen", "0", "1024x768x24", "-nolisten", "tcp", "-noreset"],
            pass_fds=[w],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        exit_stack.callback(stop, display)
        os.close(w)
        with os.fdopen(r) as source:
            number = source.readline().strip()
        assert number.isdigit() and display.poll() is None
        runtime = d / "runtime"
        runtime.mkdir(mode=0o700)
        env = {k: v for k, v in os.environ.items() if k in ("PATH", "LANG", "LC_ALL", "LD_LIBRARY_PATH")}
        env.update(
            TERM="xterm-256color",
            DISPLAY=":" + number,
            HOME=scratch,
            XDG_RUNTIME_DIR=str(runtime),
            GDK_BACKEND="x11",
            GSETTINGS_BACKEND="memory",
            GTK_A11Y="atspi",
        )
        for exe in ("at-spi-bus-launcher", "at-spi2-registryd"):
            item = next(
                p
                for p in [Path("/usr/libexec") / exe, Path("/usr/lib/at-spi2-core") / exe]
                if p.is_file()
            )
            env[exe.replace("-", "_")] = str(item)
        proc = subprocess.run(
            ["dbus-run-session", "--", sys.executable, "-EsB", __file__, "--inner"], env=env, timeout=42
        )
        assert proc.returncode == 0


def inner():
    import pexpect

    with ExitStack() as cleanup:
        for name, extra in [
            ("at_spi_bus_launcher", ["--launch-immediately", "--a11y=1", "--screen-reader=1"]),
            ("at_spi2_registryd", []),
        ]:
            child = subprocess.Popen(
                [os.environ[name], *extra], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
            )
            cleanup.callback(stop, child)
            if name == "at_spi_bus_launcher":
                folder = Path(os.environ["XDG_RUNTIME_DIR"]) / "at-spi"
                for _ in range(60):
                    socket = next((s for s in folder.glob("bus*") if s.is_socket()), None)
                    if socket:
                        break
                    time.sleep(0.04)
                assert socket is not None, (child.poll(), list(folder.glob("*")))
                os.environ["AT_SPI_BUS_ADDRESS"] = "unix:path=" + str(socket)
        time.sleep(0.25)
        reader = pexpect.spawn(
            str(ROOT / "selah"),
            ["--screen", "--mute", "--no-color"],
            encoding="utf-8",
            timeout=12,
            dimensions=(24, 94),
        )
        cleanup.callback(reader.close, force=True)
        reader.expect("Following Linux focus")
        app = subprocess.Popen(
            [sys.executable, "-EsB", __file__, "--gtk"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
        )
        cleanup.callback(stop, app)
        assert app.stdout.readline().strip() == "Ready"
        for command, pattern in [("press", "Lighthouse"), ("check", "Reminders"), ("entry", "Password")]:
            app.stdin.write(command + "\n")
            app.stdin.flush()
            reader.expect(pattern)
            assert "NeverSpeak" not in reader.before
            if command == "check":
                time.sleep(0.25)
                result = subprocess.run(
                    [str(ROOT / "selah"), "--focus", "--mute", "--voice", "system", "--speed", "2.5"],
                    capture_output=True,
                    timeout=8,
                )
                if result.returncode:
                    print(result.stderr.decode()[-250:])
                assert result.returncode == 0
        reader.send("q")
        reader.expect(pexpect.EOF)
        assert "NeverSpeak" not in reader.before
        print(
            "AT-SPI focus follower and one-shot control speech passed with a button, checkbox and masked password."
        )


def gtk():
    import gi

    gi.require_version("Gtk", "3.0")
    from gi.repository import GLib, Gtk

    win = Gtk.Window(title="Selah focus test")
    win.set_default_size(420, 150)
    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
    win.add(box)
    elements = dict(
        press=Gtk.Button(label="Lighthouse"), check=Gtk.CheckButton(label="Reminders"), entry=Gtk.Entry()
    )
    elements["entry"].set_visibility(False)
    elements["entry"].set_text("NeverSpeak")
    for item in elements.values():
        box.add(item)
    win.show_all()
    win.present()

    def focus(*_):
        cmd = sys.stdin.readline().strip()
        if not cmd:
            Gtk.main_quit()
            return False
        elements[cmd].grab_focus()
        return True

    GLib.io_add_watch(sys.stdin, GLib.IO_IN, focus)
    print("Ready", flush=True)
    Gtk.main()


if __name__ == "__main__":
    if "--gtk" in sys.argv:
        gtk()
    elif "--inner" in sys.argv:
        inner()
    else:
        test_session()
