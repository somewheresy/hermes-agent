/**
 * Streamer Mode: hide personal and secret values on screen. Display-only and
 * length-preserving — every hidden character becomes `•` and whitespace survives, so
 * terminal layout and text wrapping are unchanged.
 *
 * Mirrors `agent/streamer_mask.py`; both run `tests/fixtures/streamer_mode/cases.json`.
 * Python additionally folds in the full secret redactor; the credential-shape rules
 * below (`assign`, `jsonSecret`, `urlUserinfo`, `urlToken`, `privateKey`) cover the same
 * shapes for surfaces that render without a Python round-trip.
 */

export const MASK_CHAR = '•'

export type SensitiveSpan = readonly [start: number, end: number]

interface Detector {
  readonly accept?: (raw: string) => boolean
  /** Capture group to mask; 0 masks the whole match. */
  readonly group?: number
  readonly kind: string
  readonly pattern: RegExp
}

const VISIBLE_IPS = new Set(['127.0.0.1', '0.0.0.0', '::', '::1', '255.255.255.255'])

const luhnOk = (raw: string): boolean => {
  const digits = [...raw].filter(c => c >= '0' && c <= '9').map(Number)

  if (digits.length < 13 || digits.length > 19) {
    return false
  }

  let total = 0

  digits.reverse().forEach((d, i) => {
    const doubled = i % 2 ? d * 2 : d
    total += doubled > 9 ? doubled - 9 : doubled
  })

  return total % 10 === 0
}

const ipv4Ok = (raw: string): boolean =>
  !VISIBLE_IPS.has(raw) && raw.split('.').every(octet => Number(octet) <= 255 && String(Number(octet)) === octet)

const ipv6Ok = (raw: string): boolean => {
  if (VISIBLE_IPS.has(raw) || !(raw.includes('::') || raw.split(':').length === 8)) {
    return false
  }

  // A compressed address still needs at least one non-decimal group or several groups, so
  // `12:30::` clock-ish fragments are rejected.
  return raw.split(':').filter(Boolean).length >= 2
}

const highEntropy = (raw: string): boolean =>
  /[a-z]/.test(raw) && /[A-Z]/.test(raw) && (raw.match(/\d/g)?.length ?? 0) >= 2

const TOKEN = 'A-Za-z0-9_\\-'
const SECRET_WORDS = '(?:api[_-]?key|apikey|secret|token|passw(?:or)?d|passwd|pwd|auth|credential|private[_-]?key)'

const DETECTORS: readonly Detector[] = [
  { kind: 'privateKey', pattern: /-----BEGIN[A-Z ]*PRIVATE KEY-----[\s\S]*?-----END[A-Z ]*PRIVATE KEY-----/g },
  { kind: 'email', pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g },
  { accept: ipv4Ok, kind: 'ipv4', pattern: /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.]*\d)/g },
  {
    accept: ipv6Ok,
    kind: 'ipv6',
    pattern: /(?<![\w:.])(?:[0-9A-Fa-f]{1,4}:){1,7}(?::|(?::[0-9A-Fa-f]{1,4}){1,7}|[0-9A-Fa-f]{1,4})(?![\w:])/g
  },
  { kind: 'mac', pattern: /(?<![\w:])(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}(?![\w:])/g },
  { accept: luhnOk, kind: 'card', pattern: /(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])/g },
  {
    group: 1,
    kind: 'cardLast4',
    pattern: /(?:ending(?: in)?|last ?(?:4|four)|(?:[•*xX]{2,}[ -]?){1,3}|(?:visa|mastercard|amex|discover)\s)\s*(\d{4})\b/gi
  },
  { kind: 'phone', pattern: /(?<![\w+])\+[1-9]\d{7,14}(?!\d)/g },
  { kind: 'phone', pattern: /(?<![\w(])(?:\(\d{3}\)\s?|\d{3}[-.])\d{3}[-.]\d{4}(?!\d)/g },
  {
    kind: 'secret',
    pattern: new RegExp(
      `(?<![${TOKEN}])(?:sk-(?:ant-|proj-)?|ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|glpat-|xox[abprs]-|` +
        `AKIA|ASIA|AIza|hf_|r8_|npm_|shpat_|pypi-|whsec_|[sprk]k_(?:live|test)_)[${TOKEN}.]{12,}`,
      'g'
    )
  },
  { kind: 'jwt', pattern: /eyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_\-=]{4,}){1,2}/g },
  { group: 1, kind: 'bearer', pattern: /\bbearer\s+([A-Za-z0-9._~+/-]{16,}=*)/gi },
  {
    group: 1,
    kind: 'assign',
    pattern: new RegExp(`\\b[A-Za-z0-9_.-]*${SECRET_WORDS}[A-Za-z0-9_.-]*\\s*[:=]\\s*['"]?(?!(?:bearer|basic)\\b)([^\\s'"]{4,})`, 'gi')
  },
  { group: 1, kind: 'jsonSecret', pattern: new RegExp(`"[A-Za-z0-9_.-]*${SECRET_WORDS}[A-Za-z0-9_.-]*"\\s*:\\s*"([^"]+)"`, 'gi') },
  { group: 1, kind: 'urlUserinfo', pattern: /[a-z][a-z0-9+.-]*:\/\/([^/\s:@]+:[^/\s@]+)@/gi },
  {
    group: 1,
    kind: 'urlToken',
    pattern: new RegExp(`[?&#](?:[A-Za-z0-9_-]*${SECRET_WORDS}[A-Za-z0-9_-]*|code|sig|signature|key)=([^&#\\s]+)`, 'gi')
  },
  {
    accept: highEntropy,
    kind: 'token',
    pattern: new RegExp(`(?<![${TOKEN}/.])[A-Za-z0-9_\\-+/]{24,}={0,2}(?![${TOKEN}])`, 'g')
  }
]

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[PX^_][^\u001b]*\u001b\\|[@-Z\\-_])/g

/** Sorted, merged `[start, end)` spans of `text` that Streamer Mode hides. */
export function findSensitiveSpans(text: string): SensitiveSpan[] {
  if (!text) {
    return []
  }

  const spans: [number, number][] = []

  for (const det of DETECTORS) {
    for (const m of text.matchAll(det.pattern)) {
      const group = det.group ?? 0
      const raw = m[group]

      if (!raw || (det.accept && !det.accept(raw))) {
        continue
      }

      const start = m.index + (group ? m[0].indexOf(raw) : 0)
      spans.push([start, start + raw.length])
    }
  }

  spans.sort((a, b) => a[0] - b[0])

  const merged: [number, number][] = []

  for (const [start, end] of spans) {
    const last = merged.at(-1)

    if (last && start <= last[1]) {
      last[1] = Math.max(last[1], end)
    } else {
      merged.push([start, end])
    }
  }

  return merged
}

const isSpace = (c: string) => /\s/.test(c)

function applySpans(text: string, spans: readonly SensitiveSpan[], index?: readonly number[]): string {
  const chars = text.split('')

  for (const [start, end] of spans) {
    for (let i = start; i < end; i++) {
      const pos = index ? index[i]! : i

      if (!isSpace(chars[pos]!)) {
        chars[pos] = MASK_CHAR
      }
    }
  }

  return chars.join('')
}

/** `text` with every sensitive span replaced character-for-character (UTF-16 units) by `•`. */
export function maskDisplay(text: string): string {
  const spans = findSensitiveSpans(text)

  return spans.length ? applySpans(text, spans) : text
}

/**
 * `maskDisplay` for terminal output: escape sequences are skipped while matching and left
 * intact, so colours, cursor moves and hyperlinks survive around the masked cells.
 */
export function maskAnsi(text: string): string {
  if (!text.includes('\u001b')) {
    return maskDisplay(text)
  }

  const index: number[] = []
  let plain = ''
  let pos = 0

  for (const m of text.matchAll(ANSI_RE)) {
    for (let i = pos; i < m.index; i++) {
      index.push(i)
      plain += text[i]
    }

    pos = m.index + m[0].length
  }

  for (let i = pos; i < text.length; i++) {
    index.push(i)
    plain += text[i]
  }

  const spans = findSensitiveSpans(plain)

  return spans.length ? applySpans(text, spans, index) : text
}
