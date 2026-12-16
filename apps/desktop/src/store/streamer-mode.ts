/**
 * Streamer Mode (`display.streamer_mode`): hide emails, IPs, card and billing details, sign-in
 * history and credentials anywhere the window paints them. Display-only: chat content, the
 * agent's context and config files keep the real values (`lib/streamer-overlay.ts` masks at
 * paint time).
 *
 * The renderer persists the switch so it applies on the very first frame, before any gateway
 * answers; it is mirrored to `display.streamer_mode` so the CLI and TUI follow. It fails
 * closed: config can turn it ON (e.g. `/streamer on` in a terminal), but only an explicit
 * choice in this window turns it off, so a stale or unreachable config never unmasks a live
 * stream.
 */

import { maskAnsi, maskDisplay } from '@hermes/shared/streamer-mode'
import { atom } from 'nanostores'

import { persistString, storedString } from '@/lib/storage'
import { startStreamerOverlay } from '@/lib/streamer-overlay'
import { mirrorDisplayToggle } from '@/store/display-toggles'

const KEY = 'hermes.desktop.streamer-mode.v1'

export const $streamerMode = atom<boolean>(typeof window === 'undefined' ? false : storedString(KEY) === 'on')

/** `text` as it may appear outside the window's DOM (OS notifications, the terminal canvas). */
export function forScreen(text: string): string {
  return $streamerMode.get() ? maskDisplay(text) : text
}

/** `forScreen` for terminal output: escape sequences pass through untouched. */
export function forTerminal(text: string): string {
  return $streamerMode.get() ? maskAnsi(text) : text
}

export function setStreamerMode(enabled: boolean): void {
  $streamerMode.set(enabled)
}

/** Config refresh: honour an ON from any surface; never switch off on a config read. */
export function setStreamerModeFromConfig(value: unknown): void {
  if (value === true || value === 'true' || value === 'on') {
    $streamerMode.set(true)
  }
}

if (typeof window !== 'undefined') {
  $streamerMode.listen(enabled => persistString(KEY, enabled ? 'on' : 'off'))

  let stop: (() => void) | null = null

  $streamerMode.subscribe(enabled => {
    if (enabled && !stop) {
      stop = startStreamerOverlay()
    } else if (!enabled && stop) {
      stop()
      stop = null
    }
  })
}

mirrorDisplayToggle('display.streamer_mode', KEY, $streamerMode)
