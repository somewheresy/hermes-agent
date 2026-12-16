"""`/streamer` (display.streamer_mode): the toggle persists through the CLI's own loader, and while
it is on every paint through `_cprint` is masked before it reaches the terminal."""

import hermes_yaml as yaml
import pytest
from prompt_toolkit.formatted_text import to_formatted_text

from agent.streamer_mask import MASK_CHAR
from hermes_cli import cli_render
from hermes_cli.cli_commands_mixin import CLICommandsMixin

KEY = "sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789"


class _Stub(CLICommandsMixin):
    pass


@pytest.fixture
def home(tmp_path, monkeypatch):
    hh = tmp_path / ".hermes"
    hh.mkdir()
    (hh / "config.yaml").write_text("display:\n  streamer_mode: false\n")
    monkeypatch.setenv("HERMES_HOME", str(hh))
    import cli

    monkeypatch.setattr(cli, "_hermes_home", hh, raising=False)
    yield hh
    cli_render.set_streamer_mode(False)


@pytest.fixture
def painted(monkeypatch):
    import cli

    lines: list[str] = []
    monkeypatch.setattr(cli, "_pt_print", lambda ft, **_kw: lines.append("".join(f[1] for f in to_formatted_text(ft))))
    return lines


def test_streamer_on_masks_now_and_persists(home):
    _Stub()._handle_streamer_command("/streamer on")

    assert cli_render.streamer_mode_enabled() is True
    assert yaml.safe_load((home / "config.yaml").read_text())["display"]["streamer_mode"] is True
    from hermes_cli.config import load_config

    assert load_config()["display"]["streamer_mode"] is True


def test_paints_are_masked_only_while_on(home, painted):
    cli_render._cprint(f"\x1b[1mkey\x1b[0m {KEY} for jane@example.org")
    _Stub()._handle_streamer_command("/streamer on")
    cli_render._cprint(f"\x1b[1mkey\x1b[0m {KEY} for jane@example.org")

    assert KEY in painted[0] and "jane@example.org" in painted[0]
    masked = painted[-1]
    assert KEY not in masked and "AbCdEfGh" not in masked and "jane@example.org" not in masked
    assert masked.startswith("key ") and masked.endswith(" for " + MASK_CHAR * len("jane@example.org"))


def test_wrapped_credential_is_masked_whole(home, painted, monkeypatch):
    monkeypatch.setattr("shutil.get_terminal_size", lambda *_a: __import__("os").terminal_size((24, 20)))
    cli_render.set_streamer_mode(True)
    cli_render.ChatConsole().print(f"token {KEY}")

    joined = "".join(painted)
    assert all(chunk not in joined for chunk in (KEY[:12], KEY[12:24], KEY[24:]))
