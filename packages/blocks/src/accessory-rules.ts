/**
 * SOURCE OF TRUTH KEYWORDS: accessory rules, what goes with what, accessories tick list
 * WHAT:  Which accessories a product page offers to tick: the merchant's picks first, then one
 *        item per word of the first rule that fits the product, in the accessories collection's
 *        own order, in stock only.
 * WHY:   Accessories carry no "fits this model" data, so the merchant writes it once as rules
 *        over collections and words in titles (the Waimers theme's `product-add-ons.liquid`).
 * WHERE: The Accessories block (`sections/kit-added/product.tsx`); the storefront's loader
 *        (`apps/storefront/src/lib/accessories.ts`) reads the products. Pure.
 */

export type AccessoryRule = {
  /** The product is in this collection (its handle); blank fits any product. */
  collection: string
  /** Its title has one of these, split by commas; blank fits any title. */
  titleHas: string
  /** …and none of these. */
  titleNot: string
  /** First, the first item in stock of this collection. */
  alsoFrom: string
  /** What to offer, one item per entry; `a/b` takes either word. */
  words: string
}

/** What the Accessories block asks the storefront for. */
export type AccessoriesQuery = {
  productId: string
  handle: string
  title: string
  picks: string[]
  collection: string
  rules: AccessoryRule[]
  never: string
  limit: number
}

export type AccessoryCandidate = { handle: string; title: string; inStock: boolean }

const list = (text: string, by = ',') =>
  text
    .split(by)
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean)
const lower = (text: string) => ` ${text.toLowerCase()} `
const hasAny = (title: string, words: string[]) => words.some((w) => title.includes(w))

/** The first rule whose collection and title words fit the product. */
export function ruleFor(
  rules: readonly AccessoryRule[],
  product: { title: string; collections: readonly string[] },
): AccessoryRule | null {
  const title = lower(product.title)
  return (
    rules.find((r) => {
      const has = list(r.titleHas)
      return (
        (!r.collection || product.collections.includes(r.collection)) &&
        (has.length === 0 || hasAny(title, has)) &&
        !hasAny(title, list(r.titleNot))
      )
    }) ?? null
  )
}

/**
 * Titles never offered, one per line: every word of the line must be in the accessory's title.
 * Words after a bar limit the line to products with one of them in their title
 * ("wraith sleeve | pulsar").
 */
function barred(never: string, productTitle: string, accessory: string): boolean {
  const title = lower(accessory)
  return list(never, '\n').some((line) => {
    const [words = '', only = ''] = line.split('|')
    const limits = list(only)
    if (limits.length > 0 && !hasAny(lower(productTitle), limits)) return false
    const all = list(words, ' ')
    return all.length > 0 && all.every((w) => title.includes(w))
  })
}

/** The handles to offer, best first, never more than `limit` and never the product itself. */
export function pickAccessories({
  product,
  rule,
  picks,
  alsoFrom,
  accessories,
  never,
  limit,
}: {
  product: { handle: string; title: string }
  rule: AccessoryRule | null
  /** The merchant's picks, in order. */
  picks: readonly AccessoryCandidate[]
  /** The products of the rule's `alsoFrom` collection. */
  alsoFrom: readonly AccessoryCandidate[]
  /** The accessories collection, in its order. */
  accessories: readonly AccessoryCandidate[]
  never: string
  limit: number
}): string[] {
  const out: string[] = []
  const take = (c: AccessoryCandidate | undefined) => {
    if (c && out.length < limit) out.push(c.handle)
  }
  const free = (c: AccessoryCandidate) =>
    c.inStock && c.handle !== product.handle && !out.includes(c.handle)

  for (const pick of picks) if (free(pick)) take(pick)
  take(alsoFrom.find(free))

  const slots = list(rule?.words ?? '').map((entry) => list(entry, '/'))
  const filled = new Set<number>()
  for (const item of accessories) {
    if (out.length >= limit) break
    if (!free(item) || barred(never, product.title, item.title)) continue
    // Its first word that fits decides: a second item for a filled slot is left out.
    const slot = slots.findIndex((words) => hasAny(lower(item.title), words))
    if (slot < 0 || filled.has(slot)) continue
    filled.add(slot)
    take(item)
  }
  return out
}
