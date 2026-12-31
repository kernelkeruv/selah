"""Opt-in Linux screen reading with AT-SPI. No global key logging or screenshots."""

from __future__ import annotations

import bisect
import contextlib
import os
import queue
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

from audio import Speaker
from backend import Problem
from documents import clean, phrases
from terminal import Panel

MISSING = "Linux focus reading needs the accessibility bus in your desktop session. Start selah --screen in a local desktop terminal."
EVENTS = (
    "object:state-changed:focused",
    "object:state-changed:checked",
    "object:state-changed:expanded",
    "object:state-changed:pressed",
)


@contextlib.contextmanager
def desktop():
    try:
        import gi

        gi.require_version("Atspi", "2.0")
        from gi.repository import Atspi, GLib
    except (ImportError, ValueError) as exc:
        raise Problem("Install PyGObject and the AT-SPI 2 introspection bindings for --screen.") from exc
    if shutil.which("gdbus") and not os.environ.get("AT_SPI_BUS_ADDRESS"):
        try:
            bus = subprocess.run(
                [
                    "gdbus",
                    "call",
                    "--session",
                    "--dest",
                    "org.a11y.Bus",
                    "--object-path",
                    "/org/a11y/bus",
                    "--method",
                    "org.a11y.Bus.GetAddress",
                ],
                capture_output=True,
                timeout=4,
            )
            if bus.returncode or b"unix:" not in bus.stdout:
                # Some KDE terminals inherit a nested D-Bus session. Prefer the
                # desktop's already running, same-user accessibility socket.
                root = Path(os.environ.get("XDG_RUNTIME_DIR", ""))
                socket = root / "at-spi/bus"
                if (
                    not root.is_absolute()
                    or not socket.is_socket()
                    or socket.resolve() != socket
                    or socket.stat().st_uid != os.getuid()
                    or root.stat().st_uid != os.getuid()
                    or root.stat().st_mode & 0o022
                ):
                    raise Problem(MISSING)
                address = "unix:path=" + str(socket)
                ping = subprocess.run(
                    [
                        "gdbus",
                        "call",
                        "--address",
                        address,
                        "--dest",
                        "org.a11y.atspi.Registry",
                        "--object-path",
                        "/org/a11y/atspi/registry",
                        "--method",
                        "org.freedesktop.DBus.Peer.Ping",
                    ],
                    capture_output=True,
                    timeout=3,
                )
                if ping.returncode:
                    raise Problem(MISSING)
                os.environ["AT_SPI_BUS_ADDRESS"] = address
        except subprocess.TimeoutExpired as exc:
            raise Problem(MISSING) from exc
    Atspi.set_timeout(350, 1400)
    if Atspi.init() != 0:
        raise Problem(MISSING)
    try:
        yield Atspi, GLib
    finally:
        Atspi.exit()


def words_for(node, api):
    """Use exposed names and roles only. Never ask for a text interface or a value."""
    s = api.StateType
    r = api.Role
    states = node.get_state_set()
    if states.contains(s.DEFUNCT):
        return ""
    role = node.get_role()
    label = ""
    if role == r.PASSWORD_TEXT:
        return "Password field."
    if role == r.TERMINAL:
        return "Terminal."
    if role in (r.TEXT, r.ENTRY, r.EDITBAR) or states.contains(s.EDITABLE):
        for relation in node.get_relation_set() or ():
            if relation.get_relation_type() == api.RelationType.LABELLED_BY and relation.get_n_targets():
                linked = relation.get_target(0)
                if linked and linked.get_role() == r.LABEL:
                    label = linked.get_name() or ""
                    break
    else:
        label = node.get_name() or ""
    label = " ".join(clean(label).split())[:160]
    kind = clean(node.get_role_name() or "control").replace("-", " ")[:50]
    output = [label, kind]
    for flag, yes, no in (
        (s.CHECKABLE, "checked", "not checked"),
        (s.EXPANDABLE, "expanded", "collapsed"),
    ):
        if states.contains(flag):
            output.append(
                yes if states.contains(s.CHECKED if flag == s.CHECKABLE else s.EXPANDED) else no
            )
    for flag, label in (
        (s.PRESSED, "pressed"),
        (s.SELECTED, "selected"),
        (s.REQUIRED, "required"),
        (s.READ_ONLY, "read only"),
    ):
        if states.contains(flag):
            output.append(label)
    if not states.contains(s.ENABLED):
        output.append("disabled")
    return ", ".join(x for x in output if x) + "."


def focused(api, glib):
    root = api.get_desktop(0)
    if not root:
        return ""
    deadline = time.monotonic() + 2.0
    remaining = 1200

    def walk(node, depth):
        nonlocal remaining
        if not node or depth > 24 or remaining <= 0 or time.monotonic() >= deadline:
            return ""
        remaining -= 1
        try:
            states = node.get_state_set()
            if states.contains(api.StateType.DEFUNCT):
                return ""
            if depth == 2 and not states.contains(api.StateType.ACTIVE):
                return ""
            if depth >= 2 and states.contains(api.StateType.FOCUSED):
                return words_for(node, api)
            if depth > 2 and node.get_role() in (api.Role.PASSWORD_TEXT, api.Role.TERMINAL):
                return ""
            for i in range(min(remaining, node.get_child_count())):
                if time.monotonic() >= deadline:
                    break
                if text := walk(node.get_child_at_index(i), depth + 1):
                    return text
        except (glib.Error, AttributeError, RuntimeError):
            pass
        return ""

    return walk(root, 0)


def current():
    with desktop() as (api, glib):
        text = focused(api, glib)
        if not text:
            raise Problem(
                "No focused control was exposed. Try selah --screen, then Tab in an accessible application."
            )
        return text


def follow(options, voice):
    with (
        desktop() as (api, glib),
        Speaker(options.speed, options.volume, options.mute) as audio,
        Panel(options, voice.name, "Linux focus") as panel,
    ):
        inbox = queue.Queue(maxsize=1)
        ready = queue.Queue()
        halt = threading.Event()
        last = ""
        last_at = 0.0
        serial = 0
        scheduled = None
        when = 0.0
        current_clip = None
        paused = False
        if panel.fd is None and not options.quiet:
            print(
                "Selah is following Linux focus. Press Ctrl+C here to stop.", file=sys.stderr, flush=True
            )

        def capture(event, *_):
            nonlocal last, last_at, serial, scheduled, when
            try:
                if paused or (event.type.endswith(":focused") and not event.detail1):
                    return
                src = event.source
                if not src or not src.get_state_set().contains(api.StateType.FOCUSED):
                    return
                text = words_for(src, api)
                now = time.monotonic()
                if not text or (text == last and now - last_at < 0.28):
                    return
                last, last_at = text, now
                serial += 1
                scheduled = (serial, text)
                when = now + 0.065
            except (glib.Error, AttributeError, RuntimeError):
                pass

        def produce():
            while not halt.is_set():
                try:
                    n, text = inbox.get(timeout=0.1)
                except queue.Empty:
                    continue
                try:
                    for part in phrases(text):
                        if halt.is_set() or n != serial:
                            break
                        ready.put((n, voice.render(part)))
                except Exception as exc:
                    ready.put((n, exc))

        callback = api.EventListener.new(capture, None)
        registered = []
        worker = threading.Thread(target=produce, daemon=True)
        loop = glib.MainContext.default()
        try:
            for event in EVENTS:
                if callback.register(event):
                    registered.append(event)
            if EVENTS[0] not in registered:
                raise Problem(MISSING)
            worker.start()
            from collections import deque

            waiting = deque()
            active = 0
            while True:
                for _ in range(40):
                    if not loop.pending():
                        break
                    loop.iteration(False)
                if active != serial:
                    active = serial
                    current_clip = None
                    waiting.clear()
                    audio.stop()
                if scheduled and time.monotonic() >= when and not paused:
                    with contextlib.suppress(queue.Empty):
                        inbox.get_nowait()
                    inbox.put_nowait(scheduled)
                    scheduled = None
                while not ready.empty():
                    n, item = ready.get_nowait()
                    if n != serial:
                        continue
                    if isinstance(item, Exception):
                        raise item
                    waiting.append(item)
                ms = audio.position()
                if ms is None:
                    current_clip = None
                    if waiting:
                        current_clip = waiting.popleft()
                        audio.play(current_clip)
                        ms = -1
                if current_clip:
                    index = bisect.bisect_right(current_clip.times, ms) - 1
                    panel.paint(0, current_clip, index, False, max(ms, 0), "FOCUS")
                else:
                    panel.paint(
                        paused=paused,
                        status="Focus speech paused"
                        if paused
                        else "Following Linux focus · Tab between controls",
                    )
                for key in panel.keys(0.03):
                    if key in ("q", "\x04"):
                        return
                    if key in ("p", " "):
                        paused = not paused
                        serial += 1
                        scheduled = None
                        last = ""
                    if key == "r" and last and not paused:
                        serial += 1
                        scheduled = (serial, last)
                        when = time.monotonic()
                    if key in ("+", "-", "=", "0"):
                        options.speed = (
                            1
                            if key == "0"
                            else round(
                                min(2.5, max(0.5, options.speed + (-0.1 if key == "-" else 0.1))), 2
                            )
                        )
                        audio.set("speed", options.speed)
        except glib.Error as exc:
            raise Problem(MISSING) from exc
        finally:
            halt.set()
            if worker.is_alive():
                worker.join(0.1)
            for event in registered:
                with contextlib.suppress(glib.Error):
                    callback.deregister(event)
