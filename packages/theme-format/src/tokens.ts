/** The small tokenizer of one front matter line (docs/theme-format.md §1). Pure. */

export type Token =
  | { kind: 'string'; value: string; col: number; end: number }
  | { kind: 'number'; value: number; col: number; end: number }
  | { kind: 'word'; value: string; col: number; end: number }
  | { kind: 'punct'; value: ':' | ',' | '(' | ')' | '=' | '..'; col: number; end: number }

export type TokenError = { col: number; message: string }

/** `text` without its `#` comment. A `#` counts only at the start or after a space, outside quotes. */
export function stripComment(text: string): string {
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted && c === '\\') i++
    else if (c === '"') quoted = !quoted
    else if (!quoted && c === '#' && (i === 0 || /\s/.test(text[i - 1] ?? '')))
      return text.slice(0, i)
  }
  return text
}

const ESCAPES: Record<string, string> = { '"': '"', '\\': '\\', n: '\n', t: '\t' }

/** The tokens of `text`; columns are 0-based offsets into `text`. Stops at the first error. */
export function tokenize(text: string): { tokens: Token[]; error?: TokenError } {
  const tokens: Token[] = []
  let i = 0
  while (i < text.length) {
    const c = text[i] as string
    if (c === ' ' || c === '\t') {
      i++
      continue
    }
    const col = i
    if (c === '"') {
      let out = ''
      i++
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\') {
          const e = ESCAPES[text[i + 1] ?? '']
          if (e === undefined)
            return {
              tokens,
              error: {
                col: i,
                message:
                  'Unknown escape. Inside quotes use \\" for a quote, \\\\ for a backslash or \\n for a new line.',
              },
            }
          out += e
          i += 2
        } else out += text[i++]
      }
      if (i >= text.length)
        return {
          tokens,
          error: { col, message: 'This text has no closing quote ("). Add one at the end.' },
        }
      i++
      tokens.push({ kind: 'string', value: out, col, end: i })
      continue
    }
    if (text.startsWith('..', i)) {
      tokens.push({ kind: 'punct', value: '..', col, end: i + 2 })
      i += 2
      continue
    }
    if (':,()='.includes(c)) {
      tokens.push({ kind: 'punct', value: c as ':', col, end: i + 1 })
      i++
      continue
    }
    const num = /^-?\d+(?:\.\d+)?(?![A-Za-z_])/.exec(text.slice(i))
    if (num) {
      tokens.push({ kind: 'number', value: Number(num[0]), col, end: i + num[0].length })
      i += num[0].length
      continue
    }
    const word = /^[A-Za-z_0-9][A-Za-z0-9_-]*/.exec(text.slice(i))
    if (word) {
      tokens.push({ kind: 'word', value: word[0], col, end: i + word[0].length })
      i += word[0].length
      continue
    }
    return {
      tokens,
      error: { col, message: `"${c}" is not expected here. Put text in double quotes.` },
    }
  }
  return { tokens }
}
