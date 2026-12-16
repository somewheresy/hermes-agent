// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'

import {
  sensitiveRangesFor,
  shouldConcealField,
  startStreamerOverlay,
  STREAMER_CONCEAL_ATTR,
  STREAMER_ROOT_ATTR
} from './streamer-overlay'

const paragraph = (...parts: string[]) => {
  const p = document.createElement('p')
  parts.forEach(part => p.append(document.createTextNode(part)))
  document.body.append(p)

  return p
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('sensitiveRangesFor', () => {
  it('covers exactly the sensitive span', () => {
    const ranges = sensitiveRangesFor(paragraph('reach me at jane@example.org soon'))

    expect(ranges.map(r => r.toString())).toEqual(['jane@example.org'])
  })

  it('finds a value React split across adjacent text nodes', () => {
    const ranges = sensitiveRangesFor(paragraph('server 203.0.', '113.42 is up'))

    expect(ranges.map(r => r.toString())).toEqual(['203.0.113.42'])
  })

  it('covers a credential that is still streaming in', () => {
    const ranges = sensitiveRangesFor(paragraph('use the key sk-proj-AbC'))

    expect(ranges.map(r => r.toString())).toEqual(['sk-proj-AbC'])
  })

  it('leaves ordinary prose alone', () => {
    expect(sensitiveRangesFor(paragraph('Refactored the composer in 3 files.'))).toEqual([])
  })
})

describe('shouldConcealField', () => {
  const input = (type: string, value = '') => Object.assign(document.createElement('input'), { type, value })

  it('conceals email fields and any field holding a sensitive value', () => {
    expect(shouldConcealField(input('email'))).toBe(true)
    expect(shouldConcealField(input('text', 'ghp_FAKEfake0123456789FAKEfake0123456789ab'))).toBe(true)
  })

  it('leaves password fields (already dotted) and ordinary text alone', () => {
    expect(shouldConcealField(input('password', 'hunter2'))).toBe(false)
    expect(shouldConcealField(input('text', 'refactor the composer'))).toBe(false)
  })
})

describe('startStreamerOverlay', () => {
  it('marks the document while on and removes every trace when stopped', () => {
    const field = Object.assign(document.createElement('input'), { type: 'email', value: 'a@b.io' })
    document.body.append(field)

    const stop = startStreamerOverlay()

    expect(document.documentElement.getAttribute(STREAMER_ROOT_ATTR)).toBe('on')
    expect(field.hasAttribute(STREAMER_CONCEAL_ATTR)).toBe(true)

    stop()

    expect(document.documentElement.hasAttribute(STREAMER_ROOT_ATTR)).toBe(false)
    expect(field.hasAttribute(STREAMER_CONCEAL_ATTR)).toBe(false)
  })
})
