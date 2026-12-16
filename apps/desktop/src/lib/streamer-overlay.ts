/**
 * Streamer Mode's paint-time mask for the whole window.
 *
 * Text is never rewritten: React owns the DOM, and copy/paste, editing and the agent keep the
 * real values. Instead every sensitive span becomes a Range in one CSS Custom Highlight
 * (`::highlight(hermes-streamer)` in styles.css paints it as a solid bar), recomputed for just
 * the elements a mutation touched, inside the MutationObserver callback: a microtask, so before
 * the frame that would first show the value. Detection is `@hermes/shared/streamer-mode`
 * plus a trailing credential-prefix rule, so a key still streaming in is covered from its first
 * recognisable characters instead of only once it is complete.
 *
 * Form controls render their value outside the DOM, where highlights do not reach: a field
 * holding a sensitive value (or meant for one: email inputs) gets `data-streamer-conceal`,
 * which styles.css blurs. Whole surfaces whose every value is sensitive (billing, sign-in
 * history, keys) carry `data-streamer-sensitive` and are blurred outright.
 */

import { findSensitiveSpans } from '@hermes/shared/streamer-mode'

export const STREAMER_HIGHLIGHT = 'hermes-streamer'
export const STREAMER_ROOT_ATTR = 'data-streamer-mode'
export const STREAMER_CONCEAL_ATTR = 'data-streamer-conceal'

const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA'])

// A known credential prefix running to the end of a text node: the rest of the key has not
// streamed in (or sits in the next node) yet.
const PARTIAL_CREDENTIAL =
  /(?<![A-Za-z0-9_-])(?:sk-|ghp_|gho_|ghu_|ghs_|github_pat_|glpat-|xox[abprs]-|AKIA|AIza|hf_|eyJ|[sprk]k_(?:live|test)_)[A-Za-z0-9_\-.]*$/

const INPUT_CONCEAL_TYPES = new Set(['email', 'tel'])

interface Piece {
  readonly node: Text
  readonly start: number
}

/** Ranges covering the sensitive spans of `el`'s direct text children, read as one string so a
 *  value React split across adjacent text nodes is still found whole. */
export function sensitiveRangesFor(el: Element): Range[] {
  if (SKIPPED_TAGS.has(el.tagName)) {
    return []
  }

  const pieces: Piece[] = []
  let text = ''

  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      pieces.push({ node: child as Text, start: text.length })
      text += (child as Text).data
    }
  }

  if (!text.trim()) {
    return []
  }

  const spans: [number, number][] = findSensitiveSpans(text).map(([s, e]) => [s, e])
  const partial = PARTIAL_CREDENTIAL.exec(text)

  if (partial) {
    spans.push([partial.index, text.length])
  }

  const locate = (offset: number): [Text, number] => {
    let hit = pieces[0]!

    for (const piece of pieces) {
      if (piece.start <= offset) {
        hit = piece
      }
    }

    return [hit.node, Math.min(offset - hit.start, hit.node.data.length)]
  }

  return spans.map(([start, end]) => {
    const range = document.createRange()
    range.setStart(...locate(start))
    range.setEnd(...locate(end))

    return range
  })
}

export function shouldConcealField(field: HTMLInputElement | HTMLTextAreaElement): boolean {
  if (field instanceof HTMLInputElement) {
    if (field.type === 'password' || field.type === 'hidden') {
      return false
    }

    if (INPUT_CONCEAL_TYPES.has(field.type) || /email|tel|cc-/.test(field.autocomplete)) {
      return true
    }
  }

  return findSensitiveSpans(field.value).length > 0
}

const textParents = (root: Node, into: Set<Element>) => {
  if (root.nodeType === Node.TEXT_NODE) {
    if (root.parentElement) {
      into.add(root.parentElement)
    }

    return
  }

  if (!(root instanceof Element) && root !== document) {
    return
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement) {
      into.add(node.parentElement)
    }
  }
}

const FIELD_SELECTOR = 'input, textarea'
// React assigns controlled values as properties, which no mutation or input event reports.
const FIELD_POLL_MS = 750

/** Start masking `document`; returns the stop function, which removes every trace. */
export function startStreamerOverlay(): () => void {
  const root = document.documentElement
  root.setAttribute(STREAMER_ROOT_ATTR, 'on')

  const registry = typeof CSS !== 'undefined' && 'highlights' in CSS ? CSS.highlights : null
  const highlight = registry ? new Highlight() : null
  const owned = new Map<Element, Range[]>()
  const pending = new Set<Element>()

  if (registry && highlight) {
    registry.set(STREAMER_HIGHLIGHT, highlight)
  }

  const rescan = (el: Element) => {
    for (const range of owned.get(el) ?? []) {
      highlight?.delete(range)
    }

    const ranges = el.isConnected ? sensitiveRangesFor(el) : []

    if (ranges.length) {
      owned.set(el, ranges)
      ranges.forEach(range => highlight?.add(range))
    } else {
      owned.delete(el)
    }
  }

  const checkField = (field: HTMLInputElement | HTMLTextAreaElement) =>
    field.toggleAttribute(STREAMER_CONCEAL_ATTR, shouldConcealField(field))

  const checkFields = (scope: ParentNode = document) =>
    scope.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(FIELD_SELECTOR).forEach(checkField)

  const flush = () => {
    for (const el of owned.keys()) {
      if (!el.isConnected) {
        rescan(el)
      }
    }

    pending.forEach(rescan)
    pending.clear()
  }

  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'characterData') {
        textParents(record.target, pending)
      } else {
        if (record.target instanceof Element) {
          pending.add(record.target)
        }

        record.addedNodes.forEach(node => {
          textParents(node, pending)

          if (node instanceof Element) {
            checkFields(node)
          }
        })
      }
    }

    flush()
  })

  const onInput = (event: Event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
      checkField(event.target)
    }
  }

  textParents(document.body, pending)
  flush()
  checkFields()
  observer.observe(document.body, { characterData: true, childList: true, subtree: true })
  document.addEventListener('input', onInput, true)
  const poll = window.setInterval(() => checkFields(), FIELD_POLL_MS)

  return () => {
    observer.disconnect()
    document.removeEventListener('input', onInput, true)
    window.clearInterval(poll)

    registry?.delete(STREAMER_HIGHLIGHT)
    owned.clear()
    root.removeAttribute(STREAMER_ROOT_ATTR)
    document.querySelectorAll(`[${STREAMER_CONCEAL_ATTR}]`).forEach(el => el.removeAttribute(STREAMER_CONCEAL_ATTR))
  }
}
