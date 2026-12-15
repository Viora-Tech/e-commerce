/**
 * SOURCE OF TRUTH: the first mistake in a Custom CSS box (Figma frame 60), said as one line
 * ("Line 3: missing ; after "balance""). A small reader rather than a parser: it finds what
 * merchants get wrong (a forgotten `;`, `:` or brace, plain words, an open quote or comment) and
 * leaves every property and value to the browser. Pure.
 */
export type CssProblem = {
  line: number
  kind: 'semicolon' | 'colon' | 'value' | 'unclosed' | 'extra' | 'quote' | 'comment' | 'text'
  /** The word the mistake follows, for the message. */
  near: string
}

type Line = { text: string; line: number }

const STARTS_PROPERTY = /^(--[\w-]+|-?[a-z][a-z-]*)\s*:(?!:)/i
/** `color: red`, not the selector `a:hover`: a value sits after a space. */
const IS_DECLARATION = /^(--[\w-]+|-?[a-z][a-z-]*)\s*:\s+\S/i

/** Values that list property names or areas over several lines, so a bare word is no mistake. */
const LIST_VALUE = /^(transition|will-change|grid|font)/i

const lastWord = (text: string) => text.trim().split(/\s+/).at(-1) ?? ''

/** Comments blanked out (line breaks kept) and quoted text masked, or the one left open. */
function masked(css: string): { text: string } | { problem: CssProblem } {
  let out = ''
  let line = 1
  for (let i = 0; i < css.length; i++) {
    const c = css[i] as string
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      if (end < 0) return { problem: { line, kind: 'comment', near: '/*' } }
      const breaks = css.slice(i, end).split('\n').length - 1
      out += '\n'.repeat(breaks)
      line += breaks
      i = end + 1
    } else if (c === '"' || c === "'") {
      let end = i + 1
      while (end < css.length && css[end] !== c && css[end] !== '\n')
        end += css[end] === '\\' ? 2 : 1
      if (css[end] !== c) return { problem: { line, kind: 'quote', near: c } }
      out += `"${'x'.repeat(Math.max(0, end - i - 1))}"`
      i = end
    } else {
      if (c === '\n') line++
      out += c
    }
  }
  return { text: out }
}

/** A statement's own lines, the first starting at `line`; `(…)` over several lines counts as one. */
function linesOf(text: string, line: number): Line[] {
  const lines: Line[] = []
  let depth = 0
  for (const [i, raw] of text.split('\n').entries()) {
    const inside = depth > 0
    for (const c of raw) depth += c === '(' ? 1 : c === ')' ? -1 : 0
    const last = lines.at(-1)
    if (inside && last) last.text += raw
    else if (raw.trim()) lines.push({ text: raw.trim(), line: line + i })
  }
  return lines
}

/**
 * A property written without its `:` (`color red`), by the names merchants use most. Not `top`,
 * `left` and the like: a `background` over two lines can start its second one with them.
 */
const FORGOT_COLON =
  /^(--[\w-]+|(?:background|border|margin|padding|font|text|letter|line|max|min|grid|flex|align|justify|object|box|white|word|z|row|column|overflow|transition|animation|outline|list|aspect)(?:-[a-z]+)+|color|background|border|margin|padding|font|width|height|display|position|opacity|gap|inset|transform|transition|animation|overflow|cursor|visibility|filter)\s+[^:]+$/i

/** A line that a new property follows without a `;` between them. */
function missingSemicolon(lines: Line[], nextIsRule: boolean): CssProblem | null {
  for (const [i, { text, line }] of lines.entries()) {
    const next = lines[i + 1]
    if (!next || text.endsWith(',') || !IS_DECLARATION.test(lines[0]?.text ?? '')) continue
    if (
      STARTS_PROPERTY.test(next.text) ||
      (FORGOT_COLON.test(next.text) && !LIST_VALUE.test(lines[0]?.text ?? '')) ||
      (nextIsRule && i === lines.length - 2)
    )
      return { line, kind: 'semicolon', near: lastWord(text) }
  }
  return null
}

/** `nested`: a section's CSS, where a bare `color: red;` styles the section itself. */
export function cssProblem(css: string, { nested }: { nested: boolean }): CssProblem | null {
  const read = masked(css)
  if ('problem' in read) return read.problem
  const open: number[] = []
  let start = 0
  let startLine = 1
  let line = 1
  let parens = 0

  const declaration = (text: string): CssProblem | null => {
    const lines = linesOf(text, startLine)
    const [first] = lines
    if (!first || first.text.startsWith('@')) return null
    const missing = missingSemicolon(lines, false)
    if (missing) return missing
    if (open.length === 0 && !nested) return { line: first.line, kind: 'text', near: first.text }
    if (!STARTS_PROPERTY.test(first.text)) {
      const plain = !/^-?[a-z-]+(\s|$)/.test(first.text) || first.text.split(/\s+/).length > 4
      return {
        line: first.line,
        kind: plain ? 'text' : 'colon',
        near: first.text.split(/\s+/)[0] ?? '',
      }
    }
    if (/:\s*$/.test(lines.map((l) => l.text).join(' ')))
      return { line: first.line, kind: 'value', near: first.text }
    return null
  }

  const { text } = read
  for (let i = 0; i <= text.length; i++) {
    const c = text[i]
    if (c === '(') parens++
    if (c === ')') parens = Math.max(0, parens - 1)
    // A `;` inside brackets belongs to the value (`url(data:…;base64,…)`).
    const ends = c === undefined || c === '{' || c === '}' || (c === ';' && parens === 0)
    if (ends) {
      const statement = text.slice(start, i)
      const problem =
        c === '{' ? missingSemicolon(linesOf(statement, startLine), true) : declaration(statement)
      if (problem) return problem
      if (c === '{') open.push(line)
      if (c === '}' && open.pop() === undefined) return { line, kind: 'extra', near: '}' }
      start = i + 1
      startLine = line
      parens = 0
    }
    if (c === '\n') line++
  }
  const unclosed = open.at(-1)
  return unclosed === undefined ? null : { line: unclosed, kind: 'unclosed', near: '{' }
}
