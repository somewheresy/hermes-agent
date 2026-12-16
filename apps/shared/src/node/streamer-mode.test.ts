import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { MASK_CHAR, maskAnsi, maskDisplay } from '../streamer-mode'

interface Case {
  readonly hide: readonly string[]
  readonly keep: readonly string[]
  readonly name: string
  readonly text: string
}

// Shared with tests/agent/test_streamer_mask.py so both engines stay in parity.
const corpusUrl = new URL('../../../../tests/fixtures/streamer_mode/cases.json', import.meta.url)
const { cases } = JSON.parse(readFileSync(fileURLToPath(corpusUrl), 'utf8')) as { cases: Case[] }

describe('streamer mode shared corpus', () => {
  it.each(cases.map(c => [c.name, c] as const))('%s', (_name, c) => {
    const out = maskDisplay(c.text)

    expect(c.hide.filter(h => out.includes(h))).toEqual([])
    expect(c.keep.filter(k => !out.includes(k))).toEqual([])
    expect(out).toHaveLength(c.text.length)
  })
})

describe('maskAnsi', () => {
  const ESC = String.fromCharCode(27)

  it('keeps escape sequences and masks the cells between them', () => {
    const painted = `${ESC}[1;31mkey${ESC}[0m ${ESC}[4msk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz012345${ESC}[24m done`
    const out = maskAnsi(painted)

    expect(out).not.toContain('AbCdEfGh')
    expect(out).toHaveLength(painted.length)
    expect(out.endsWith(`${ESC}[24m done`)).toBe(true)
  })

  it('masks a value split by colour codes', () => {
    const out = maskAnsi(`mail jane${ESC}[2m@${ESC}[0mexample.com`)

    expect(out).not.toContain('jane')
    expect(out).toContain(MASK_CHAR)
  })

  it('is idempotent', () => {
    const once = maskDisplay('reach me at a.b@example.org from 203.0.113.9')

    expect(maskDisplay(once)).toBe(once)
  })
})
