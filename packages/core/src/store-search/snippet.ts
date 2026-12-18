/** SOURCE OF TRUTH: store search snippets — WHAT: `searchSnippet` (the lines of a found text that share the most words with the question, in their own order, cut to size), `wordMatches` and `scrubContact` / WHY: Ask AI and Inbox AI quote what the snippet shows, so it must carry the answer (the warranty line, not the first line of a long description) and never a shopper's phone or email. Pure: no database. */

/** Longest snippet handed to the AI for one hit. */
export const SNIPPET_MAX = 480
/** Snippet when no line names a question word (a title-only match). */
const LEAD_MAX = 280

/**
 * Whether `word` (lower case, from the text) is the question's `lexeme` (a Postgres English
 * stem: "warranti", "mous", "polici"). Stems drop or change the ending, so compare all but
 * the last letter, and at least four.
 */
export function wordMatches(word: string, lexeme: string): boolean {
  if (lexeme.length <= 3) return word === lexeme
  const k = Math.max(4, lexeme.length - 1)
  return word.slice(0, k) === lexeme.slice(0, k)
}

function lineScore(line: string, lexemes: readonly string[]): number {
  const words = line.toLowerCase().split(/[^\p{L}\p{N}]+/u)
  return lexemes.filter((l) => words.some((w) => wordMatches(w, l))).length
}

/** Lines, then sentences inside long lines, so one long paragraph still gives a short quote. */
function pieces(text: string): string[] {
  return text
    .replace(/<\/?[a-z][^>]*>/gi, '\n')
    .split(/\n+/)
    .flatMap((line) => (line.length > 240 ? line.split(/(?<=[.!?])\s+/) : [line]))
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

/**
 * The best lines of `text` for a question: lines that name the most question words first,
 * shown in the text's own order and joined with " ... " where lines were skipped, at most
 * `max` characters. No line names a word: the opening of the text.
 */
export function searchSnippet(
  text: string,
  lexemes: readonly string[],
  max: number = SNIPPET_MAX,
): string {
  const all = pieces(text)
  if (all.length === 0) return ''
  const scored = all.map((line, i) => ({ line, i, s: lineScore(line, lexemes) }))
  const ranked = scored.filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.i - b.i)
  if (ranked.length === 0) return cut(all.join(' '), Math.min(max, LEAD_MAX))
  const picked: typeof ranked = []
  let used = 0
  for (const x of ranked) {
    if (used + x.line.length > max && picked.length > 0) continue
    picked.push(x)
    used += x.line.length + 5
    if (used >= max) break
  }
  picked.sort((a, b) => a.i - b.i)
  let out = ''
  let last = -1
  for (const x of picked) {
    if (out) out += x.i === last + 1 ? ' ' : ' ... '
    out += x.line
    last = x.i
  }
  return cut(out, max)
}

function cut(text: string, max: number): string {
  if (text.length <= max) return text
  const head = text.slice(0, max - 3)
  const space = head.lastIndexOf(' ')
  return `${space > max * 0.6 ? head.slice(0, space) : head}...`
}

/** Phone numbers and emails a shopper typed never reach the AI from a past chat. */
export function scrubContact(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email hidden]')
    .replace(/\+?\d[\d\s-]{6,}\d/g, '[number hidden]')
}
