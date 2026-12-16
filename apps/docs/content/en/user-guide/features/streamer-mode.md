---
title: "Streamer Mode"
description: "Hide emails, IP addresses, billing details, sign-ins and API keys on screen while you stream or share your screen"
---

# Streamer Mode

Streamer Mode hides personal and secret values everywhere Hermes draws them, so you can stream,
record or screen-share without leaking an API key, an email address or your home IP. It works in
the classic CLI, the TUI and the desktop app, and one setting controls all three.

It is display-only. The conversation, the agent's context, logs and config files keep the real
values, so the agent can still use a key you paste. Turning it on or off never changes the
prompt cache.

## Turning it on

| Where | How |
|---|---|
| Any terminal surface | `/streamer` toggles; `/streamer on`, `/streamer off`, `/streamer status` |
| Desktop | Settings → Appearance → **Streamer Mode**, or `/streamer` in the composer |
| config.yaml | `hermes config set display.streamer_mode true` |

`/stream` is an alias. The setting is saved to `display.streamer_mode`, so it is still on the
next time you launch, and every surface pointed at the same profile follows it.

The desktop app fails closed: a config that says on turns it on, but only switching it off
in that window turns it off. A stale or unreachable backend never unmasks a live stream.

## What gets hidden

- Email addresses
- IPv4 and IPv6 addresses (except `127.0.0.1`, `0.0.0.0` and `::1`) and MAC addresses
- Payment card numbers (checked with Luhn) and card references such as "ending in 4242"
- Phone numbers
- API keys and tokens: known provider prefixes (`sk-`, `sk-ant-`, `ghp_`, `github_pat_`,
  `xoxb-`, `AKIA`, `AIza`, `hf_`, `sk_test_`…), JWTs, bearer tokens, private key blocks,
  `KEY=value` and `"password": "…"` assignments, credentials in URLs, and long random-looking
  tokens. In the CLI this also includes everything [secret redaction](../security.md) catches.
- On the desktop, billing pages, CLI login accounts and cloud machine accounts are blurred as a
  whole.

Hidden characters are replaced one for one (`•` in terminals, a solid bar on the desktop), so
layout and line wrapping don't shift.

## Where it applies

- **Classic CLI:** all transcript output, tool output, the banner, and the input line itself, so
  a key you paste is hidden before you press Enter.
- **TUI:** every rendered string, including the composer, panels and pre-rendered blocks.
- **Desktop:** the whole window (chat, tool output, settings, toasts), form fields holding a
  sensitive value, the embedded terminal, and OS notifications.

## Limits

Streamer Mode matches text patterns. It can't read text inside images or screenshots, and it
doesn't reach embedded web previews, browser windows or other apps. A key typed with no
recognisable prefix shows until it is long enough to look like a token (24 characters).
Output that was already on screen before you turned it on stays as it was in terminal
scrollback. Clear the screen (`/clear` or Ctrl+L) after enabling it mid-session.
