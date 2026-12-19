/**
 * SOURCE OF TRUTH: what a product page says it works with — WHAT reads the page's "Works with" /
 * "Fits" / "Compatible with" lines and its "Does not work with" lines (`fitLists`) and finds the
 * shop's products those lines name (`namedOnPage`), in stock and best sellers first / WHY a dongle
 * page listed eight mice and the AI picked one plus a loose arm sleeve (18 Dec real run): the
 * products a part is made for are found in code and handed to the model as a short list to check,
 * so it does not have to spot model names in a list of 258 products. Pure.
 */

/** A heading over the models a part fits; text after it on the same line counts too. */
const WORKS_HEADING =
  /^(works with|compatible with|compatibility|fits|fits models|supported (models|mice|devices)|for use with)\b\s*:?\s*/i
const NOT_HEADING =
  /^(does(n['’]t| not) (work with|fit)|not compatible( with)?|incompatible( with)?|will not (work with|fit))\b\s*:?\s*/i
/** The next section of the page ends a list. */
const OTHER_HEADING =
  /^(note|notes|specifications?|specs|material|materials|in the box|package contents?|what['’]?s in the box|features|dimensions|warranty|cut|adhesive|thickness|shape|sensor|connection)\b/i
const MAX_LIST_LINES = 12
/** List lines are short; a longer one is the next paragraph. */
const LIST_LINE_MAX = 110

/** Sizes and filler say nothing about which model: "X2 v2 Mini" and "X2V2 Medium" are one model. */
const IGNORED = new Set([
  'the',
  'and',
  'or',
  'all',
  'with',
  'for',
  'mouse',
  'mice',
  'gaming',
  'wireless',
  'large',
  'medium',
  'mini',
  'small',
  'size',
  'sizes',
])

const hasDigit = (w: string) => /\d/.test(w)

/** Lower-case words with versions joined to the model ("X2 v2" and "X2V2" both read "x2v2"). */
function modelWords(text: string): string[] {
  const out: string[] = []
  for (const w of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (!w || IGNORED.has(w)) continue
    const last = out.length - 1
    if (/^v\d+$/.test(w) && last >= 0) out[last] = `${out[last]}${w}`
    else out.push(w)
  }
  return out
}

/**
 * The ways one listed model can appear in a title: as written, and without a leading brand
 * ("Pulsar X3" is also just "X3"). A model needs a number in it or two words, so "Mini", "eS"
 * or a lone brand never match half the shop.
 */
function modelForms(piece: string): string[][] {
  const w = modelWords(piece)
  const forms: string[][] = []
  if (w.length >= 2 || w.some(hasDigit)) forms.push(w)
  const [first, ...rest] = w
  if (first && !hasDigit(first) && rest.some(hasDigit)) forms.push(rest)
  return forms
}

/** One line of a list split into its models: "X2H Medium, Mini / Xlite v3 and X3". */
const pieces = (line: string) => line.split(/\s*(?:[,;/&]|\band\b)\s*/i).filter(Boolean)

export type FitLists = { works: string[][]; not: string[][] }

/** The models the page's works-with and does-not-work-with lines name, as word lists. */
export function fitLists(description: string): FitLists {
  const lists: FitLists = { works: [], not: [] }
  let mode: keyof FitLists | null = null
  let left = 0
  const add = (text: string) => {
    if (!mode) return
    for (const p of pieces(text)) lists[mode].push(...modelForms(p))
  }
  for (const raw of description.split('\n')) {
    const line = raw.replace(/^[-•*\s]+/, '').trim()
    if (!line) continue
    const not = line.match(NOT_HEADING)
    const works = not ? null : line.match(WORKS_HEADING)
    if (not || works) {
      mode = not ? 'not' : 'works'
      const rest = line.slice((not ?? works)?.[0].length ?? 0)
      add(rest)
      // "Works with: X2, X3" is the whole list; a bare heading opens one below it.
      left = rest ? 0 : MAX_LIST_LINES
      continue
    }
    if (!mode || left <= 0 || line.length > LIST_LINE_MAX || OTHER_HEADING.test(line)) {
      mode = null
      continue
    }
    left -= 1
    add(line)
  }
  return lists
}

/** True when the words of `form` appear one after another in `title`. */
function names(title: string[], form: string[]): boolean {
  if (!form.length || form.length > title.length) return false
  for (let i = 0; i + form.length <= title.length; i++) {
    if (form.every((w, j) => title[i + j] === w)) return true
  }
  return false
}

type Named = { id: string; title: string; sold?: number; preorder?: boolean }

/**
 * The products the page's works-with lines name, never one its does-not-work lines name, in stock
 * first, then most sold, then in list order. Model names are matched word for word, so "X2" does
 * not name an "X2 v3" and "X2H" does not name an "X2H v3"; the model still checks each against
 * the page, since a title can carry a listed name and be another model.
 */
export function namedOnPage<T extends Named>(
  product: { id: string; description: string },
  candidates: readonly T[],
  max = 8,
): T[] {
  const { works, not } = fitLists(product.description)
  if (!works.length) return []
  return candidates
    .map((c, i) => ({ c, i, words: modelWords(c.title) }))
    .filter(
      ({ c, words }) =>
        c.id !== product.id &&
        works.some((f) => names(words, f)) &&
        !not.some((f) => names(words, f)),
    )
    .sort(
      (a, b) =>
        Number(a.c.preorder ?? false) - Number(b.c.preorder ?? false) ||
        (b.c.sold ?? 0) - (a.c.sold ?? 0) ||
        a.i - b.i,
    )
    .slice(0, max)
    .map(({ c }) => c)
}
