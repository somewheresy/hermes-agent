"""Streamer Mode: hide personal and secret values on screen without changing what the agent sees.

Display-only. Every surface masks just before painting (``mask_display`` for plain text,
``mask_ansi`` for terminal output that carries escape sequences); the conversation, the
logs and the model context keep the real values, so toggling never touches the prompt cache.

Masking is length-preserving: each hidden character becomes ``•`` and whitespace survives, so
terminal layout, cursor math and column alignment are unchanged. Detection is the union of:

- the display detectors in ``_DETECTORS`` (emails, IPv4/IPv6, MAC, card numbers and last-four
  references, phone numbers, known credential prefixes, JWTs, bearer tokens, high-entropy
  tokens);
- every span ``agent.redact.redact_sensitive_text`` would rewrite (forced on, URL credentials
  included), widened to whole tokens, so Streamer Mode never shows less than secret redaction.

``tests/fixtures/streamer_mode/cases.json`` is shared with ``@hermes/shared/streamer-mode``.
"""

from __future__ import annotations

import ipaddress
import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass
from difflib import SequenceMatcher

from agent.redact import redact_sensitive_text

MASK_CHAR = "•"

__all__ = ["MASK_CHAR", "find_sensitive_spans", "mask_ansi", "mask_display"]


@dataclass(frozen=True)
class _Detector:
    kind: str
    pattern: re.Pattern[str]
    group: int = 0
    accept: Callable[[str], bool] | None = None


def _luhn_ok(raw: str) -> bool:
    digits = [int(c) for c in raw if c.isdigit()]
    if not 13 <= len(digits) <= 19:
        return False
    total = 0
    for i, d in enumerate(reversed(digits)):
        if i % 2:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return total % 10 == 0


_VISIBLE_IPS = frozenset({"127.0.0.1", "0.0.0.0", "::", "::1", "255.255.255.255"})


def _public_ip(raw: str) -> bool:
    try:
        ipaddress.ip_address(raw)
    except ValueError:
        return False
    return raw not in _VISIBLE_IPS


def _high_entropy(raw: str) -> bool:
    return (any(c.islower() for c in raw) and any(c.isupper() for c in raw)
            and sum(c.isdigit() for c in raw) >= 2)


_TOKEN_CHARS = r"A-Za-z0-9_\-"
_DETECTORS: tuple[_Detector, ...] = (
    _Detector("email", re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+")),
    _Detector("ipv4", re.compile(r"(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.]*\d)"), accept=_public_ip),
    _Detector("ipv6", re.compile(
        r"(?<![\w:.])(?:[0-9A-Fa-f]{1,4}:){1,7}(?::|(?::[0-9A-Fa-f]{1,4}){1,7}|[0-9A-Fa-f]{1,4})(?![\w:])"),
        accept=lambda raw: ("::" in raw or raw.count(":") == 7) and _public_ip(raw)),
    _Detector("mac", re.compile(r"(?<![\w:])(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}(?![\w:])")),
    _Detector("card", re.compile(r"(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])"), accept=_luhn_ok),
    _Detector("card_last4", re.compile(
        r"(?i)(?:ending(?: in)?|last ?(?:4|four)|(?:[•*xX]{2,}[ -]?){1,3}|(?:visa|mastercard|amex|discover)\s)\s*(\d{4})\b"),
        group=1),
    _Detector("phone", re.compile(r"(?<![\w+])\+[1-9]\d{7,14}(?!\d)")),
    _Detector("phone", re.compile(r"(?<![\w(])(?:\(\d{3}\)\s?|\d{3}[-.])\d{3}[-.]\d{4}(?!\d)")),
    _Detector("secret", re.compile(
        rf"(?<![{_TOKEN_CHARS}])(?:sk-(?:ant-|proj-)?|ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|glpat-|xox[abprs]-|"
        rf"AKIA|ASIA|AIza|hf_|r8_|npm_|shpat_|pypi-|whsec_|[sprk]k_(?:live|test)_)[{_TOKEN_CHARS}.]{{12,}}")),
    _Detector("jwt", re.compile(r"eyJ[A-Za-z0-9_\-]{8,}(?:\.[A-Za-z0-9_\-=]{4,}){1,2}")),
    _Detector("bearer", re.compile(r"(?i)\bbearer\s+([A-Za-z0-9._~+/\-]{16,}=*)"), group=1),
    _Detector("token", re.compile(rf"(?<![{_TOKEN_CHARS}/.])[A-Za-z0-9_\-+/]{{24,}}={{0,2}}(?![{_TOKEN_CHARS}])"),
              accept=_high_entropy),
)

# Token body for widening: '=' and '/' end a token (``KEY=value``, ``scheme://user``); only
# trailing '=' padding is absorbed.
_TOKEN_BODY_RE = re.compile(r"[A-Za-z0-9_\-+.]")
_ANSI_RE = re.compile(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[PX^_][^\x1b]*\x1b\\|[@-Z\\-_])")
# Diffing against the redactor is quadratic in the worst case; larger texts go line by line.
_DIFF_LIMIT = 16_384


def _widen(text: str, start: int, end: int) -> tuple[int, int]:
    """Grow a redactor-rewritten span to the whole token it sits in (the redactor keeps a
    recognisable head and tail; on a stream both must go)."""
    while start > 0 and _TOKEN_BODY_RE.match(text[start - 1]):
        start -= 1
    while end < len(text) and _TOKEN_BODY_RE.match(text[end]):
        end += 1
    while end < len(text) and text[end] == "=":
        end += 1
    return start, end


def _redactor_spans(text: str) -> list[tuple[int, int]]:
    redacted = redact_sensitive_text(text, force=True, redact_url_credentials=True)
    if redacted == text:
        return []
    spans = []
    for op, i1, i2, _j1, _j2 in SequenceMatcher(None, text, redacted, autojunk=False).get_opcodes():
        if op != "equal" and i2 > i1 and text[i1:i2].strip():
            spans.append(_widen(text, i1, i2))
    return spans


def _redactor_spans_bounded(text: str) -> list[tuple[int, int]]:
    if len(text) <= _DIFF_LIMIT:
        return _redactor_spans(text)
    spans, offset = [], 0
    for line in text.splitlines(keepends=True):
        spans.extend((offset + s, offset + e) for s, e in _redactor_spans(line))
        offset += len(line)
    return spans


def find_sensitive_spans(text: str) -> list[tuple[int, int]]:
    """Sorted, merged ``(start, end)`` spans of *text* Streamer Mode hides."""
    if not text:
        return []
    spans = _redactor_spans_bounded(text)
    for det in _DETECTORS:
        for m in det.pattern.finditer(text):
            raw = m.group(det.group)
            if raw and (det.accept is None or det.accept(raw)):
                spans.append(m.span(det.group))
    spans.sort()
    merged: list[tuple[int, int]] = []
    for start, end in spans:
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def _apply(text: str, spans: list[tuple[int, int]], index: list[int] | None = None) -> str:
    chars = list(text)
    for start, end in spans:
        for i in range(start, end):
            pos = index[i] if index is not None else i
            if not chars[pos].isspace():
                chars[pos] = MASK_CHAR
    return "".join(chars)


def mask_display(text: str) -> str:
    """*text* with every sensitive span replaced character-for-character by ``•``."""
    spans = find_sensitive_spans(text)
    return _apply(text, spans) if spans else text


def _cells(ch: str) -> int:
    return 2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1


def mask_ansi(text: str, *, wrap_width: int | None = None) -> str:
    """``mask_display`` for terminal output: escape sequences are skipped when matching and
    left intact, so colours and hyperlinks survive around the masked cells.

    *wrap_width*: the text was hard-wrapped at that many cells (Rich output). A newline ending
    a full-width line is read as a join while matching, so a credential split across rows is
    still recognised whole."""
    if "\x1b" not in text and not wrap_width:
        return mask_display(text)
    index: list[int] = []
    plain: list[str] = []
    row_cells = 0

    def visible(start: int, end: int) -> None:
        nonlocal row_cells
        for i in range(start, end):
            ch = text[i]
            if ch == "\n":
                if wrap_width and row_cells >= wrap_width:
                    row_cells = 0
                    continue  # a wrap, not a line break: matching sees one run
                row_cells = 0
            else:
                row_cells += _cells(ch)
            index.append(i)
            plain.append(ch)

    pos = 0
    for m in _ANSI_RE.finditer(text):
        visible(pos, m.start())
        pos = m.end()
    visible(pos, len(text))
    spans = find_sensitive_spans("".join(plain))
    return _apply(text, spans, index) if spans else text
