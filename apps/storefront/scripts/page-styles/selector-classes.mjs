/**
 * Which class names a selector needs before it can match anything. `.a .b:hover` needs a and b;
 * `:is(.a, .b) p` needs a or b; `p`, `:root` and `[data-open]` need none; what stands in `:not()`
 * is not needed. The answer is a list of alternatives, each a list of classes needed together.
 * An empty alternative means "can always match", so the rule is always kept.
 */

/** Too many combinations to list: treated as "can always match". */
const MOST = 64
const ANY = [[]]

const isIdent = (c) => /[A-Za-z0-9_-]/.test(c) || c.charCodeAt(0) > 127

/** Reads an identifier at `i`, its CSS escapes resolved: `[name, next index]`. */
function readIdent(text, start) {
  let i = start
  let name = ''
  while (i < text.length) {
    const c = text[i]
    if (c === '\\') {
      const hex = /^[0-9a-fA-F]{1,6}/.exec(text.slice(i + 1, i + 7))
      if (hex) {
        name += String.fromCodePoint(Number.parseInt(hex[0], 16))
        i += 1 + hex[0].length
        if (/\s/.test(text[i] ?? '')) i++
      } else {
        name += text[i + 1] ?? ''
        i += 2
      }
    } else if (isIdent(c)) {
      name += c
      i++
    } else break
  }
  return [name, i]
}

/** The index after the bracket that closes the one at `open`. */
function closing(text, open) {
  const pairs = { '(': ')', '[': ']' }
  const stack = []
  for (let i = open; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') i++
    else if (c === '"' || c === "'") {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++
    } else if (pairs[c] && (stack.length === 0 || stack.at(-1) !== ']')) stack.push(pairs[c])
    else if (c === stack.at(-1)) {
      stack.pop()
      if (stack.length === 0) return i + 1
    }
  }
  return text.length
}

/** A selector list cut at its top-level commas. */
export function splitSelectors(text) {
  const out = []
  let from = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') i++
    else if (c === '(' || c === '[') i = closing(text, i) - 1
    else if (c === ',') {
      out.push(text.slice(from, i))
      from = i + 1
    }
  }
  out.push(text.slice(from))
  return out
}

/** Both needed: every pairing of two lists of alternatives. */
function both(a, b) {
  if (a.length * b.length > MOST) return ANY
  return a.flatMap((x) => b.map((y) => [...new Set([...x, ...y])]))
}

/** Pseudo-classes whose argument has to match something, so its classes are needed too. */
const NEEDS_ARGUMENT = new Set(['is', 'where', 'has', 'host', 'host-context', '-webkit-any'])

/** The alternatives for one selector (no top-level commas). */
function selectorAlternatives(text) {
  let needed = [[]]
  for (let i = 0; i < text.length; ) {
    const c = text[i]
    if (c === '.') {
      const [name, next] = readIdent(text, i + 1)
      if (name) needed = both(needed, [[name]])
      i = Math.max(next, i + 1)
    } else if (c === '[') i = closing(text, i)
    else if (c === ':') {
      const [name, next] = readIdent(text, i + (text[i + 1] === ':' ? 2 : 1))
      i = Math.max(next, i + 1)
      if (text[i] === '(') {
        const end = closing(text, i)
        if (NEEDS_ARGUMENT.has(name))
          needed = both(needed, classAlternatives(text.slice(i + 1, end - 1)))
        i = end
      }
    } else if (c === '\\') i += 2
    else i++
  }
  return needed
}

/** The alternatives for a whole selector list; a list with an empty one can always match. */
export function classAlternatives(text) {
  const all = splitSelectors(text).flatMap(selectorAlternatives)
  return all.length > MOST || all.some((a) => a.length === 0) ? ANY : all
}
