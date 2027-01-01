import type { ChipTone } from '@/components/status/tone'
import type { orderRequestsContent } from '@/data/order-requests'
import type { Formatters } from '@/lib/format'
import { routes } from '@/lib/routes'
import type { OrderReturn } from './use-order-returns'

type Copy = typeof orderRequestsContent
type Day = Pick<Formatters, 'pattern'>

const SHORT = { day: 'numeric', month: 'short' } as const
const OPEN = new Set(['requested', 'approved', 'in_transit', 'received'])

/** A line under a product: words, what they link to, then any words after it. */
export type LineNote = { text: string; link: string; after: string; href: string }

/** A badge beside a product's name. */
export type LineBadge = { text: string; tone: ChipTone }

/** The new item sent for a replaced product: how many, and the new order ("#2624 · 21 Dec"). */
export type LineReplacement = { quantity: number; link: string; after: string; href: string }

/**
 * All a product shows about its returns and replacements. `struck`: every piece of it was replaced,
 * so the old item is crossed out and its replacement rows sit under it.
 */
export type LineMarks = {
  badges: LineBadge[]
  notes: LineNote[]
  replacements: LineReplacement[]
  struck: boolean
}

/** A product with nothing to show. */
export const NO_MARKS: LineMarks = { badges: [], notes: [], replacements: [], struck: false }

type OpenKind = Exclude<OrderReturn['kind'], 'rto'>

/** What a finished request ended in; undefined while it is open (its own status shows). */
export function resultLabel(r: OrderReturn, copy: Copy): string | undefined {
  if (r.status !== 'resolved' || r.kind === 'rto') return undefined
  if (r.kind === 'exchange' && r.resolution === 'exchange') return copy.exchanged
  return copy.results[r.resolution ?? '']
}

/** "back on 21 Dec, damaged", or that it is not back yet. */
export function oldItemText(r: OrderReturn, copy: Copy, fmt: Day): string {
  if (!r.receivedAt) return copy.notBack
  const back = copy.back(fmt.pattern(r.receivedAt, SHORT))
  const state = r.condition ? copy.condition[r.condition] : undefined
  return state ? `${back}, ${state}` : back
}

/** The replacement row's link: the new order and the day it was sent, else that it is not sent. */
function replacementOf(
  made: NonNullable<OrderReturn['newOrder']>,
  quantity: number,
  copy: Copy,
  fmt: Day,
): LineReplacement {
  const { on, notSent } = copy.replacement
  const sent = Boolean(made.parcel || made.sentAt)
  return {
    quantity,
    link: made.sentAt ? on(made.number, fmt.pattern(made.sentAt, SHORT)) : `#${made.number}`,
    after: sent ? '' : notSent,
    href: routes.orders.detail(made.id),
  }
}

/** The new item's order, and when it was sent: by courier, or marked fulfilled by hand. */
function newOrderNote(made: NonNullable<OrderReturn['newOrder']>, copy: Copy, fmt: Day): LineNote {
  const { sent, notSent } = copy.notes
  const words = made.parcel || made.sentAt ? sent : notSent
  return {
    text: words.before,
    link: `#${made.number}`,
    after: made.sentAt ? sent.on(fmt.pattern(made.sentAt, SHORT)) : words.after,
    href: routes.orders.detail(made.id),
  }
}

type Pieces = { of: number; replaced: number; exchanged: number; open: Set<OpenKind> }

/**
 * One badge per outcome: a claim covers one piece, so two claims on one line add up. A replaced
 * piece has no badge: it shows as its own "Replacement" row under the crossed-out item.
 */
function badgesOf(p: Pieces, { badges }: Copy): LineBadge[] {
  const done = (n: number, all: string, part: (n: number, of: number) => string): LineBadge[] =>
    n > 0 ? [{ text: n < p.of ? part(n, p.of) : all, tone: 'success' }] : []
  return [
    ...done(p.exchanged, badges.exchanged, badges.exchangedPart),
    ...[...p.open].map((k): LineBadge => ({ text: badges.open[k], tone: 'attention' })),
  ]
}

/**
 * What the old order's products carry: a replacement row per new item (the old one crossed out once
 * every piece is replaced), a swap badge and note, else the request still open.
 */
export function requestMarks(
  returns: readonly OrderReturn[],
  copy: Copy,
  fmt: Day,
): Record<string, LineMarks> {
  const notes: Record<string, LineNote[]> = {}
  const sent: Record<string, LineReplacement[]> = {}
  const pieces: Record<string, Pieces> = {}
  for (const r of returns) {
    if (!r.newOrder && !OPEN.has(r.status)) continue
    for (const l of r.lines) {
      const p = pieces[l.id] ?? { of: l.quantity, replaced: 0, exchanged: 0, open: new Set() }
      pieces[l.id] = p
      let note: LineNote
      if (r.newOrder && r.kind !== 'exchange') {
        p.replaced += l.returnQuantity
        sent[l.id] = [...(sent[l.id] ?? []), replacementOf(r.newOrder, l.returnQuantity, copy, fmt)]
        continue
      }
      if (r.newOrder) {
        p.exchanged += l.returnQuantity
        note = newOrderNote(r.newOrder, copy, fmt)
      } else {
        if (r.kind !== 'rto') p.open.add(r.kind)
        const part =
          l.returnQuantity < l.quantity ? copy.notes.part(l.returnQuantity, l.quantity) : ''
        note = {
          text: `${part}${copy.notes.open[r.kind]} ·`,
          link: r.label,
          after: '',
          href: routes.orders.returnDetail(r.id),
        }
      }
      notes[l.id] = [...(notes[l.id] ?? []), note]
    }
  }
  return Object.fromEntries(
    Object.entries(pieces).map(([id, p]) => [
      id,
      {
        badges: badgesOf(p, copy),
        notes: notes[id] ?? [],
        replacements: sent[id] ?? [],
        struck: p.replaced >= p.of,
      },
    ]),
  )
}
