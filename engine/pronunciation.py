"""Spoken forms for the English study voice. Each item keeps its printed word index."""

import re

# Piper accepts stressed IPA between [[ and ]]. Use the readings in the
# chapter recordings. These are sound overrides, never display substitutions.
NAMES = {
    "Abimelech": "əbˈɪməlɛk",
    "Absalom": "ˈæbsələm",
    "Ahaz": "ˈeɪhæz",
    "Ahaziah": "ˌeɪhəzˈaɪə",
    "Amalek": "ˈæməlɛk",
    "Amalekite": "əmˈælɪkaɪt",
    "Amalekites": "əmˈælɪkaɪts",
    "Apollos": "əpˈɒləs",
    "Athaliah": "ˌæθəlˈaɪə",
    "Azariah": "ˌæzəɹˈaɪə",
    "Baal": "bˈeɪl",
    "Baals": "bˈeɪlz",
    "Balaam": "bˈeɪləm",
    "Barnabas": "bˈɑːnəbəs",
    "Baruch": "bˈæɹək",
    "Bathsheba": "bæθʃˈiːbə",
    "Beersheba": "bɪəʃˈiːbə",
    "Boaz": "bˈəʊæz",
    "Caesarea": "sˌɛsəɹˈiːə",
    "Caiaphas": "kˈeɪəfəs",
    "Caleb": "kˈeɪləb",
    "Cana": "kˈeɪnə",
    "Canaan": "kˈeɪnən",
    "Canaanite": "kˈeɪnənaɪt",
    "Canaanites": "kˈeɪnənaɪts",
    "Capernaum": "kəpˈɜːniəm",
    "Colossians": "kəlˈɒʃənz",
    "Ecclesiastes": "ɪklˌiːziˈæstiːz",
    "Eli": "ˈiːlaɪ",
    "Elihu": "ɪlˈaɪhˌuː",
    "Elimelech": "ɪlˈɪməlɛk",
    "Eliphaz": "ˈɛlɪfæz",
    "Elisha": "ɪlˈaɪʃə",
    "Ephesians": "ɪfˈiːʒənz",
    "Ephraim": "ˈiːfɹeɪəm",
    "Esau": "ˈiːsɔː",
    "Gehazi": "ɡəhˈeɪzˌaɪ",
    "Gilead": "ɡˈɪliəd",
    "Gomorrah": "ɡəmˈɒɹə",
    "Habakkuk": "həbˈækʊk",
    "Hagar": "hˈeɪɡɑː",
    "Hosea": "həʊzˈeɪə",
    "Isaiah": "aɪzˈeɪə",
    "Jehoash": "dʒɪhˈəʊæʃ",
    "Jehoiachin": "dʒɪhˈɔɪəkɪn",
    "Jehoiakim": "dʒɪhˈɔɪəkɪm",
    "Jehoram": "dʒɪhˈɔːɹəm",
    "Jehoshaphat": "dʒɪhˈɒʃəfæt",
    "Jehu": "dʒˈiːhˌuː",
    "Jezreel": "dʒɛzɹˈiːəl",
    "Job": "dʒˈəʊb",
    "Judea": "dʒuːdˈiːə",
    "Levi": "lˈiːvaɪ",
    "Magog": "mˈeɪɡɒɡ",
    "Manasseh": "mənˈæsə",
    "Melchizedek": "mɛlkˈɪzədɛk",
    "Naaman": "nˈeɪəmən",
    "Nahum": "nˈeɪhəm",
    "Nebuchadnezzar": "nˌɛbəkədnˈɛzə",
    "Nehemiah": "nˌiːəmˈaɪə",
    "Obadiah": "ˌəʊbədˈaɪə",
    "Onesimus": "ənˈɛsɪməs",
    "Philemon": "fɪlˈiːmən",
    "Phinehas": "fˈɪniəs",
    "Pilate": "pˈaɪlət",
    "Ramah": "ɹˈeɪmə",
    "Rehoboam": "ɹˌiːhəbˈəʊəm",
    "Sennacherib": "sənˈækəɹɪb",
    "Shunammite": "ʃˈuːnəmaɪt",
    "Silas": "sˈaɪləs",
    "Simeon": "sˈɪmiən",
    "Sodom": "sˈɒdəm",
    "Zacchaeus": "zəkˈiːəs",
    "Zacharias": "zˌækəɹˈaɪəs",
    "Zechariah": "zˌɛkəɹˈaɪə",
    "Zephaniah": "zˌɛfənˈaɪə",
}

# The two study collections use different abbreviations. Only expand them in
# a reference, so ordinary words and personal names such as Matt stay intact.
BOOKS = {
    "Gen": "Genesis",
    "Exod": "Exodus",
    "Lev": "Leviticus",
    "Num": "Numbers",
    "Deut": "Deuteronomy",
    "Josh": "Joshua",
    "Judg": "Judges",
    "Sam": "Samuel",
    "Kgs": "Kings",
    "Kin": "Kings",
    "Chr": "Chronicles",
    "Neh": "Nehemiah",
    "Esth": "Esther",
    "Ps": "Psalm",
    "Pss": "Psalms",
    "Prov": "Proverbs",
    "Eccl": "Ecclesiastes",
    "Song": "Song of Solomon",
    "Isa": "Isaiah",
    "Jer": "Jeremiah",
    "Lam": "Lamentations",
    "Ezek": "Ezekiel",
    "Dan": "Daniel",
    "Hos": "Hosea",
    "Obad": "Obadiah",
    "Jon": "Jonah",
    "Mic": "Micah",
    "Nah": "Nahum",
    "Hab": "Habakkuk",
    "Zeph": "Zephaniah",
    "Hag": "Haggai",
    "Zech": "Zechariah",
    "Mal": "Malachi",
    "Matt": "Matthew",
    "Jn": "John",
    "Rom": "Romans",
    "Cor": "Corinthians",
    "Gal": "Galatians",
    "Eph": "Ephesians",
    "Phil": "Philippians",
    "Col": "Colossians",
    "Thes": "Thessalonians",
    "Thess": "Thessalonians",
    "Tim": "Timothy",
    "Phlm": "Philemon",
    "Heb": "Hebrews",
    "Jas": "James",
    "Pet": "Peter",
    "Rev": "Revelation",
}
SHORT = {
    "Ge": "Genesis",
    "Ex": "Exodus",
    "Le": "Leviticus",
    "Nu": "Numbers",
    "De": "Deuteronomy",
    "Jos": "Joshua",
    "Jdg": "Judges",
    "Sa": "Samuel",
    "Ki": "Kings",
    "Ch": "Chronicles",
    "Ezr": "Ezra",
    "Pr": "Proverbs",
    "Ec": "Ecclesiastes",
    "So": "Song of Solomon",
    "Eze": "Ezekiel",
    "Da": "Daniel",
    "Ho": "Hosea",
    "Am": "Amos",
    "Zep": "Zephaniah",
    "Zec": "Zechariah",
    "Mt": "Matthew",
    "Mr": "Mark",
    "Lu": "Luke",
    "Joh": "John",
    "Ac": "Acts",
    "Ro": "Romans",
    "Co": "Corinthians",
    "Ga": "Galatians",
    "Php": "Philippians",
    "Th": "Thessalonians",
    "Ti": "Timothy",
    "Tit": "Titus",
    "Pe": "Peter",
    "Jo": "John",
    "Re": "Revelation",
}
NUMBERED = {"Samuel", "Kings", "Chronicles", "Corinthians", "Thessalonians", "Timothy", "Peter", "John"}
ORDINAL = {"1": "First", "2": "Second", "3": "Third"}
_BOOK = re.compile(r"(.*[—–]|[^\w]*)([123]?)([A-Z][a-z]+)\.?")
_NUMBER = re.compile(r"(.*[—–]|[^\w]*)([123])")
_NAME = re.compile(r"""[“‘"('\[]*\b(""" + "|".join(NAMES) + r""")(['’]s)?\b([”’"')\],;:.?!…—]*)""", re.I)


def _name(match):
    name, possessive, tail = match.groups()
    sound = NAMES.get(name.capitalize())
    if not sound or name == "job":  # the ordinary English noun
        return match[0]
    if possessive:
        sound += "ɪz" if sound[-1] in "szʃʒ" else "s" if sound[-1] in "ptkfθ" else "z"
    # Piper drops isolated punctuation after a raw block. Move sentence
    # marks inside and omit silent quotes so adjacent words stay separated.
    marks = "".join(c for c in tail if c in ",;:.?!…—")
    marks = marks.replace("…", ".").replace("—", ",")
    return "[[" + sound + marks + "]]" + (" " if tail.endswith("—") else "")


def spoken_words(words):
    """Keep one timing anchor even for multiword readings such as 1Co."""
    out = list(words)
    for i, word in enumerate(words[:-1]):
        chapter = words[i + 1]
        if not chapter[0].isdigit():
            continue
        match = _BOOK.fullmatch(word)
        if not match:
            continue
        prefix, digit, label = match.groups()
        book = BOOKS.get(label, label)
        if re.match(r"\d+(?::| verse )\d", chapter):
            book = SHORT.get(label, book)
        if digit:
            if book not in NUMBERED:
                continue
            book = ORDINAL[digit] + " " + book
        elif book in NUMBERED and i:
            number = _NUMBER.fullmatch(words[i - 1])
            if number:
                out[i - 1] = number[1] + ORDINAL[number[2]]
        if book != label:
            out[i] = prefix + book
    return [_NAME.sub(_name, word) for word in out]
