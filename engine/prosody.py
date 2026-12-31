"""Sentence and breath boundaries for live narration."""

import re
from difflib import SequenceMatcher

_CLOSERS = "”’\"»)]}'"
_ABBREVIATION = re.compile(
    r"(?:[a-z]|(?:[a-z]\.)+[a-z]|mr|mrs|dr|st|cf|cp|vs|vv|ver|ch|chs|chap|vol|no|fig|"
    r"gen|exod|deut|judg|kin|sam|chron|ps|prov|isa|jer|ezek|dan|matt|rom|cor|gal|eph|phil|col|"
    r"thess|tim|heb|pet|rev)\.",
    re.I,
)
_JOINERS = {
    "but",
    "for",
    "yet",
    "and",
    "or",
    "because",
    "when",
    "while",
    "though",
    "where",
    "which",
    "who",
    "that",
    "so",
    "as",
    "if",
    "lest",
    "until",
    "before",
    "after",
}


def ending(word):
    token = word.rstrip(_CLOSERS)
    if not token or _ABBREVIATION.fullmatch(token.lstrip('(“‘"[')):
        return ""
    last = token[-1]
    if last in "—–…":
        return ","
    return last if last in ".?!,;:" else ""


def phrases(words):
    """Prefer full sentences. Bound long inputs at a clause or conjunction."""
    start = 0
    while start < len(words):
        size = 0
        clause = joiner = None
        for j in range(start, len(words)):
            size += len(words[j]) + 1
            mark = ending(words[j])
            end = j + 1
            if mark in (".", "?", "!") or end == len(words):
                break
            if size >= 55 and mark in (";", ":"):
                break
            if size >= 65 and mark == ",":
                clause = end
            if size >= 80 and words[end].lower() in _JOINERS:
                joiner = end
            if size >= 205 or end - start >= 37:
                end = clause or joiner or end
                break
        yield start, end
        start = end


def pronounce(word):
    word = re.sub(r"\b(?:cp|cf)\.$", "compare", word, flags=re.I)
    # Numeric clock times are common on the web. Scripture references are expanded in speech.py.
    word = re.sub(r"(?<=\d)[–—-](?=\d)", " through ", word)
    return word.replace("•", ",").replace("—", ", ").replace("…", ".")


def phone_input(voice, words):
    """Use connected speech for sound, isolated pronunciations only as timing anchors.

    eSpeak can fuse several printed words (such as "of the") or expand a
    number into several spoken words. Project their boundaries onto the actual
    phrase, allowing for weak vowels, linking consonants and stress changes.
    """
    if any(len(w) > 280 for w in words):
        raise ValueError("Word is too long")
    tokens = [pronounce(w) for w in words]
    phones = [p for s in voice.phonemize(" ".join(tokens)) for p in s]
    ids = voice.phonemes_to_ids(phones)
    if len(ids) > 1400:
        raise ValueError("Phrase is too long")
    offsets = []
    reference = []
    boundaries = []
    compact = []
    # Match the actual id stream, including BOS, pad, and multi-id phonemes.
    pos = len(voice.phonemes_to_ids([])) - 1
    table = voice.config.phoneme_id_map
    for p in phones:
        if p not in table:
            continue
        if p.isalpha():
            offsets.append(pos)
            compact.append(p)
        pos += len(table[p]) + len(table["_"])
    offsets.append(pos)
    for token in tokens:
        boundaries.append(len(reference))
        reference.extend(p for s in voice.phonemize(token) for p in s if p.isalpha())
    # Interpolate only in the small regions where context changed sounds.
    mapping = [0] * (len(reference) + 1)
    for _, a, b, c, d in SequenceMatcher(None, reference, compact, autojunk=False).get_opcodes():
        for j in range(a, b):
            mapping[j] = c + round((d - c) * (j - a) / (b - a))
    mapping[-1] = len(compact)
    starts = [offsets[mapping[j]] for j in boundaries]
    starts[0] = len(voice.phonemes_to_ids([])) - 1
    return ids, starts
