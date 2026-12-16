"""Streamer Mode masking contract: the shared corpus, plus layout invariants every surface relies on."""

import json
from pathlib import Path

import pytest
from hypothesis import given, strategies as st

from agent.streamer_mask import MASK_CHAR, mask_ansi, mask_display

_CASES = json.loads(
    (Path(__file__).resolve().parents[1] / "fixtures" / "streamer_mode" / "cases.json").read_text("utf-8"))["cases"]


@pytest.mark.parametrize("case", _CASES, ids=[c["name"] for c in _CASES])
def test_corpus_hides_sensitive_and_keeps_context(case):
    out = mask_display(case["text"])
    assert [h for h in case["hide"] if h in out] == []
    assert [k for k in case["keep"] if k not in out] == []


@given(st.text(max_size=300))
def test_masking_preserves_length_and_whitespace(text):
    out = mask_display(text)
    assert len(out) == len(text)
    assert all(o == t or (o == MASK_CHAR and not t.isspace()) for o, t in zip(out, text))


@given(st.text(max_size=200))
def test_masking_is_idempotent(text):
    once = mask_display(text)
    assert mask_display(once) == once


def test_ansi_escapes_survive_and_cells_are_masked():
    painted = "\x1b[1;31mkey\x1b[0m \x1b[4msk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz012345\x1b[24m done"
    out = mask_ansi(painted)
    assert "AbCdEfGh" not in out
    assert out.count("\x1b[") == painted.count("\x1b[")
    assert out.endswith("\x1b[24m done")
    assert len(out) == len(painted)


def test_secret_split_by_colour_codes_is_still_masked():
    out = mask_ansi("mail jane\x1b[2m@\x1b[0mexample.com")
    assert "jane" not in out and "example.com" not in out
