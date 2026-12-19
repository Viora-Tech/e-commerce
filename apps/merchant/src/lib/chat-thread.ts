import type { inboxCopy } from '@/data/inbox'
import { serverDate } from '@/lib/server-date'
import { fill } from './copy'
import { daysAgo, shortDate } from './format'

/*
 * How a chat's messages are kept and read, apart from the screen. Message ids are UUIDv7, so
 * sorting by id is sorting by time (the admin's thread does the same).
 */

type Copy = typeof inboxCopy
type WithId = { id: string }
type Cards = { products: Record<string, unknown>; discounts: Record<string, unknown> }
type Page = { messages: WithId[]; hasMore: boolean; cards: Cards }

/** Both lists as one, oldest first; a second copy of a message replaces the first. */
export function mergeMessages<M extends WithId>(a: M[], b: M[]): M[] {
  const byId = new Map(a.map((m) => [m.id, m]))
  for (const m of b) byId.set(m.id, m)
  return [...byId.values()].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
}

const mergeCards = (a: Cards, b: Cards): Cards => ({
  products: { ...a.products, ...b.products },
  discounts: { ...a.discounts, ...b.discounts },
})

/**
 * A fresh newest page onto what is already shown, keeping older pages that were loaded. When so
 * much arrived that the page no longer touches the old messages, the page alone is kept: showing
 * both would hide the gap between them.
 */
export function withNewest<P extends Page>(kept: P | undefined, page: P): P {
  const last = kept?.messages.at(-1)
  const first = page.messages[0]
  if (!kept || !last || !first) return page
  if (page.hasMore && first.id > last.id) return page
  const olderKept = (kept.messages[0]?.id ?? '') < first.id
  return {
    ...page,
    messages: mergeMessages(kept.messages, page.messages),
    cards: mergeCards(kept.cards, page.cards),
    hasMore: olderKept ? kept.hasMore : page.hasMore,
  }
}

/** An older page in front of what is shown; the conversation itself stays the newer copy. */
export function withOlder<P extends Page>(kept: P, page: P): P {
  return {
    ...kept,
    messages: mergeMessages(page.messages, kept.messages),
    cards: mergeCards(page.cards, kept.cards),
    hasMore: page.hasMore,
  }
}

/** The newest message a person or the AI wrote (system lines and staff notes do not count). */
export function lastSpoken<M extends { sender: string; kind: string }>(
  messages: M[],
): M | undefined {
  return messages.findLast(
    (m) => m.sender !== 'system' && m.kind !== 'note' && m.kind !== 'cart_event',
  )
}

type Payload = Record<string, unknown> | null | undefined

const text = (p: Payload, key: string): string => {
  const v = p?.[key]
  return typeof v === 'string' ? v : ''
}

/** The words of a system line or a cart line; empty for an event this app does not know. */
export function systemLine(kind: string, payload: Payload, copy: Copy): string {
  if (kind === 'cart_event') {
    const { cart } = copy.chat
    const qty = typeof payload?.quantity === 'number' ? payload.quantity : 0
    const action = text(payload, 'action')
    const line =
      action === 'remove' ? cart.remove : action === 'quantity' ? cart.quantity : cart.add
    return fill(line, { title: text(payload, 'title'), qty })
  }
  const event = text(payload, 'event')
  const { system } = copy.chat
  return event in system ? system[event as keyof typeof system] : ''
}

/** The ids a product card points at. */
export function productIdsOf(payload: Payload): string[] {
  const v = payload?.productIds
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}

const MINUTE = 60_000

/** "now", "18m", "3h", "2d", then the date. */
export function shortAgo(at: Date | string, copy: Copy, now: Date = new Date()): string {
  const minutes = Math.floor((now.getTime() - serverDate(at).getTime()) / MINUTE)
  if (minutes < 1) return copy.ago.now
  if (minutes < 60) return fill(copy.ago.minutes, { n: minutes })
  if (minutes < 24 * 60) return fill(copy.ago.hours, { n: Math.floor(minutes / 60) })
  const days = Math.floor(minutes / (24 * 60))
  return days < 7 ? fill(copy.ago.days, { n: days }) : shortDate(at)
}

/** "Today", "Yesterday" or "14 Dec" above a day's messages. */
export function dayLabel(at: Date | string, copy: Copy): string {
  const n = daysAgo(at)
  return n === 0 ? copy.chat.today : n === 1 ? copy.chat.yesterday : shortDate(at)
}

/** What is left of WhatsApp's 24 hours: "5 h left to reply"; null once it is over. */
export function windowLeft(
  endsAt: Date | string,
  copy: Copy,
  now: Date = new Date(),
): string | null {
  const minutes = Math.floor((serverDate(endsAt).getTime() - now.getTime()) / MINUTE)
  if (!(minutes > 0)) return null
  return minutes >= 60
    ? fill(copy.chat.hoursLeft, { n: Math.floor(minutes / 60) })
    : fill(copy.chat.minutesLeft, { n: minutes })
}

/** A wait in minutes as a number and its unit: 6 min, 3 h, 2 days. */
export function waitOf(minutes: number, copy: Copy): { n: number; unit: string } {
  if (minutes < 90) return { n: minutes, unit: copy.reply.min }
  if (minutes < 48 * 60) return { n: Math.round(minutes / 60), unit: copy.reply.hours }
  return { n: Math.round(minutes / (24 * 60)), unit: copy.reply.days }
}

export type ThreadItem<M, O> =
  | { kind: 'day'; key: string; at: Date | string }
  | { kind: 'message'; key: string; message: M }
  | { kind: 'outgoing'; key: string; outgoing: O }

/** The chat from the bottom up (the list is upside down): replies on their way, then messages with a line per day. */
export function threadItems<
  M extends WithId & { createdAt: Date | string },
  O extends { clientId: string },
>(messages: M[], outgoing: O[]): ThreadItem<M, O>[] {
  const out: ThreadItem<M, O>[] = []
  let day = ''
  for (const message of messages) {
    const at = message.createdAt
    const its = shortDate(at)
    if (its !== day) out.push({ kind: 'day', key: `day-${message.id}`, at })
    day = its
    out.push({ kind: 'message', key: message.id, message })
  }
  for (const o of outgoing) out.push({ kind: 'outgoing', key: o.clientId, outgoing: o })
  return out.reverse()
}
