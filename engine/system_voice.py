"""Offline eSpeak NG synthesis with per-word events from its public C API.

This engine runs on a single worker thread in a private process. Only plain
UTF-8 is accepted. SSML, audio URLs and phoneme instructions are disabled.
"""

import base64
import bisect
import ctypes as c
import io
import re
import wave
from array import array
from functools import lru_cache

from profiles import Notice


class Event(c.Structure):
    _fields_ = [
        ("kind", c.c_int),
        ("identifier", c.c_uint),
        ("position", c.c_int),
        ("length", c.c_int),
        ("ms", c.c_int),
        ("sample", c.c_int),
        ("user", c.c_void_p),
        # The final C union is eight bytes, including on 32-bit Linux.
        ("payload", c.c_char * 8),
    ]


Handler = c.CFUNCTYPE(c.c_int, c.POINTER(c.c_short), c.c_int, c.POINTER(Event))


@lru_cache(maxsize=1)
def library():
    try:
        lib = c.CDLL("libespeak-ng.so.1")
    except OSError as exc:
        raise Notice("Install eSpeak NG with its shared library to use the system voice.") from exc
    lib.espeak_Initialize.argtypes = [c.c_int, c.c_int, c.c_char_p, c.c_int]
    lib.espeak_SetVoiceByName.argtypes = [c.c_char_p]
    lib.espeak_SetSynthCallback.argtypes = [Handler]
    lib.espeak_SetSynthCallback.restype = None
    lib.espeak_Synth.argtypes = [
        c.c_char_p,
        c.c_size_t,
        c.c_uint,
        c.c_int,
        c.c_uint,
        c.c_uint,
        c.c_void_p,
        c.c_void_p,
    ]
    # AUDIO_OUTPUT_SYNCHRONOUS and espeakINITIALIZE_DONT_EXIT
    rate = lib.espeak_Initialize(2, 40, None, 0x8000)
    if not 8000 <= rate <= 48000 or lib.espeak_SetVoiceByName(b"en-us"):
        raise Notice("Check the eSpeak NG language data installation.")
    return lib, rate


def available():
    try:
        library()
    except (Notice, AttributeError):
        return False
    return True


def speak(words):
    lib, rate = library()
    parts, offsets = [], []
    cursor = 0
    for word in words:
        item = re.sub(r"[\x00-\x1f\x7f-\x9f\[\]<>]", " ", word).strip()
        if re.match(r"(?:https?://|www\.)", item, re.I):
            item = re.sub("^https?://", "", item, flags=re.I).split("/")[0].split("?")[0].split("#")[0]
        if len(item) > 65:
            item = "long identifier"
        item = re.sub(r"\d{15,}", "long number", item) or ","
        offsets.append(cursor)
        parts.append(item)
        cursor += len(item) + 1

    audio = bytearray()
    events = {}

    @Handler
    def collect(samples, count, batch):
        if samples and count > 0:
            audio.extend(c.string_at(samples, count * 2))
        if len(audio) > rate * 90:
            return 1
        if batch:
            i = 0
            while batch[i].kind:
                event = batch[i]
                if event.kind == 1 and event.position > 0:
                    index = bisect.bisect_right(offsets, event.position - 1) - 1
                    events.setdefault(index, max(event.ms, 0))
                i += 1
        return 0

    lib.espeak_SetSynthCallback(collect)
    buf = " ".join(parts).encode("utf-8")
    # POS_CHARACTER, espeakCHARS_UTF8 | espeakENDPAUSE.
    try:
        error = lib.espeak_Synth(buf, len(buf) + 1, 0, 1, 0, 0x1001, None, None)
    finally:
        lib.espeak_SetSynthCallback(Handler())
    if error or len(audio) > rate * 90 or not audio:
        raise Notice("The system voice could not read this phrase. Try a shorter passage.")
    duration = max(1, round(len(audio) * 500 / rate))
    times = []
    for i in range(len(words)):
        # Punctuation and unvoiced symbols inherit the last spoken position.
        prior = times[-1] if times else 0
        times.append(min(duration - 1, max(prior, events.get(i, prior))))
    return bytes(audio), rate, times


def wav_bytes(samples, rate):
    stream = io.BytesIO()
    with wave.open(stream, "wb") as out:
        out.setparams((1, 2, rate, 0, "NONE", ""))
        out.writeframes(samples)
    return stream.getvalue()


def web_clip(words):
    samples, rate, times = speak(words)
    duration = round(len(samples) * 500 / rate)
    # Stay within the browser's one MiB native messaging response limit.
    if len(samples) > 765_000:
        data = array("h", samples)
        step = (len(samples) + 764_999) // 765_000
        samples = array(
            "h", (sum(data[i : i + step]) // step for i in range(0, len(data), step))
        ).tobytes()
        rate = round(rate / step)
    return dict(
        audio=base64.b64encode(wav_bytes(samples, rate)).decode("ascii"),
        mime="audio/wav",
        times=times,
        ms=duration,
    )
