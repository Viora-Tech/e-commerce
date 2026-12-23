/**
 * The Help page's questions (`/help`). A merchant's own come from an "FAQ" content type
 * (Content › Content types, preset `faq`: question, answer, topic); until it has entries the page
 * shows a starter list written from the shop's settings, so every answer says what the shop
 * really does (dispatch days, returns on or off, warranty length, cancel and EMI switches).
 * Pure: the page builds the list on the server and the FAQ tab filters it in the browser.
 */
import { type HelpContent, helpContent } from '@/data/help'
import { helpContentHi } from '@/data/hi/help'
import type { FaqItem } from './help-faq-filter'

export type { FaqItem }

/** The settings the starter answers read, in no language (`lib/help-page.ts` reads them). */
export type HelpFacts = {
  /** "HH:mm": orders before it leave the same working day. */
  cutoff: string
  /** ISO weekdays the warehouse dispatches. */
  workingDays: number[]
  transit: { min: number; max: number }
  /** Cash on delivery, and its largest order already formatted (null: no limit). */
  cod: { on: boolean; limit: string | null }
  /** The EMI & offers app shows EMI on product pages. */
  emi: boolean
  returns: { open: boolean; windowDays: number }
  warranty: { on: boolean; length: number; unit: 'days' | 'months' | 'years' }
  /** Shoppers can cancel, or change the address, themselves before it ships. */
  cancel: boolean
  changeAddress: boolean
}

/** The Help page's words in the shopper's language: Hindi over English, key by key. */
export function helpWords(locale: string | null | undefined): HelpContent {
  return locale === 'hi' ? { ...helpContent, ...helpContentHi } : helpContent
}

/** "Monday to Saturday" for a run of three or more days in a row, else "Monday and Thursday". */
export function dispatchDays(days: readonly number[], words: HelpContent['words']): string {
  const sorted = [...new Set(days)].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b)
  const first = sorted[0]
  const last = sorted.at(-1)
  if (first === undefined || last === undefined) return ''
  const name = (d: number) => words.days[d] ?? ''
  if (sorted.length >= 3 && last - first === sorted.length - 1) {
    return words.dayRange(name(first), name(last))
  }
  return words.dayList(sorted.map(name))
}

/** "14:00" as "2 pm"; anything unreadable falls back to 2 pm, the settings' default. */
export function cutoffWords(cutoff: string, words: HelpContent['words']): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(cutoff)
  const hour = m ? Number(m[1]) : 14
  const minute = m ? Number(m[2]) : 0
  return words.time(hour > 23 ? 14 : hour, minute > 59 ? 0 : minute)
}

/** The starter questions for this shop's settings, grouped by topic in the order shown. */
export function starterFaqs(f: HelpFacts, copy: HelpContent): FaqItem[] {
  const s = copy.starter
  const t = copy.topics
  const item = (id: string, topic: string, question: string, answer: string): FaqItem => ({
    id,
    topic,
    question,
    answer,
  })
  const items: FaqItem[] = [
    item('track', t.orders, s.track.q, s.track.a),
    item('cancel', t.orders, s.cancel.q, s.cancel.a(f.cancel)),
    item('address', t.orders, s.address.q, s.address.a(f.changeAddress)),
    item(
      'ship',
      t.delivery,
      s.ship.q,
      s.ship.a(cutoffWords(f.cutoff, copy.words), dispatchDays(f.workingDays, copy.words)),
    ),
    item(
      'transit',
      t.delivery,
      s.transit.q,
      s.transit.a(Math.min(f.transit.min, f.transit.max), Math.max(f.transit.min, f.transit.max)),
    ),
    item('cod', t.payments, s.cod.q, f.cod.on ? s.cod.a(f.cod.limit) : s.cod.off),
  ]
  if (f.emi) items.push(item('emi', t.payments, s.emi.q, s.emi.a))
  items.push(
    item(
      'returns',
      t.returns,
      s.returns.q,
      f.returns.open ? s.returns.a(f.returns.windowDays) : s.returns.off,
    ),
  )
  if (f.warranty.on) {
    if (f.warranty.length > 0) {
      const cover = copy.words.cover(f.warranty.length, f.warranty.unit)
      items.push(item('warranty', t.warranty, s.warranty.q, s.warranty.a(cover)))
    }
    items.push(item('claim', t.warranty, s.claim.q, s.claim.a))
  }
  return items
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** A merchant's FAQ entries as questions; one without a question or an answer is left out. */
export function faqFromEntries(
  entries: readonly { id: string; fields: Record<string, unknown> }[],
): FaqItem[] {
  return entries.flatMap((e) => {
    const question = text(e.fields.question)
    const answer = text(e.fields.answer)
    if (!question || !answer) return []
    return [{ id: e.id, topic: text(e.fields.topic) || null, question, answer }]
  })
}

/** The topics in the order their first question appears. */
export function faqTopics(items: readonly FaqItem[]): string[] {
  return [...new Set(items.flatMap((i) => (i.topic ? [i.topic] : [])))]
}
