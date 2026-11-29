/**
 * SOURCE OF TRUTH: the Social posting caption guard — WHAT checks an AI-written social caption
 * for claims the store never made (a price, a discount or sale, stock running out, a delivery
 * promise) and shouting in ALL CAPS, and cleans hashtags / WHY a caption goes out in the
 * store's name to its followers; a figure or offer the model made up is a promise the shop
 * then has to keep. Pure and client-safe, so the admin preview and the worker judge alike.
 *
 * A claim is allowed only when the store's own text says the same: a price must be one of the
 * prices handed in (and only when "include price" is on), and an offer word must appear in the
 * product's own title or description.
 */

export type CaptionProblem = 'price' | 'discount' | 'stock' | 'delivery' | 'caps'

export type CaptionFacts = {
  /** The store's own words: title, description, collection. Claims found here are allowed. */
  sourceText: string
  /** Prices the caption may name, in paise; empty or `includePrice: false` means none. */
  pricesPaise: readonly number[]
  includePrice: boolean
}

/** ₹1,299 / Rs. 1299 / INR 1,299.00 / 1299 rupees. */
const MONEY =
  /(?:₹|\brs\.?|\binr)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)|\b([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:rupees|rs\b|\/-)/gi

const CLAIMS: Record<Exclude<CaptionProblem, 'price' | 'caps'>, RegExp[]> = {
  discount: [
    /\b\d{1,2}\s*%\s*(?:off|discount|cashback)\b/i,
    /\b(?:discount|discounted|coupon|promo ?code|cashback|clearance)\b/i,
    /\b(?:on|big|mega|festive|flash|season|end of season)\s+sale\b/i,
    /\bsale\s+(?:price|now|ends|is on|starts)\b/i,
    /\b(?:special|limited[-\s]time|festive|best|exclusive|launch|introductory)\s+(?:offer|deal|price)s?\b/i,
    /\b(?:lowest|offer)\s+price\b/i,
    /\bdeal\s+of\s+the\b/i,
    /\bbuy\s+\d+\s+get\b/i,
    /\b(?:bogo|flat\s+\d+)\b/i,
  ],
  stock: [
    /\bonly\s+\d+\s+(?:left|pieces?|units?|in stock)\b/i,
    /\b(?:limited|low)\s+(?:stock|quantity|quantities|pieces|edition)\b/i,
    /\b(?:selling|going)\s+fast\b/i,
    /\b(?:last|few)\s+(?:few\s+)?(?:pieces|units|left)\b/i,
    /\b(?:almost|nearly)\s+(?:gone|sold out)\b/i,
    /\bwhile\s+stocks?\s+last\b/i,
  ],
  delivery: [
    /\bfree\s+(?:shipping|delivery)\b/i,
    /\b(?:same|next)[-\s]day\b/i,
    /\bdelivered\s+(?:in|within)\s+\d+/i,
    /\b\d+\s*(?:-|to)?\s*\d*\s*days?\s+delivery\b/i,
    /\bcash\s+on\s+delivery\b|\bcod\b/i,
  ],
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** True when the store's own text makes the same claim, as whole words. */
const storeSays = (hit: string, sourceText: string) =>
  new RegExp(`\\b${escapeRegExp(hit)}\\b`, 'i').test(sourceText)

const amountPaise = (raw: string) => Math.round(Number(raw.replace(/,/g, '')) * 100)

/** Prices in `text` (paise) that are not among the allowed ones. */
function foreignPrices(text: string, facts: CaptionFacts): number[] {
  const allowed = new Set(facts.includePrice ? facts.pricesPaise : [])
  const found: number[] = []
  for (const m of text.matchAll(MONEY)) {
    const raw = m[1] ?? m[2]
    if (!raw) continue
    const paise = amountPaise(raw)
    if (Number.isFinite(paise) && !allowed.has(paise)) found.push(paise)
  }
  return found
}

/** A shouted word: five or more capitals that the store did not write that way itself. */
function shouts(text: string, sourceText: string): boolean {
  const words = text.match(/\b[A-Z]{5,}\b/g) ?? []
  return words.some((w) => !sourceText.includes(w))
}

/**
 * What is wrong with one caption, or an empty list. Claims are matched on the caption only;
 * a claim the store's own text makes too (a product called "Sale Edition") is fine.
 */
export function captionProblems(text: string, facts: CaptionFacts): CaptionProblem[] {
  const problems: CaptionProblem[] = []
  if (foreignPrices(text, facts).length) problems.push('price')
  for (const [kind, patterns] of Object.entries(CLAIMS) as [CaptionProblem, RegExp[]][]) {
    const claimed = patterns.some((p) => {
      const hit = p.exec(text)?.[0]
      return hit !== undefined && !storeSays(hit, facts.sourceText)
    })
    if (claimed) problems.push(kind)
  }
  if (shouts(text, facts.sourceText)) problems.push('caps')
  return problems
}

/** Hashtags that say nothing about the product (the top complaint about auto-post apps). */
const GENERIC_TAGS = new Set([
  'love',
  'instagood',
  'instadaily',
  'photooftheday',
  'follow',
  'followme',
  'like4like',
  'likeforlike',
  'tbt',
  'trending',
  'viral',
  'explore',
  'explorepage',
  'fyp',
  'reels',
  'shopping',
  'shop',
  'onlineshopping',
  'sale',
  'offer',
  'deal',
  'discount',
  'new',
  'newarrival',
  'newarrivals',
  'happy',
  'beautiful',
  'cute',
  'style',
  'instafashion',
])

/** Hashtags cleaned: no `#`, no spaces or punctuation, no generic ones, no repeats, at most `max`. */
export function cleanHashtags(tags: readonly string[], max: number): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of tags) {
    const tag = raw
      .replace(/^#+/, '')
      .replace(/[^\p{L}\p{N}_]/gu, '')
      .slice(0, 60)
    const key = tag.toLowerCase()
    if (!tag || /^\d+$/.test(tag) || GENERIC_TAGS.has(key) || seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length >= max) break
  }
  return out
}

/** Links are added by the app (Facebook, X) or left out (Instagram): the model's own go. */
export const stripUrls = (text: string) =>
  text
    .replace(/\bhttps?:\/\/\S+/gi, '')
    .replace(/\bwww\.\S+/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
