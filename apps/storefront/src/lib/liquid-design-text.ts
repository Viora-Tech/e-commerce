/**
 * Customize's canvas, our own theme: a text setting typed into shows at once (`theme-design:text`),
 * before the section is drawn again on the server. The words are changed in place in the section's
 * text nodes, only where the match is unambiguous, so nothing else on the page can change by
 * mistake: React later writes the same words over them when the section's new render arrives.
 * Browser only.
 */

/** Words shorter than this are too likely to match something else. */
const MIN_MATCH = 2

/** The text nodes of a rich-text value (`<p>Hi <b>there</b></p>`), in order. */
function textsOf(doc: Document, html: string): { skeleton: string; texts: string[] } {
  const holder = doc.createElement('template')
  holder.innerHTML = html
  const texts: string[] = []
  const walker = doc.createTreeWalker(holder.content, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    texts.push(node.nodeValue ?? '')
    node.nodeValue = ''
  }
  return { skeleton: holder.innerHTML, texts }
}

/**
 * The words that changed between two values of one setting, as [before, after] pairs: the whole
 * value for plain text; for rich text, each text node that changed while the tags stayed the same
 * (bold added, a paragraph split … need the section's real render, so nothing is returned).
 */
export function textPairs(doc: Document, from: string, to: string): [string, string][] {
  if (from === to) return []
  if (!from.includes('<') && !to.includes('<')) return [[from, to]]
  const before = textsOf(doc, from)
  const after = textsOf(doc, to)
  if (before.skeleton !== after.skeleton || before.texts.length !== after.texts.length) return []
  return before.texts.flatMap((text, i): [string, string][] => {
    const next = after.texts[i] ?? ''
    return text === next ? [] : [[text, next]]
  })
}

/**
 * Changes `from` to `to` in the one text node under `root` that holds exactly those words
 * (surrounding spaces kept). True when it did; false when there is no such node or more than one.
 */
export function patchText(root: Element, from: string, to: string): boolean {
  const words = from.trim()
  if (words.length < MIN_MATCH) return false
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let match: Text | null = null
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if ((node.nodeValue ?? '').trim() !== words) continue
    if (match) return false
    match = node as Text
  }
  if (!match) return false
  const value = match.nodeValue ?? ''
  const start = value.indexOf(words)
  match.nodeValue = value.slice(0, start) + to.trim() + value.slice(start + words.length)
  return true
}
