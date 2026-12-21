/** SOURCE OF TRUTH: unfinished orders in words
 * WHAT:  How baskets, unpaid checkouts and drafts read in a list, and the WhatsApp texts.
 * WHY:   Pure, so the words and the links in them can be tested.
 * WHERE: app/unfinished.tsx, app/left-checkout/[id].tsx and their components.
 */
import type { ApiClient } from '@commerce/api/client'
import { type ChannelAttribution, channelOfAttribution } from '@commerce/core/sales-channels'
import type { unfinishedCopy } from '@/data/unfinished'
import { fill } from './fill'
import { daysAgo, shortDate } from './format'
import type { Tone } from './order-status'
import { serverDate } from './server-date'

type Orders = ApiClient['orders']
export type Basket = Awaited<ReturnType<Orders['listAbandoned']>>['items'][number]
export type BasketDetail = Awaited<ReturnType<Orders['getAbandoned']>>
export type Draft = Awaited<ReturnType<Orders['listDrafts']>>['items'][number]

type Copy = typeof unfinishedCopy
type StatusWord = keyof Copy['status']
export type UnfinishedChip = { key: StatusWord; tone: Tone }

/** "25 min ago", "2 h ago", "yesterday", "12 Dec". */
export function agoWords(at: Date | string, copy: Copy['ago'], now: Date = new Date()): string {
  const minutes = Math.floor((now.getTime() - serverDate(at).getTime()) / 60_000)
  if (minutes < 1) return copy.now
  if (minutes < 60) return fill(copy.minutes, { n: minutes })
  const days = daysAgo(at, now)
  if (days === 0 || minutes < 6 * 60) return fill(copy.hours, { n: Math.floor(minutes / 60) })
  return days === 1 ? copy.yesterday : shortDate(at)
}

/** Where they came from, by its own name when we know it; null when nothing was recorded. */
export function sourceWord(touch: ChannelAttribution | null | undefined, copy: Copy) {
  const google = touch?.source?.toLowerCase() === 'google' ? 'google' : null
  const named = channelOfAttribution(touch) ?? google
  const words = copy.sources as Record<string, string>
  return words[named ?? touch?.channel ?? ''] ?? null
}

export function basketChip(b: Pick<Basket, 'recovered' | 'recoverySentAt'>): UnfinishedChip {
  if (b.recovered) return { key: 'wonBack', tone: 'ok' }
  return b.recoverySentAt ? { key: 'reminded', tone: 'info' } : { key: 'notReminded', tone: 'warn' }
}

type DraftFacts = Pick<
  Draft,
  'source' | 'refundNeeded' | 'shopperPaid' | 'expiredAt' | 'lastAttemptStatus' | 'invoiceSentAt'
>

/** The one thing to know about a draft; money that has to go back comes first. */
export function draftChip(d: DraftFacts): UnfinishedChip {
  if (d.source !== 'checkout')
    return d.invoiceSentAt ? { key: 'invoiced', tone: 'info' } : { key: 'draft', tone: 'idle' }
  if (d.refundNeeded) return { key: 'refundNeeded', tone: 'bad' }
  if (d.shopperPaid) return { key: 'says', tone: 'info' }
  if (d.expiredAt) return { key: 'expired', tone: 'idle' }
  return d.lastAttemptStatus === 'failed'
    ? { key: 'payFailed', tone: 'bad' }
    : { key: 'notTried', tone: 'warn' }
}

type Texts = Copy['message']['texts']
export type MessageKind = keyof Copy['message']['kinds']

/** "Dev" of "Dev Malhotra"; nothing for an email or a number typed as the name. */
export function firstName(name: string | null | undefined): string | null {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? ''
  return first && !/[@\d]/.test(first) ? first : null
}

/** "Dareu Cool 68 HE and 1 more". */
function itemWords(lines: { productTitle: string }[], texts: Texts): string {
  const first = lines[0]?.productTitle
  if (!first) return texts.fallbackItem
  return lines.length > 1 ? fill(texts.more, { item: first, n: lines.length - 1 }) : first
}

const hello = (name: string | null | undefined, texts: Texts) => {
  const first = firstName(name)
  return first ? fill(texts.hello, { name: first }) : texts.helloNoName
}

/** The text that WhatsApp opens with; the link is the shop's own signed one, never made here. */
export function basketMessage(
  kind: MessageKind,
  b: { customerName: string | null; lines: { productTitle: string }[] },
  words: { store: string | null; link: string; code?: string; offer?: string },
  texts: Texts,
): string {
  return (
    hello(b.customerName, texts) +
    fill(texts[kind], {
      item: itemWords(b.lines, texts),
      store: words.store ?? texts.fallbackStore,
      link: words.link,
      code: words.code ?? '',
      offer: words.offer ?? '',
    })
  )
}

export function unpaidMessage(
  name: string | null,
  words: { amount: string; store: string | null; link: string },
  texts: Texts,
): string {
  return (
    hello(name, texts) + fill(texts.unpaid, { ...words, store: words.store ?? texts.fallbackStore })
  )
}

type CodeFacts = {
  type: string
  shippingStateCount: number
  kind: string
  code: string | null
  lifecycle: string
  managedBy: string | null
  customerEligibility: string
  usageLimit: number | null
  usedCount: number
  minSubtotalPaise: number | null
  minQuantity: number | null
  appliesTo: string
}

/**
 * Codes anyone can use on this basket now. One for chosen customers, products, states or a buy X
 * get Y deal is left out: the list cannot say whether it fits, and a code that fails is worse
 * than none.
 */
export function worksFor<T extends CodeFacts>(
  codes: T[],
  basket: { subtotalPaise: number; itemCount: number },
): (T & { code: string })[] {
  return codes.filter(
    (d): d is T & { code: string } =>
      d.kind === 'code' &&
      !!d.code &&
      d.lifecycle === 'active' &&
      !d.managedBy &&
      d.customerEligibility === 'all' &&
      d.appliesTo === 'all' &&
      (d.type === 'order' || (d.type === 'shipping' && d.shippingStateCount === 0)) &&
      (d.usageLimit === null || d.usedCount < d.usageLimit) &&
      (d.minSubtotalPaise ?? 0) <= basket.subtotalPaise &&
      (d.minQuantity ?? 0) <= basket.itemCount,
  )
}

/** "+91 98860 21234" for an Indian number, as typed for any other. */
export function phoneWords(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  const local = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits
  return local.length === 10 ? `+91 ${local.slice(0, 5)} ${local.slice(5)}` : phone
}
