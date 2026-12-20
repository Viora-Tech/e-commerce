/**
 * The class names a piece of source can put on an element, read from its string literals, never
 * by running it: every word of a string, and for a word built from parts (`btn--${kind}`,
 * `'btn--' + kind`) a pattern that stands for every class of that shape.
 */
import ts from 'typescript'

/** Stands for a part only known when the code runs. */
export const HOLE = '\u0000'

const MOST_VALUES = 24

/** Every string `node` can be (`open ? ' is-open' : ''`), with `HOLE` for what is unknown. */
function valuesOf(node) {
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node)
  )
    return valuesOf(node.expression)
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text]
  if (ts.isConditionalExpression(node))
    return capped([...valuesOf(node.whenTrue), ...valuesOf(node.whenFalse)])
  if (ts.isTemplateExpression(node)) {
    let out = [node.head.text]
    for (const span of node.templateSpans)
      out = pairs(
        out,
        valuesOf(span.expression).map((value) => value + span.literal.text),
      )
    return out
  }
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind
    if (op === ts.SyntaxKind.PlusToken) return pairs(valuesOf(node.left), valuesOf(node.right))
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken)
      return capped([...valuesOf(node.left), ...valuesOf(node.right)])
    // `open && 'is-open'`: the left side prints as itself when it is not a string.
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return capped([HOLE, ...valuesOf(node.right)])
  }
  return [HOLE]
}

const capped = (values) => (values.length > MOST_VALUES ? [HOLE] : [...new Set(values)])
const pairs = (a, b) =>
  a.length * b.length > MOST_VALUES
    ? // Too many to list: keep the shape of each side, with a hole where they meet.
      [...a.map((x) => `${x}${HOLE}`), ...b.map((y) => `${HOLE}${y}`)]
    : capped(a.flatMap((x) => b.map((y) => x + y)))

const addWords = (text, into) => {
  for (const word of text.split(/\s+/)) if (word && word !== HOLE) into.add(word)
}

/** Adds the words of one string-like expression; false when `node` is not one. */
export function addTokens(node, into) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    addWords(node.text, into)
    // String.raw`[&_.x\\_\\_y]:p-0`: the class holds the backslashes.
    if (node.rawText) addWords(node.rawText, into)
    return true
  }
  if (
    ts.isTemplateExpression(node) ||
    (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken)
  ) {
    for (const value of valuesOf(node)) addWords(value, into)
    return true
  }
  return false
}

/**
 * Turns words into indexes of the stylesheet's classes. A pattern needs a fixed part of at least
 * two characters; one without (`${a}${b}`) says nothing, and its parts are literals elsewhere.
 */
export function matchClasses(words, classes) {
  const index = new Map(classes.map((name, i) => [name, i]))
  const out = new Set()
  for (const word of words) {
    if (!word.includes(HOLE)) {
      const hit = index.get(word)
      if (hit !== undefined) out.add(hit)
      continue
    }
    const parts = word.split(HOLE)
    if (parts.join('').replace(/[^A-Za-z]/g, '').length < 3) continue
    const source = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')
    const shape = new RegExp(`^${source}$`)
    classes.forEach((name, i) => {
      if (shape.test(name)) out.add(i)
    })
  }
  return out
}
