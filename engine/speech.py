"""Local Piper narration with word alignment and no audio cache."""

import base64
import io
import json
import os
import re
import unicodedata
from functools import lru_cache

import numpy as np
import soundfile as sf
from profiles import ROOT
from pronunciation import spoken_words
from prosody import ending, phone_input, phrases
from speech_level import RATE, balance


@lru_cache(maxsize=1)
def load_model(path):
    import onnx
    import onnxruntime as ort
    from piper_tts import PiperVoice
    from piper_tts.config import PiperConfig
    from piper_tts.patch_voice_with_alignment import add_alignment_output

    model = onnx.load(path)
    add_alignment_output(model)
    options = ort.SessionOptions()
    options.intra_op_num_threads = int(os.environ.get("SELAH_SPEECH_THREADS", "2"))
    options.inter_op_num_threads = 1
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    session = ort.InferenceSession(
        model.SerializeToString(), sess_options=options, providers=["CPUExecutionProvider"]
    )
    config = PiperConfig.from_dict(json.loads((ROOT / "base/voice.onnx.json").read_text()))
    return PiperVoice(config=config, session=session)


def phrasing(mark, size, length_ratio):
    """Keep the same voice and allow more inflection on questions and contrasts."""
    from piper_tts import SynthesisConfig

    question = mark in ("?", "!")
    length = 1.17 + max(0, 22 - size) * 0.005
    return SynthesisConfig(
        noise_scale=0.64 if question else 0.59, noise_w_scale=0.38, length_scale=length * length_ratio
    )


def release_pause(samples, mark, size):
    """Top up the natural tail, accounting for silence already in the waveform."""
    goal = {".": 920, "?": 915, "!": 720, ":": 540, ";": 585, ",": 410}.get(mark, 120)
    if mark:
        goal += max(-150, min(155, (size - 11) * 15))
    frame = RATE // 100
    n = len(samples) // frame
    if not n:
        return 0
    power = np.mean(samples[-n * frame :].reshape(n, frame) ** 2, axis=1)
    voiced = np.flatnonzero(power > power.max() * 0.0005)
    tail = frame * (n - 1 - voiced[-1]) if len(voiced) else len(samples)
    return max(0, round(goal * RATE / 1000) - tail)


def inflect(samples, mark, words, register):
    """Widen the model's own pitch movement without changing its speaking clock."""
    import parselmouth as pm
    from parselmouth.praat import call

    if len(samples) < RATE // 4 or not np.any(samples):
        return samples
    try:
        sound = pm.Sound(samples, sampling_frequency=RATE)
        speech = call(sound, "To Manipulation", 0.01, 65 if register else 68, 420 if register else 275)
        pitch = call(speech, "Extract pitch tier")
        points = call(pitch, "Get number of points")
        if points < 10:
            return samples
        center = call(pitch, "Get mean (points)", 0.0, 0.0)
        # Limit the change to the local contour so that interjections, breaths
        # and already emphatic syllables are not pitched up wholesale.
        shift = f"min(1.25, max(-0.85, 0.28*12*ln(self/{center})/ln(2)))"
        if register and center > 0:
            # Shift the centre without flattening the contour or stretching the
            # signal. The study voice never goes through this correction.
            semitones = float(np.clip(9 * np.log2(register / center), -4.5, 4.5))
            shift += f" + ({semitones})"
        if mark == "?":
            # Preserve falling wh-questions. Open up the last voiced syllable
            # of yes/no questions, even when they follow quoted dialogue.
            lead = words[0]
            for left, right in zip(words, words[1:]):
                if ending(left) in (":", ","):
                    lead = right
            if lead.strip('“”"‘’(').lower() in (
                "is",
                "are",
                "am",
                "was",
                "were",
                "do",
                "does",
                "did",
                "can",
                "could",
                "will",
                "would",
                "shall",
                "should",
                "has",
                "have",
                "had",
                "may",
                "must",
            ):
                end = call(pitch, "Get time from index", points)
                shift += f" + 1.6*exp(-((x-{end})/0.22)^2)"
        call(pitch, "Formula", f"self * 2^(({shift})/12)")
        call([pitch, speech], "Replace pitch tier")
        adjusted = call(speech, "Get resynthesis (overlap-add)").values[0]
        if len(adjusted) == len(samples) and np.isfinite(adjusted).all():
            return adjusted.astype(np.float32)
    except pm.PraatError:
        # Very short or unvoiced fragments may have no usable pitch track.
        pass
    return samples


def style_for(path):
    from profiles import DATA, read

    if path.is_relative_to(DATA / "profiles"):
        for data in read(path.parent / "models.json", []):
            if data["id"] == path.stem:
                return data.get("style", {})
    return {}


def synthesize(words, path, style=None):
    """Generate natural phrases, preserving each word's position on the final clock."""
    voice = load_model(path)
    if style is None:
        style = style_for(path)
    spoken = spoken_words(words)
    audio, times = [], []
    count = 0
    for a, b in phrases(words):
        ids, starts = phone_input(voice, spoken[a:b])
        mark = ending(words[b - 1])
        if len(ids) <= 3:
            samples = np.zeros(2205, dtype=np.float32)
            aligned = np.zeros(len(ids), dtype=np.int64)
        else:
            samples, aligned = voice.phoneme_ids_to_audio(
                ids, phrasing(mark, b - a, style.get("length", 1)), include_alignments=True
            )
            if aligned is None or len(aligned) != len(ids) or not np.isfinite(samples).all():
                raise ValueError("Missing voice alignment")
        pos = np.cumsum(np.r_[0, aligned])
        times.extend(round(1000 * (count + int(pos[j])) / RATE) for j in starts)
        samples = inflect(samples, mark, words[a:b], style.get("register", 0))
        pause = release_pause(samples, mark, b - a)
        fade = np.linspace(0, 1, min(110, len(samples) // 2), dtype=np.float32)
        samples[: len(fade)] *= fade
        samples[-len(fade) :] *= fade[::-1]
        audio.extend((samples, np.zeros(pause, dtype=np.float32)))
        count += len(samples) + pause
    return balance(np.concatenate(audio), [times[a] for a, b in phrases(words)]), times


def pack(samples, times, compression=0.62):
    buf = io.BytesIO()
    sf.write(buf, samples, RATE, format="MP3", compression_level=compression)
    return dict(
        audio=base64.b64encode(buf.getvalue()).decode("ascii"),
        times=times,
        ms=round(len(samples) * 1000 / RATE),
    )


SCRIPTURE = re.compile(
    r"\b(?:Genesis|Exodus|Leviticus|Numbers|Deuteronomy|Joshua|Judges|Ruth|Samuel|Kings|"
    r"Chronicles|Ezra|Nehemiah|Esther|Job|Psalms?|Proverbs|Ecclesiastes|Solomon|Isaiah|"
    r"Jeremiah|Lamentations|Ezekiel|Daniel|Hosea|Joel|Amos|Obadiah|Jonah|Micah|Nahum|"
    r"Habakkuk|Zephaniah|Haggai|Zechariah|Malachi|Matthew|Mark|Luke|John|Acts|Romans|"
    r"Corinthians|Galatians|Ephesians|Philippians|Colossians|Thessalonians|Timothy|Titus|"
    r"Philemon|Hebrews|James|Peter|Jude|Revelation)\.?$",
    re.I,
)
WEB = {
    "gpt": "G P T",
    "chatgpt": "Chat G P T",
    "llm": "L L M",
    "ai": "A I",
    "rr": "R R",
    "api": "A P I",
    "https": "H T T P S",
    "url": "U R L",
    "css": "C S S",
    "html": "H T M L",
}


def web_words(words):
    # Only the built-in pronunciation dictionary may insert Piper phoneme syntax.
    from pronunciation import BOOKS, SHORT

    result = []
    for i, raw in enumerate(words):
        word = re.sub(r"[\x00-\x1f\x7f\[\]<>]", " ", unicodedata.normalize("NFC", raw)).strip() or ","
        if re.match(r"https?://|www\.", word, re.I):
            word = (
                re.split(r"[/#?]", re.sub(r"^(?:https?://)?(?:www\.)?", "", word, flags=re.I))[0]
                or "link"
            )
        if len(word) > 65:
            word = "long link" if "/" in word else "long identifier"
        if re.search(r"\d{15}", word):
            word = "long number"
        if i:
            label = re.sub(r"^[^a-zA-Z]+|\W+$", "", words[i - 1])
            book = BOOKS.get(label, SHORT.get(label, label))
            if SCRIPTURE.search(book):
                word = re.sub(r"^(\d+):(\d+)", r"\1 verse \2", word)
        word = re.sub(
            r"(?i)^(ChatGPT|GPT|LLM|AI|RR|API|HTTPS|URL|CSS|HTML)(?=\W|$)",
            lambda m: WEB[m[1].lower()],
            word,
        )
        if word.lower().rstrip(".,?!") == "job" and not (
            i + 1 < len(words) and words[i + 1][0].isdigit()
        ):
            word = word.lower()
        result.append(word)
    return result


def render(words, path):
    # Never persist a web page or its synthetic audio in a filesystem cache.
    clean = web_words(words)
    try:
        samples, times = synthesize(clean, path)
    except ValueError as exc:
        # Limit phoneme expansion of strings with many symbols.
        if "too long" not in str(exc) or len(clean) == 1:
            raise
        split = len(clean) // 2
        left, a = synthesize(clean[:split], path)
        right, b = synthesize(clean[split:], path)
        samples = np.concatenate((left, right))
        times = a + [round(len(left) * 1000 / RATE) + t for t in b]
    if (
        not 0 < len(samples) <= RATE * 50
        or len(times) != len(words)
        or sorted(times) != times
        or not np.isfinite(samples).all()
    ):
        raise ValueError("Invalid speech timing")
    return pack(samples, times, compression=0.38)
