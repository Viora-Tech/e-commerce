/**
 * SOURCE OF TRUTH: discount codes in the Inbox AI prompts — WHAT the ACTIVE DISCOUNTS block the
 * staff reply drafts (inbox-assist.ts) and the shopper chat's AI agent (inbox-agent.ts) read, its
 * rule line, and `namesCode` (does a text name a code) / WHY both AIs only knew the codes that
 * happened to sit in old team replies or policies, so they offered stale codes and missed the
 * current sale (owner, 1 Jan 2027: the HOLIDAY code was unknown). The block lists every code any
 * shopper may use right now with its real terms, so a code found anywhere else never wins.
 * apps/api-rs/src/procs/inbox_ai.rs copies these lines byte for byte.
 */
import { guardData } from './guard-text'

/** A code any shopper may use now (picked by core's `inboxAiDiscounts`), with its terms. */
export type InboxAiDiscount = {
  /** Upper-cased, as stored. */
  code: string
  /** `products`, `order`, `bxgy`, `shipping`, `combo` or `gift` (the Discounts app's types). */
  type: string
  /** `percent` (value in basis points), `fixed` (value in paise) or `free_shipping`. */
  method: string
  value: number
  /** A different amount for each product (only the amount differs; it still applies to `targets`). */
  perProductValues: boolean
  /** `all`, `products` or `collections`. */
  appliesTo: string
  /** Titles of the products or collections it is limited to, in the discount's order (at most 5). */
  targets: string[]
  /** How many more products or collections it covers beyond `targets`. */
  moreTargets: number
  minSubtotalPaise: number | null
  minQuantity: number | null
  /** Only a shopper with no earlier paid order may use it. */
  firstOrderOnly: boolean
  /** Each shopper may use it this many times; null for no limit. */
  usesPerShopper: number | null
  /** Limited to some markets (countries); the shopper's may not be one of them. */
  someMarketsOnly: boolean
  /** Last day it works, India date (YYYY-MM-DD); null when it has no end. */
  endsOn: string | null
}

export const ACTIVE_DISCOUNTS_HEADER = 'ACTIVE DISCOUNTS'

/** The rule both prompts carry about the block. */
export const ACTIVE_DISCOUNTS_RULE =
  '- ACTIVE DISCOUNTS lists every discount code a shopper may use right now, with its terms. Name a code only from that list and give its terms (minimum order, first order only, end date). A code that appears anywhere else (a past reply, a policy, a page, the conversation) but not in ACTIVE DISCOUNTS is no longer valid: never repeat it. When the list is empty, say there is no code right now.'

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`

function offerOf(d: InboxAiDiscount): string {
  if (d.type === 'shipping' || d.method === 'free_shipping') return 'free shipping'
  if (d.type === 'bxgy') return 'buy X get Y deal'
  if (d.type === 'combo') return 'combo deal'
  if (d.type === 'gift') return 'free gift'
  if (d.perProductValues) return 'amount off differs by product'
  if (d.method === 'percent') return `${d.value / 100}% off`
  return `${rupees(d.value)} off`
}

function scopeOf(d: InboxAiDiscount): string {
  if (d.appliesTo === 'all' || d.targets.length === 0) {
    return d.type === 'products' ? 'on every product' : 'on the order'
  }
  const names = d.targets.map((t) => guardData(t, 80).text).join(', ')
  const more = d.moreTargets > 0 ? ` and ${d.moreTargets} more` : ''
  return `${d.appliesTo === 'collections' ? 'on collections' : 'on'}: ${names}${more}`
}

/** One code as the prompt shows it. */
export function discountLine(d: InboxAiDiscount): string {
  const parts = [`- ${guardData(d.code, 40).text}`, `${offerOf(d)} ${scopeOf(d)}`]
  if (d.minSubtotalPaise !== null && d.minSubtotalPaise > 0) {
    parts.push(`minimum order ${rupees(d.minSubtotalPaise)}`)
  }
  if (d.minQuantity !== null && d.minQuantity > 0) parts.push(`at least ${d.minQuantity} items`)
  if (d.firstOrderOnly) parts.push('first order only')
  if (d.usesPerShopper === 1) parts.push('once per shopper')
  else if (d.usesPerShopper !== null) parts.push(`${d.usesPerShopper} times per shopper`)
  if (d.someMarketsOnly) parts.push('some countries only')
  parts.push(d.endsOn ? `ends ${d.endsOn}` : 'no end date')
  return parts.join(' | ')
}

/** The block: header, then a line per code, or a line saying there is none. */
export function discountLines(list: readonly InboxAiDiscount[]): string[] {
  if (list.length === 0) return [ACTIVE_DISCOUNTS_HEADER, '(none: no code to share right now)']
  return [ACTIVE_DISCOUNTS_HEADER, ...list.map(discountLine)]
}

const isWordChar = (c: string | undefined) => c !== undefined && /[A-Z0-9]/.test(c)

/**
 * Whether `text` names `code` as a whole word, ignoring case: "WELCOME100" in "use welcome100."
 * but not "SALE" in "wholesale". `code` is stored upper-cased.
 */
export function namesCode(text: string, code: string): boolean {
  if (!code) return false
  const upper = text.toUpperCase()
  let at = upper.indexOf(code)
  while (at !== -1) {
    if (!isWordChar(upper[at - 1]) && !isWordChar(upper[at + code.length])) return true
    at = upper.indexOf(code, at + 1)
  }
  return false
}
