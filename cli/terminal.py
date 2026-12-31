"""TTY controller. Read controls from the foreground terminal, including with piped input."""

from __future__ import annotations

import bisect
import contextlib
import os
import queue
import re
import select
import sys
import termios
import threading
import time
import tty
import unicodedata

from audio import Speaker
from backend import Problem, title

try:
    from wcwidth import wcswidth as measure
except ImportError:

    def measure(value):
        return sum(
            0 if unicodedata.combining(c) else 2 if unicodedata.east_asian_width(c) in "WF" else 1
            for c in value
        )


PALETTE = {
    "honey": (229, 235),
    "mint": (121, 234),
    "blue": (117, 234),
    "rose": (217, 234),
    "lavender": (183, 234),
    "teal": (23, 231),
}
RESET = "\033[0m"
ESC = "\033["
SOFT = ESC + "38;5;146m"
ACCENT = ESC + "38;5;183m"
GOLD = ESC + "38;5;222m"
BRIGHT = ESC + "1;38;5;255m"
NEXT = "→"
PREV = "←"


def interactive():
    return sys.stderr.isatty() and os.environ.get("TERM", "") not in ("dumb", "")


def safe(value):
    """Do not render control sequences supplied by documents, titles or shell arguments."""
    return "".join(ch for ch in value if ch.isprintable())


def clip_line(value, limit):
    value = safe(value)
    if measure(value) <= limit:
        return value
    while value and measure(value) > limit - 1:
        value = value[:-1]
    return value + "…" if limit else ""


def word_rows(words, width):
    """Retain original indices for mouse selection and long wrapped words."""
    rows = [[]]
    used = 0
    for index, word in enumerate(words):
        text = safe(word)
        size = measure(text)
        if rows[-1] and used + 1 + size > width:
            rows.append([])
            used = 0
        if size > width:
            start = 0
            for i in range(len(text)):
                if measure(text[start : i + 1]) > width:
                    rows[-1].append((index, text[start:i]))
                    rows.append([])
                    start = i
            text = text[start:]
            size = measure(text)
        if rows[-1]:
            used += 1
        rows[-1].append((index, text))
        used += size
    return rows


class Panel:
    def __init__(self, options, voice, source):
        self.options = options
        self.fd = None
        self.voice = title(voice)
        self.source = source
        self.colour = not options.no_color and "NO_COLOR" not in os.environ
        self.intervals = []
        self.last = None
        self.pending = b""
        self.last_key = 0

    def write(self, text):
        os.write(self.fd, text.encode("utf8", "replace"))

    def __enter__(self):
        if self.options.quiet or not interactive():
            return self
        try:
            fd = os.open("/dev/tty", os.O_RDWR | os.O_NOCTTY | os.O_CLOEXEC)
        except OSError:
            return self
        if os.tcgetpgrp(fd) != os.getpgrp():
            os.close(fd)
            return self
        self.fd = fd
        self.origin = termios.tcgetattr(fd)
        try:
            tty.setcbreak(fd, termios.TCSANOW)
            attrs = termios.tcgetattr(fd)
            attrs[6][termios.VSUSP] = b"\0"
            termios.tcsetattr(fd, termios.TCSANOW, attrs)
            self.write("\033[?1049h\033[?25l\033[?1000h\033[?1006h\033[?2004h\033[2J")
        except BaseException:
            self.__exit__()
            raise
        return self

    def __exit__(self, *_):
        if self.fd is None:
            return
        with contextlib.suppress(OSError):
            self.write("\033[0m\033[?2004l\033[?1006l\033[?1000l\033[?25h\033[?1049l")
        with contextlib.suppress(OSError, termios.error):
            termios.tcsetattr(self.fd, termios.TCSANOW, self.origin)
        os.close(self.fd)
        self.fd = None

    def keys(self, timeout):
        if self.fd is None:
            time.sleep(timeout)
            return []
        if select.select([self.fd], [], [], timeout)[0]:
            data = os.read(self.fd, 4096)
            if not data:
                return ["q"]
            self.pending += data
            self.last_key = time.monotonic()
        if not self.pending:
            return []
        keys = []
        while self.pending:
            if self.pending.startswith(b"\033[200~"):
                if b"\033[201~" not in self.pending:
                    if len(self.pending) > 1_000_000:
                        self.pending = b"\033[200~" + self.pending[-5:]
                    break
                # Ignore bracketed paste in the player rather than treating pasted text as commands.
                self.pending = self.pending.split(b"\033[201~", 1)[1]
                continue
            if self.pending[0] != 27:
                keys.append(chr(self.pending[0]).lower())
                self.pending = self.pending[1:]
                continue
            seq = re.match(rb"\x1b\[[0-?]*[ -/]*[@-~]", self.pending)
            if not seq:
                if time.monotonic() - self.last_key < 0.045:
                    break
                self.pending = b""
                keys.append("q")
                break
            code = seq[0]
            self.pending = self.pending[len(code) :]
            if click := re.fullmatch(rb"\x1b\[<0;(\d+);(\d+)M", code):
                x, y = map(int, click.groups())
                for row, left, right, target in self.intervals:
                    if y == row and left <= x < right:
                        keys.append(target)
                        break
            elif code in (b"\033[D", b"\033[C", b"\033[A", b"\033[B", b"\033[H", b"\033[F"):
                keys.append(
                    {b"D": PREV, b"C": NEXT, b"A": "+", b"B": "-", b"H": "r", b"F": "n"}[code[-1:]]
                )
        return keys

    def paint(self, block=0, clip=None, index=-1, paused=False, position=0, status="", force=False):
        if self.fd is None:
            return
        size = os.get_terminal_size(self.fd)
        cols, lines = max(1, size.columns - 1), max(1, size.lines)
        width = min(cols, 88)
        left = max(1, (cols - width) // 2 + 1)
        key = (
            size,
            block,
            id(clip),
            index,
            paused,
            int(position // 200),
            status,
            self.options.color,
            self.options.speed,
        )
        if key == self.last and not force:
            return
        self.last = key
        parts = []
        plain = RESET + ("\033[48;5;235m" if self.colour else "")

        def ink(text, shade):
            return shade + text + plain if self.colour else text

        def at(y, text):
            if 1 <= y <= lines:
                parts.extend((f"\033[{y};{left}H", text, "\033[K"))

        def row(y, text, shade=SOFT):
            at(y, ink(clip_line(text, width), shade))

        self.intervals = []
        speed = f"{self.options.speed:g}×"
        tag = "PAUSED" if paused else status or ("READING" if clip else "PREPARING")
        if self.options.mute:
            tag += " · SILENT"
        if self.colour:
            parts.append("\033[48;5;235m")
        parts.append("\033[H\033[2J")
        if lines >= 9:
            row(2, "✦  S E L A H    /    " + self.voice + "     " + speed + "    " + tag, ACCENT)
            row(3, "─" * width)
        else:
            row(1, "Selah  " + tag + "  " + speed, ACCENT)
        available = max(1, lines - (9 if lines >= 9 else 3))
        if clip:
            rows = word_rows(clip.words, width)
            current = next((i for i, line in enumerate(rows) if any(k == index for k, _ in line)), 0)
            offset = max(0, min(current - available // 2, len(rows) - available))
            show = rows[offset : offset + available]
            first = (4 if lines >= 9 else 2) + max(0, (available - len(show)) // 2)
            bg, fg = PALETTE[self.options.color]
            for i, line in enumerate(show):
                pieces = []
                x = left
                for k, word in line:
                    if pieces:
                        pieces.append(" ")
                        x += 1
                    length = measure(word)
                    self.intervals.append((first + i, x, x + length, k))
                    if k == index:
                        active = f"\033[1;48;5;{bg};38;5;{fg}m" if self.colour else "\033[7m"
                        part = active + word + plain
                    else:
                        part = ink(word, SOFT if k < index else BRIGHT)
                    pieces.append(part)
                    x += length
                at(first + i, "".join(pieces))
            if lines >= 9:
                detail = f"Phrase {block + 1}   ·   Word {max(index + 1, 1)}/{len(clip.words)}   ·   {self.source}"
                row(lines - 4, detail)
                progress = max(0, min(width, round(width * position / (clip.duration * 1000))))
                at(lines - 3, ink("━" * progress, GOLD) + ink("─" * (width - progress), SOFT))
        elif lines >= 5:
            row(max(4, lines // 2), status or "Getting the next phrase ready…", BRIGHT)
        if self.source == "Linux focus":
            if lines >= 3:
                row(lines, "Q  stop     Space  pause    R  repeat    + −  speed", ACCENT)
        else:
            if lines >= 6:
                row(
                    lines - 1,
                    "Space  pause     ← →  word     [ ]  phrase     + −  speed     C  colour     Q  stop",
                    ACCENT,
                )
            if lines >= 3:
                row(
                    lines,
                    "Q  stop    Space  pause    ← →  word"
                    if width < 58
                    else "Click a word to jump.  R  replay    0  normal speed    Esc  stop",
                    SOFT,
                )
        parts.append(RESET)
        self.write("".join(parts))


class Buffer:
    """Keep the next phrase ready while preserving bounded memory and pipe backpressure."""

    def __init__(self, voice, source):
        self.done = threading.Event()
        self.next = queue.Queue(maxsize=2)
        self.voice = voice
        self.source = source
        self.thread = threading.Thread(target=self.produce, name="selah-speech", daemon=True)

    def push(self, item):
        while not self.done.is_set():
            try:
                self.next.put(item, timeout=0.2)
                return True
            except queue.Full:
                pass
        return False

    def produce(self):
        try:
            for words in self.source:
                if self.done.is_set() or not self.push(self.voice.render(words)):
                    return
            self.push(None)
        except Exception as exc:
            self.push(exc)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *_):
        self.done.set()
        self.thread.join(0.08)


def listen(options, voice, source, label):
    with (
        Panel(options, voice.name, label) as panel,
        Buffer(voice, source) as buffer,
        Speaker(options.speed, options.volume, options.mute) as audio,
    ):
        history = []
        cursor = 0
        past = 0
        paused = False
        while True:
            while cursor >= len(history):
                try:
                    item = buffer.next.get_nowait()
                except queue.Empty:
                    panel.paint(
                        status="Waiting for text…"
                        if label == "Stream" and not history
                        else "Preparing the next phrase…"
                    )
                    keys = panel.keys(0.04)
                    if "q" in keys:
                        return False
                    if " " in keys:
                        paused = not paused
                    if history and "[" in keys:
                        cursor -= 1
                        break
                    continue
                if isinstance(item, Exception):
                    raise item
                if item is None:
                    if not history:
                        raise Problem("No readable words found.")
                    return True
                history.append(item)
                if len(history) > 12:
                    history.pop(0)
                    cursor -= 1
                    past += 1
            clip = history[cursor]
            audio.play(clip, paused)
            target = None
            index = -1
            while True:
                ms = audio.position()
                if ms is None:
                    cursor += 1
                    break
                if target is not None and audio.loaded:
                    audio.seek(clip.times[target])
                    ms = clip.times[target]
                    target = None
                index = bisect.bisect_right(clip.times, ms) - 1
                panel.paint(past + cursor, clip, index, paused, max(ms, 0))
                step = None
                for key in panel.keys(0.025):
                    if key in ("q", "\x04"):
                        return False
                    if key in (" ", "p"):
                        paused = not paused
                        audio.set("pause", "yes" if paused else "no")
                    elif key in ("+", "=", "-", "0"):
                        options.speed = (
                            1.0
                            if key == "0"
                            else max(
                                0.5, min(2.5, round(options.speed + (-0.1 if key == "-" else 0.1), 2))
                            )
                        )
                        audio.set("speed", options.speed)
                    elif key == "c":
                        names = list(PALETTE)
                        options.color = names[(names.index(options.color) + 1) % len(names)]
                    elif key == "r":
                        target = 0
                    elif key == PREV:
                        target = max((target if target is not None else index) - 1, 0)
                    elif key == NEXT:
                        target = min(
                            max(0, (target if target is not None else index) + 1), len(clip.words) - 1
                        )
                    elif isinstance(key, int) and key < len(clip.words):
                        target = key
                    elif key in ("[", "b"):
                        step = max(0, cursor - 1)
                    elif key in ("]", "n"):
                        step = cursor + 1
                if step is not None:
                    audio.stop()
                    cursor = step
                    break
