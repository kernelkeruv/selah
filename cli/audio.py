"""Local playback. Keep PCM in anonymous RAM files and follow libmpv's audio clock."""

import ctypes as c
import io
import locale
import os
import time
import wave

from backend import Problem


class Event(c.Structure):
    _fields_ = [("kind", c.c_int), ("error", c.c_int), ("cookie", c.c_uint64), ("payload", c.c_void_p)]


class Ending(c.Structure):
    _fields_ = [("reason", c.c_int), ("error", c.c_int)]


def library():
    try:
        lib = c.CDLL("libmpv.so.2")
    except OSError as exc:
        raise Problem("Install libmpv.so.2 for playback or use --output to save a WAV.") from exc

    def api(name, result, *args):
        fn = getattr(lib, "mpv_" + name)
        fn.argtypes = list(args)
        fn.restype = result

    ptr = c.c_void_p
    string = c.c_char_p
    api("create", ptr)
    api("initialize", c.c_int, ptr)
    api("set_option_string", c.c_int, ptr, string, string)
    api("get_property", c.c_int, ptr, string, c.c_int, ptr)
    api("set_property_string", c.c_int, ptr, string, string)
    api("command", c.c_int, ptr, c.POINTER(string))
    api("wait_event", c.POINTER(Event), ptr, c.c_double)
    api("terminate_destroy", None, ptr)
    return lib


def wav(clip):
    raw = io.BytesIO()
    with wave.open(raw, "wb") as stream:
        stream.setparams((1, 2, clip.rate, 0, "NONE", ""))
        stream.writeframes(clip.pcm)
    return raw.getvalue()


class Speaker:
    def __init__(self, speed=1.0, volume=90, muted=False):
        locale.setlocale(locale.LC_NUMERIC, "C")
        self.lib = library()
        self.handle = self.lib.mpv_create()
        if not self.handle:
            raise Problem("Could not initialize libmpv.")
        self.playing = False
        self.loaded = False
        self.fd = None
        try:
            opts = {
                "config": "no",
                "load-scripts": "no",
                "idle": "yes",
                "terminal": "no",
                "video": "no",
                "audio-display": "no",
                "speed": str(speed),
                "volume": str(volume),
                "audio-pitch-correction": "yes",
                "gapless-audio": "no",
                "audio-client-name": "Selah",
                "input-default-bindings": "no",
                "input-vo-keyboard": "no",
                "resume-playback": "no",
                "save-position-on-quit": "no",
                "demuxer-lavf-format": "wav",
            }
            if muted:
                opts["ao"] = "null"
            for k, v in opts.items():
                if self.lib.mpv_set_option_string(self.handle, k.encode(), v.encode()) < 0:
                    raise Problem("The installed libmpv lacks the " + k + " option.")
            if self.lib.mpv_initialize(self.handle) < 0:
                raise Problem("Cannot start the Selah audio player.")
        except BaseException:
            self.close()
            raise

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

    def close(self):
        if self.handle:
            self.lib.mpv_terminate_destroy(self.handle)
            self.handle = None
        self._release()

    def _release(self):
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None

    def set(self, prop, value):
        if self.lib.mpv_set_property_string(self.handle, prop.encode(), str(value).encode()) < 0:
            raise Problem("Cannot adjust " + prop + ".")

    def command(self, *args):
        data = (c.c_char_p * (len(args) + 1))(*(s.encode() for s in args), None)
        if self.lib.mpv_command(self.handle, data) < 0:
            raise Problem("Audio command failed. Check libmpv and the output device.")

    def play(self, clip, paused=False):
        self.stop()
        self.fd = os.memfd_create("selah", os.MFD_CLOEXEC)
        with os.fdopen(self.fd, "wb", closefd=False) as out:
            out.write(wav(clip))
            out.seek(0)
        self.set("pause", "yes" if paused else "no")
        self.command("loadfile", "fd://" + str(self.fd), "replace")
        self.since = time.monotonic()
        self.loaded = False
        self.playing = True

    def stop(self):
        if self.playing:
            self.command("stop")
            end = time.monotonic() + 2
            while time.monotonic() < end:
                event = self.lib.mpv_wait_event(self.handle, 0.05).contents
                if event.kind == 7:
                    break
            self.playing = False
            self.loaded = False
        self._release()
        while self.lib.mpv_wait_event(self.handle, 0).contents.kind:
            pass

    def seek(self, ms):
        if self.loaded:
            self.command("seek", str(max(0, ms) / 1000), "absolute+exact")

    def position(self):
        if not self.playing:
            return None
        while True:
            event = self.lib.mpv_wait_event(self.handle, 0).contents
            if not event.kind:
                break
            if event.kind == 8:
                self.loaded = True
            if event.kind == 7:
                failed = event.payload and c.cast(event.payload, c.POINTER(Ending)).contents.reason == 4
                self.playing = False
                self.loaded = False
                self._release()
                if failed:
                    raise Problem("Audio playback failed. Check your sound output or try --output.")
                return None
        if not self.loaded:
            if time.monotonic() - self.since > 10:
                raise Problem("Audio output timed out.")
            return -1
        seconds = c.c_double()
        if self.lib.mpv_get_property(self.handle, b"time-pos", 5, c.byref(seconds)) < 0:
            return -1
        return max(0, round(1000 * seconds.value))
