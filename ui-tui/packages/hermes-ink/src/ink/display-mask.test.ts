import { EventEmitter } from 'events'

import React from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import Text from './components/Text.js'
import { setDisplayMaskState } from './display-mask.js'
import { createNode, createTextNode, type DOMElement } from './dom.js'
import Ink from './ink.js'
import { squashTextNodesToSegments } from './squash-text-nodes.js'

const text = (value: string) => createTextNode(value) as unknown as DOMElement

const inkText = (...parts: DOMElement[]) => {
  const node = createNode('ink-text')
  node.childNodes = parts

  return node
}

const styled = (value: string) => {
  const node = createNode('ink-virtual-text')
  node.childNodes = [text(value)]
  node.textStyles = { bold: true }

  return node
}

// Hide every digit: enough to observe where the mask lands without the real detector.
const DIGITS = { ansi: (s: string) => s.replace(/\d/g, '#'), text: (s: string) => s.replace(/\d/g, '#') }

afterEach(() => setDisplayMaskState(null))

describe('display mask', () => {
  it('is not applied when no mask is installed', () => {
    expect(squashTextNodesToSegments(inkText(text('pin 1234'))).map(s => s.text)).toEqual(['pin 1234'])
  })

  it('masks the joined run and keeps each segment its own slice and styles', () => {
    setDisplayMaskState(DIGITS)

    const segments = squashTextNodesToSegments(inkText(text('code 12'), styled('34 ok')))

    expect(segments.map(s => s.text)).toEqual(['code ##', '## ok'])
    expect(segments[1]!.styles.bold).toBe(true)
  })
})

class FakeTty extends EventEmitter {
  chunks: string[] = []
  columns = 40
  rows = 6
  isTTY = true

  write(chunk: string | Uint8Array, cb?: (err?: Error | null) => void): boolean {
    this.chunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'))
    cb?.()

    return true
  }

  drain(): string {
    const out = this.chunks.join('')
    this.chunks = []

    return out
  }
}

describe('display mask on a mounted instance', () => {
  it('repaints text already on screen once a mask is installed, and restores it when cleared', async () => {
    const stdout = new FakeTty()

    const ink = new Ink({
      exitOnCtrlC: false,
      patchConsole: false,
      stderr: new FakeTty() as unknown as NodeJS.WriteStream,
      stdin: new FakeTty() as unknown as NodeJS.ReadStream,
      stdout: stdout as unknown as NodeJS.WriteStream
    })

    const tick = () => new Promise<void>(resolve => queueMicrotask(resolve))

    ink.render(React.createElement(Text, null, 'pin 4821'))
    ink.onRender()
    await tick()
    expect(stdout.drain()).toContain('4821')

    setDisplayMaskState(DIGITS)
    ink.forceRedraw()
    await tick()
    const masked = stdout.drain()

    expect(masked).toContain('####')
    expect(masked).not.toContain('4821')

    setDisplayMaskState(null)
    ink.forceRedraw()
    await tick()
    expect(stdout.drain()).toContain('4821')
    ink.unmount()
  })
})
