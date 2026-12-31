"""Read spoken text from local documents or an incremental pipe. Never run input."""

from __future__ import annotations

import codecs
import json
import os
import posixpath
import re
import select
import shutil
import stat
import subprocess
import time
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote
from xml.etree import ElementTree

from backend import Problem
from prosody import ending

MAX_TEXT = 16 * 1024**2
MAX_ARCHIVE = 100 * 1024**2
CONTROL = re.compile(r"[\0-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]")
ESCAPE = re.compile(r"\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-?]*[ -/]*[@-~]|[@-_])")


def clean(value):
    return CONTROL.sub("", ESCAPE.sub("", value.replace("\r\n", "\n").replace("\r", "\n")))


def show_text(text, include_code=False):
    """Remove markdown decoration and fenced code unless explicitly requested."""
    lines = []
    fence = None
    for raw in clean(text).splitlines():
        line = raw.strip()
        match = re.match(r"^([\x60~])\1{2,}", line)
        if match:
            if not fence:
                fence = match[1]
            elif fence == match[1]:
                fence = None
            continue
        if fence and not include_code:
            continue
        boundary = re.match(r"^(#{1,6}|[-*+>]|\d+[.)])\s+", line)
        if boundary:
            lines.append("")
            if not boundary[1][0].isdigit():
                line = line[boundary.end() :]
        line = re.sub(r"!?\[([^\]\n]{1,500})\]\([^\s)]{1,1200}\)", r"\1", line)
        line = re.sub(r"(?:\*\*|__|~~|\x60)", "", line)
        lines.append(line)
        if boundary and boundary[1].startswith("#"):
            lines.append("")
    return "\n".join(lines)


class Page(HTMLParser):
    """Extract visible prose from local HTML without following links or fetching resources."""

    BLOCK = set("p article section div h1 h2 h3 h4 h5 h6 br li dd dt td th blockquote tr hr".split())
    SKIP = set(
        "head script style template iframe button textarea form noscript canvas svg video audio nav footer".split()
    )
    VOID = set("area base br col embed hr img input link meta param source track wbr".split())

    def __init__(self, code):
        super().__init__(convert_charrefs=True)
        self.code = code
        self.skipping = []
        self.parts = []

    def handle_starttag(self, tag, attrs):
        info = dict(attrs)
        if self.skipping:
            if tag not in self.VOID:
                self.skipping.append(tag)
            return
        if (
            tag in self.SKIP
            or (tag in ("pre", "code") and not self.code)
            or "hidden" in info
            or info.get("aria-hidden") == "true"
            or "contenteditable" in info
        ):
            if tag not in self.VOID:
                self.skipping.append(tag)
            self.parts.append(" ")
        elif tag in self.BLOCK:
            self.parts.append("\n\n")
        elif tag == "img" and info.get("alt"):
            self.parts.extend((" ", info["alt"], " "))

    def handle_endtag(self, tag):
        if self.skipping:
            if tag in self.skipping:
                while self.skipping.pop() != tag:
                    pass
        elif tag in self.BLOCK:
            self.parts.append("\n\n")

    def handle_data(self, data):
        if not self.skipping:
            self.parts.append(data)

    def get(self):
        self.close()
        return "".join(self.parts)


def html(raw, code=False):
    page = Page(code)
    page.feed(raw)
    return page.get()


def xml(data):
    if re.search(b"<!DOCTYPE|<!ENTITY", data, re.I):
        raise Problem("XML with external declarations is unsupported.")
    return ElementTree.fromstring(data)


def archive(path, code=False):
    with zipfile.ZipFile(path) as book:
        total = 0

        def get(name):
            nonlocal total
            size = book.getinfo(name).file_size
            total += size
            if size > MAX_TEXT or total > MAX_ARCHIVE:
                raise Problem("The expanded document is too large.")
            return book.read(name)

        if path.suffix.lower() == ".docx":
            doc = xml(get("word/document.xml"))
            return "\n\n".join(
                "".join(item.text or "" for item in p.iterfind(".//{*}t"))
                for p in doc.iterfind(".//{*}p")
            )
        location = xml(get("META-INF/container.xml")).find(".//{*}rootfile")
        if location is None:
            raise Problem("This EPUB does not contain a book index.")
        opf = location.attrib["full-path"]
        root = xml(get(opf))
        items = {
            item.attrib["id"]: item.attrib["href"] for item in root.findall(".//{*}manifest/{*}item")
        }
        parts = []
        for ref in root.findall(".//{*}spine/{*}itemref"):
            if ref.attrib.get("linear") == "no":
                continue
            link = items[ref.attrib["idref"]].split("#")[0]
            name = posixpath.normpath(posixpath.join(posixpath.dirname(opf), unquote(link)))
            parts.append(html(get(name).decode("utf-8-sig", "replace"), code))
        return "\n\n".join(parts)


def run_text(command, kind):
    if not shutil.which(command[0]):
        raise Problem("Install " + command[0] + " to read " + kind + ".")
    with subprocess.Popen(
        command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL
    ) as reader:
        try:
            data = bytearray()
            deadline = time.monotonic() + 20
            fd = reader.stdout.fileno()
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0 or not select.select([fd], [], [], remaining)[0]:
                    raise Problem("Timed out reading " + kind + ".")
                chunk = os.read(fd, 65536)
                if not chunk:
                    break
                data.extend(chunk)
                if len(data) > MAX_TEXT:
                    raise Problem("Select a smaller source or use a pipe.")
            if reader.wait(timeout=2):
                raise Problem("Unable to read " + kind + ". Check access and the file type.")
        except subprocess.TimeoutExpired as error:
            raise Problem("Timed out reading " + kind + ".") from error
        finally:
            if reader.poll() is None:
                reader.kill()
    return data.decode("utf-8-sig", "replace")


def clipboard(primary=False):
    if os.environ.get("WAYLAND_DISPLAY") and shutil.which("wl-paste"):
        cmd = ["wl-paste", "--no-newline", "--type", "text"] + (["--primary"] if primary else [])
    elif os.environ.get("DISPLAY"):
        cmd = ["xclip", "-o", "-selection", "primary" if primary else "clipboard"]
    else:
        raise Problem("Clipboard reading needs a Wayland or X11 session with wl-paste or xclip.")
    return run_text(cmd, "the selected text" if primary else "the clipboard")


def document(filename, code=False):
    path = Path(filename).expanduser()
    try:
        info = path.stat()
        if not stat.S_ISREG(info.st_mode):
            raise Problem("Choose a regular file, or pipe the text to selah.")
        ext = path.suffix.lower()
        if info.st_size > (MAX_ARCHIVE if ext in (".pdf", ".docx", ".epub") else MAX_TEXT):
            raise Problem("Select a smaller document or pipe the text to selah.")
        if ext == ".pdf":
            out = run_text(["pdftotext", "-enc", "UTF-8", str(path.resolve()), "-"], "PDF text")
            if not out.strip():
                raise Problem("No selectable PDF text was found. A scanned PDF needs OCR first.")
            return out.replace("\f", "\n")
        if ext in (".docx", ".epub"):
            return archive(path, code)
        text = path.read_bytes()
        if b"\0" in text:
            raise Problem("Choose UTF-8 text, HTML, Markdown, a text PDF, EPUB or DOCX.")
        raw = text.decode("utf-8-sig")
        return html(raw, code) if ext in (".html", ".htm", ".xhtml") else raw
    except (
        OSError,
        UnicodeError,
        RuntimeError,
        KeyError,
        ValueError,
        ElementTree.ParseError,
        zipfile.BadZipFile,
    ) as error:
        raise Problem("Cannot read the document. Check its path, format and permissions.") from error


def phrases(text, code=False):
    # A single newline can be a soft wrap from a PDF or editor.
    # A blank line, heading, list item or HTML block starts a new phrase.
    for paragraph in re.split(r"\n{2,}", show_text(text, code)):
        yield from split_words(paragraph.split())


def split_words(words):
    part = []
    size = 0
    for value in words:
        if not any(c.isalnum() for c in value):
            continue
        if len(value) > 145:
            value = "long-identifier"
        if part and (size + len(value) > 205 or len(part) >= 28):
            yield part
            part = []
            size = 0
        part.append(value)
        size += len(value) + 1
        mark = ending(value)
        if (
            mark in (".", "?", "!")
            or (size > 130 and mark in (",", ";", ":"))
            or value.endswith(("。", "？", "！"))
        ):
            yield part
            part = []
            size = 0
    if part:
        yield part


def response(payload):
    """Only assistant output, never prompts, tool calls, reasoning or diagnostic events."""
    if not isinstance(payload, dict):
        return ""
    kind = payload.get("type")
    item = payload.get("item", {})
    if kind == "item.completed" and isinstance(item, dict) and item.get("type") == "agent_message":
        return (item.get("text") or "") + "\n" if isinstance(item.get("text"), str) else ""
    if kind == "response.output_text.delta" and isinstance(payload.get("delta"), str):
        return payload["delta"]
    if kind == "content_block_delta":
        delta = payload.get("delta", {})
        if (
            isinstance(delta, dict)
            and delta.get("type") == "text_delta"
            and isinstance(delta.get("text"), str)
        ):
            return delta["text"]
        return ""
    obj = payload
    choices = payload.get("choices")
    if isinstance(choices, list) and choices and isinstance(choices[0], dict):
        obj = choices[0].get("delta", choices[0].get("message", {}))
        if isinstance(obj, dict) and obj.get("role", "assistant") != "assistant":
            return ""
    else:
        obj = payload.get("message", payload)
        if not isinstance(obj, dict) or obj.get("role") != "assistant":
            return ""
    if not isinstance(obj, dict):
        return ""
    value = obj.get("content")
    if isinstance(value, list):
        value = "".join(
            i["text"]
            for i in value
            if isinstance(i, dict)
            and i.get("type") in ("text", "output_text")
            and isinstance(i.get("text"), str)
        )
    return value if isinstance(value, str) else ""


def events(line):
    data = line.strip()
    if data.startswith("data:"):
        data = data[5:].strip()
    if data == "[DONE]":
        return "\n"
    if not data or data.startswith(("event:", ":")):
        return ""
    try:
        msg = json.loads(data)
    except (ValueError, RecursionError) as exc:
        raise Problem("Expected assistant JSON lines or SSE. For plain text, omit --json.") from exc
    piece = response(msg)
    if isinstance(msg, dict) and (
        msg.get("done")
        or msg.get("role") == "assistant"
        or msg.get("type") in ("response.completed", "message_stop")
    ):
        piece += "\n"
    return piece


def chunks(fd, structured):
    """Decode arbitrary UTF-8 chunk boundaries and line-delimited assistant events."""
    decode = codecs.getincrementaldecoder("utf-8-sig")("replace")
    pending = ""
    while True:
        if not select.select([fd], [], [], 0.5)[0]:
            yield None
            continue
        data = os.read(fd, 16384)
        value = decode.decode(data, final=not data)
        if not structured:
            if value:
                yield value
        else:
            pending += value
            lines = pending.split("\n")
            pending = lines.pop()
            if len(pending) > 2**20:
                raise Problem("The JSON event is too large.")
            for line in lines:
                yield events(line)
        if not data:
            if pending:
                yield events(pending)
            break


def stream(fd, structured=False, code=False):
    """Release complete sentences immediately, without waiting for the producer to exit."""
    buffer = ""
    fence = None
    idle = 0
    for piece in chunks(fd, structured):
        if piece is None:
            idle += 1
            if not buffer or idle < 2:
                continue
        else:
            idle = 0
            buffer += piece
        while buffer:
            if len(buffer) > 2**20:
                raise Problem("A single input line is too long.")
            if fence or re.match(r"^[ \t]*(?:\x60{3}|~{3})", buffer):
                line, delimiter, rest = buffer.partition("\n")
                if not delimiter:
                    break
                marker = re.match(r"^[ \t]*([\x60~])\1{2,}", line)
                if marker:
                    if not fence:
                        fence = marker[1]
                    elif fence == marker[1]:
                        fence = None
                elif code:
                    yield from phrases(line, True)
                buffer = rest
                continue
            match = re.search(r"""[\n]|[.!?。？！][”'")\]]*(?=\s)""", buffer)
            limit = match.end() if match else 0
            if limit > 220 or (not limit and len(buffer) > 220):
                limit = max(buffer.rfind(" ", 0, 202), buffer.rfind("\n", 0, 202))
                if limit <= 0 and len(buffer) > 2000:
                    limit = 1800
            if limit <= 0 and idle >= 2:
                limit = len(buffer)
            if limit <= 0:
                break
            yield from phrases(buffer[:limit], code)
            buffer = buffer[limit:].lstrip(" \t")
    if buffer and (not fence or code):
        yield from phrases(buffer, code)
