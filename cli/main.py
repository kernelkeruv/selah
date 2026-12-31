"""Selah · an open-source screen reader for Linux terminals and the browser."""

from __future__ import annotations

import argparse
import contextlib
import os
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import documents
from audio import Speaker
from backend import PROJECT, Problem, Voice, title
from terminal import ACCENT, GOLD, PALETTE, RESET, SOFT, interactive, listen, safe

VERSION = "1.0.0"
SAMPLE = "With every pause, we make a little room to listen. Follow the colour as it moves from one word to the next."


def speed(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        number = 0
    if not 0.5 <= number <= 2.5:
        raise argparse.ArgumentTypeError("Choose a speed from 0.5 to 2.5.")
    return number


def parser():
    p = argparse.ArgumentParser(
        prog="selah",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""Examples
  selah                             Open the interactive reader
  selah 'A little room to listen.'  Read a phrase
  selah notes.md                    Read a local file
  printf 'Read this.\\n' | selah      Read streaming input
  selah --screen                    Speak controls as focus moves
  selah --voice personal --demo     Try an optional personal voice

During playback use Space to pause, arrows to move by word, [ and ] for a
phrase, + or - for speed, C for colour and Q to stop. Try selah --voices.""",
    )
    p.add_argument("text", nargs="*", help="Words, a file path, or - for standard input")
    p.add_argument("--version", action="version", version="Selah " + VERSION)
    source = p.add_mutually_exclusive_group()
    source.add_argument("-f", "--file", metavar="PATH", help="Text, Markdown, HTML, PDF, EPUB or DOCX")
    source.add_argument("--clipboard", action="store_true", help="Read the clipboard once")
    source.add_argument(
        "--selection", "--primary", action="store_true", help="Read Linux primary selection once"
    )
    source.add_argument(
        "--where", action="store_true", help="Show the local source, installer and extension paths"
    )
    source.add_argument("--extension", action="store_true", help="Print the exact Load unpacked folder")
    source.add_argument(
        "--guide", action="store_true", help="Open the local setup guide in your default browser"
    )
    source.add_argument("--demo", action="store_true", help="Try the selected voice and controls")
    source.add_argument(
        "--screen", action="store_true", help="Follow Linux accessibility focus until stopped"
    )
    source.add_argument("--focus", action="store_true", help="Announce the focused Linux control once")
    source.add_argument(
        "--json", "--replies", action="store_true", help="Read assistant text from a JSONL or SSE pipe"
    )
    source.add_argument("--voices", action="store_true", help="List local voices")
    source.add_argument(
        "--studio", action="store_true", help="Record and train a separate personal voice"
    )
    source.add_argument(
        "--training-status", action="store_true", help="Show the terminal voice training status"
    )
    source.add_argument(
        "--check", action="store_true", help="Test local speech and verify timings without making sound"
    )
    p.add_argument("-v", "--voice", help="study, system, neutral, personal or a name from --voices")
    p.add_argument("-s", "--speed", "--rate", type=speed, default=1.0, help="Playback speed, 0.5 to 2.5")
    p.add_argument("--volume", type=int, default=90, metavar="LEVEL", help="Playback level, 0 to 100")
    p.add_argument("--color", "--colour", choices=PALETTE, default="honey", help="Word highlight")
    p.add_argument("--no-color", action="store_true", help="Use monochrome reverse video")
    p.add_argument("-q", "--quiet", action="store_true", help="Play without the interactive player")
    p.add_argument(
        "--mute", action="store_true", help="Follow playback silently with the same audio clock"
    )
    p.add_argument("--code", action="store_true", help="Include fenced and HTML code")
    p.add_argument(
        "-o", "--output", metavar="NEW.wav", help="Write a new full-quality WAV instead of playing"
    )
    return p


def voices(voice):
    print("Selah · local voices")
    for name, origin in voice.status["voices"].items():
        extra = " · default" if name == voice.status["default"] else ""
        if name == "personal" and origin != "personal":
            extra += " · " + origin
        label = title(name)
        if name.startswith("browser-"):
            label = "Browser-trained voice"
        if name.startswith("imported-"):
            label = "Existing personal voice (read only)"
        print(f"  {name:<21}{label}{extra}")
    print("Run selah --studio to manage your terminal voice.")


def check(voice):
    clip = voice.render("The light follows every word.".split())
    if not any(clip.pcm) or len(set(clip.times)) < 2:
        raise Problem("No timed speech produced.")
    print(f"Selah {VERSION} · {title(voice.name)} · {clip.rate:,} Hz · {len(clip.times)} timed words")
    with Speaker(muted=True) as audio:
        import time

        audio.play(clip)
        deadline = time.monotonic() + 8
        while True:
            ms = audio.position()
            if ms is None or time.monotonic() > deadline:
                raise Problem("The silent playback check did not start.")
            if ms > 10:
                break
            time.sleep(0.02)
    print(
        "Audio clock ready · personal training "
        + ("available" if voice.status["trainer"] else "optional")
    )
    print("Start with selah --demo or pipe text to selah.")


def write_wav(voice, phrases, dest):
    target = Path(dest).expanduser()
    if target.suffix.lower() != ".wav":
        raise Problem("Use a new filename ending in .wav.")
    if target.exists() or target.is_symlink():
        raise Problem("That file already exists. Choose a new WAV name.")
    count = 0
    written = 0
    with tempfile.NamedTemporaryFile(dir=target.parent, prefix=".selah-") as temp:
        stream = wave.open(temp, "wb")
        try:
            for phrase in phrases:
                sound = voice.render(phrase)
                if not count:
                    stream.setparams((1, 2, sound.rate, 0, "NONE", ""))
                count += len(phrase)
                written += len(sound.pcm)
                if written >= 4_294_000_000:
                    raise Problem("The WAV is too large. Use a shorter section.")
                stream.writeframesraw(sound.pcm)
        finally:
            if not count:
                stream.setparams((1, 2, 22050, 0, "NONE", ""))
            stream.close()
        if not count:
            raise Problem("No readable words found.")
        temp.flush()
        os.fsync(temp.fileno())
        os.link(temp.name, target)
    print(f"Saved {count} words to {safe(str(target))}", file=sys.stderr)


def read_source(opt):
    if opt.focus:
        from screen import current

        return documents.phrases(current()), "Focus"
    if opt.demo:
        return documents.phrases(SAMPLE), "Preview"
    if opt.clipboard or opt.selection:
        return documents.phrases(
            documents.clipboard(opt.selection), opt.code
        ), "Selection" if opt.selection else "Clipboard"
    text = opt.text
    path = opt.file
    if not path and len(text) == 1 and len(text[0]) < 1000 and "\n" not in text[0]:
        with contextlib.suppress(OSError, RuntimeError):
            if Path(text[0]).expanduser().is_file():
                path = text[0]
    if path and path != "-":
        return documents.phrases(documents.document(path, opt.code), opt.code), "Document"
    if not text or text == ["-"]:
        return documents.stream(sys.stdin.fileno(), opt.json, opt.code), "Stream"
    return documents.phrases(" ".join(text), opt.code), "Text"


def interactive_reader(opt, voice):
    import readline

    # Readline's in-memory history is private to this invocation and never written.
    readline.set_auto_history(False)
    readline.parse_and_bind("set enable-bracketed-paste on")
    colour = interactive() and "NO_COLOR" not in os.environ and not opt.no_color

    def styled(value, shade):
        return shade + value + RESET if colour else value

    print(styled("\n  ✦   S E L A H    /    Screen reader", ACCENT))
    print("  " + title(voice.name) + f"   ·   {opt.speed:g}×   ·   {opt.color}")
    print(styled("  Type or paste text, then press Enter. Try /demo or /help.\n", SOFT))
    help_text = """
  /demo             Hear a short reading
  /file PATH        Open a local document
  /clip    /select  Read clipboard or primary selection once
  /screen           Speak Linux focus changes until stopped
  /voices           List installed voices
  /voice NAME       Switch for this session
  /speed 1.2        Set playback speed
  /color mint       Set the spoken word colour
  /studio           Record, review or train your own voice
  /quit             Leave Selah

  During reading use Space to pause, arrows for words, [ ] for phrases,
  + and - for speed, C for colour, R to replay, Q to return here.
  Enter // to read text that begins with a slash.
"""
    while True:
        try:
            value = input("  › ").strip()
        except (KeyboardInterrupt, EOFError):
            print()
            return
        if not value:
            continue
        try:
            cmd, _, args = value.partition(" ")
            args = args.strip()
            if value in ("/quit", "/exit", "/q"):
                return
            if value == "/help" or value == "?":
                print(help_text)
                continue
            if value == "/voices":
                voices(voice)
                continue
            if value == "/screen":
                from screen import follow

                follow(opt, voice)
                continue
            if value == "/studio":
                from studio import menu

                menu(opt, voice)
                continue
            if cmd == "/speed":
                opt.speed = speed(args)
                print(f"  {opt.speed:g}×")
                continue
            if cmd in ("/color", "/colour"):
                if args not in PALETTE:
                    raise Problem("Choose " + ", ".join(PALETTE) + ".")
                opt.color = args
                print("  " + args)
                continue
            if cmd == "/voice":
                prior = voice.name
                try:
                    voice.pick(args or None)
                except Problem:
                    voice.name = prior
                    raise
                print("  " + title(voice.name))
                continue
            if value == "/demo":
                text = SAMPLE
            elif value in ("/clip", "/select"):
                text = documents.clipboard(value == "/select")
            elif cmd == "/file":
                text = documents.document(args.strip("'\""), opt.code)
            elif value.startswith("//"):
                text = value[1:]
            elif value.startswith("/"):
                raise Problem("Use /help for commands or /file PATH to open a file.")
            else:
                text = value
            listen(opt, voice, documents.phrases(text, opt.code), "Reader")
        except (Problem, argparse.ArgumentTypeError) as error:
            print(styled("  " + safe(str(error)), GOLD), file=sys.stderr)
        except KeyboardInterrupt:
            print()


def locate(opt):
    location = PROJECT / "source-location"
    base = Path(os.fsdecode(location.read_bytes())) if location.is_file() else PROJECT
    if not base.is_absolute() or not (base / "extension/manifest.json").is_file():
        raise Problem(
            "Project folder moved. In the full Selah folder, run python3 scripts/install.py again."
        )
    guide = base / "START-HERE.html"
    if opt.extension:
        print(safe(str(base / "extension")))
    elif opt.guide:
        if not guide.is_file():
            raise Problem("Keep START-HERE.html in your extracted Selah directory.")
        print(safe(str(guide)))
        if not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY"):
            return
        if subprocess.call(
            ["xdg-open", guide.as_uri()], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
        ):
            raise Problem("Open the guide from the path above in a browser.")
    else:
        for label, path in [
            ("Project", base),
            ("Installer", base / "scripts/install.py"),
            ("Load unpacked", base / "extension"),
            ("Guide", guide),
        ]:
            print(f"{label:<16}{safe(str(path))}")


def main(argv=None):
    os.umask(0o077)
    p = parser()
    opt = p.parse_args(argv)
    if not 0 <= opt.volume <= 100:
        p.error("Choose a volume from 0 to 100.")
    if opt.where or opt.extension or opt.guide:
        if opt.text or opt.output:
            p.error("Use a setup command on its own.")
        return locate(opt)
    settings = opt.voices or opt.studio or opt.check or opt.screen or opt.training_status
    source = opt.demo or opt.clipboard or opt.selection or opt.file or opt.focus or opt.json
    if (source or settings) and opt.text:
        p.error("Choose one source per reading.")
    if settings and opt.output:
        p.error("Choose a text source for --output.")
    if opt.output and (opt.speed != 1 or opt.mute or opt.volume != 90):
        p.error("Speed, mute and volume apply to playback. WAV export uses the original voice.")
    if opt.json and sys.stdin.isatty():
        p.error("Pipe assistant events to selah --json.")
    with Voice(opt.voice) as voice:
        if opt.voices:
            return voices(voice)
        if opt.check:
            return check(voice)
        if opt.studio or opt.training_status:
            from studio import menu, status

            return status(voice) if opt.training_status else menu(opt, voice)
        if opt.screen:
            from screen import follow

            return follow(opt, voice)
        if sys.stdin.isatty() and not source and not opt.text and not opt.output:
            return interactive_reader(opt, voice)
        phrases, label = read_source(opt)
        if opt.output:
            return write_wav(voice, phrases, opt.output)
        listen(opt, voice, phrases, label)


if __name__ == "__main__":
    try:
        main()
    except (Problem, OSError) as exc:
        print("selah · " + safe(str(exc)), file=sys.stderr)
        sys.exit(1)
    except KeyboardInterrupt:
        sys.exit(130)
