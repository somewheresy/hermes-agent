/**
 * A display-only text mask applied to every rendered string: `ink-text` runs (after squash,
 * before measure and wrap, so a wrapped token is masked whole and layout matches paint) and
 * pre-rendered `ink-raw-ansi` blocks. Consumer: the TUI's Streamer Mode.
 *
 * Masks must be length-preserving in UTF-16 units; segment boundaries are kept by position.
 */

export interface DisplayMask {
  /** Mask a string that may carry ANSI escape sequences, keeping the sequences intact. */
  readonly ansi: (text: string) => string
  /** Mask plain text. */
  readonly text: (text: string) => string
}

let active: DisplayMask | null = null

export const getDisplayMask = (): DisplayMask | null => active

export const setDisplayMaskState = (mask: DisplayMask | null): void => {
  active = mask
}

/** An `ink-raw-ansi` node's text as it may be painted. */
export const paintedRawText = (raw: string | undefined): string | undefined => (raw && active ? active.ansi(raw) : raw)
