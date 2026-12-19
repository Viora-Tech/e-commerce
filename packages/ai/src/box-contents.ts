/**
 * SOURCE OF TRUTH: what a product page says is in the box — WHAT finds those lines in the page
 * text (`boxLines`) and tells whether another product is one of them (`inTheBox`) / WHY the cart
 * must not offer a dongle for a mouse that ships with one; this is the check that does not depend
 * on a model reading the page correctly. Pure.
 */

/** A heading over a list of contents: "Package content", "What's in the box", "Included". */
const HEADING =
  /^(what['’]?s (in the box|included)|in the box|(box|package|packaging) (contents?|includes?)|included( in the box)?|contents?)\s*:?$/i
/** A line or sentence that itself says something is included. */
const SAYS_SO =
  /\b(in the box|box contents?|package contents?|comes with|ships with|included?s?)\b/i
/** "not included", "sold separately": the opposite. */
const NOT_INCLUDED =
  /\b(not included|not in the box|sold separately|does(n['’]t| not) (come|ship))\b/i

/** Contents lists are short lines; a longer one is the next paragraph. */
const ITEM_MAX = 110
const MAX_ITEMS = 12

/** The page's lines about what comes in the box, as written. */
export function boxLines(description: string): string[] {
  const lines = description
    .split('\n')
    .map((l) => l.replace(/^[-•*\s]+/, '').trim())
    .filter(Boolean)
  const out: string[] = []
  let listing = 0
  for (const line of lines) {
    if (HEADING.test(line)) {
      listing = MAX_ITEMS
      continue
    }
    if (listing > 0 && line.length <= ITEM_MAX) {
      listing -= 1
      // "Note", "Shape": the next heading ends the list.
      if (!/\s/.test(line) && out.length) listing = 0
      else if (!NOT_INCLUDED.test(line)) out.push(line)
      continue
    }
    listing = 0
    for (const sentence of line.split(/(?<=[.!?;])\s+/)) {
      if (SAYS_SO.test(sentence) && !NOT_INCLUDED.test(sentence)) out.push(sentence)
    }
  }
  return [...new Set(out)]
}

const STOP = new Set(['the', 'a', 'an', 'and', 'for', 'with', 'of', 'in', 'to', 'x', 'by'])

/** Words that matter, lower case, plurals folded so "dongles" and "dongle" match. */
const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}.]+/u)
    .map((w) => w.replace(/^\.+|\.+$/g, ''))
    .filter((w) => w && !STOP.has(w))
    .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w))

/**
 * The in-the-box line that names `title`, or null. Every word of the title must be in that one
 * line, apart from words the product's own title has (a Pulsar mouse's "8K dongle" is the "Pulsar
 * 8K Dongle"), and at least two must be left: one common word is not enough to call it the same.
 */
export function inTheBox(
  title: string,
  product: { title: string; description: string },
): string | null {
  const own = new Set(words(product.title))
  const wanted = [...new Set(words(title))].filter((w) => !own.has(w))
  if (wanted.length < 2) return null
  for (const line of boxLines(product.description)) {
    const has = new Set(words(line))
    if (wanted.every((w) => has.has(w))) return line
  }
  return null
}
