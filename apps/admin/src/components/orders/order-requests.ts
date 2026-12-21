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

/** All a product shows about its returns and replacements. */
export type LineMarks = { badges: LineBadge[]; notes: LineNote[] }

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

/** One badge per outcome: a claim covers one piece, so two claims on one line add up. */
function badgesOf(p: Pieces, { badges }: Copy): LineBadge[] {
  const done = (n: number, all: string, part: (n: number, of: number) => string): LineBadge[] =>
    n > 0 ? [{ text: n < p.of ? part(n, p.of) : all, tone: 'success' }] : []
  return [
    ...done(p.replaced, badges.replaced, badges.replacedPart),
    ...done(p.exchanged, badges.exchanged, badges.exchangedPart),
    ...[...p.open].map((k): LineBadge => ({ text: badges.open[k], tone: 'attention' })),
  ]
}

/** What the old order's products carry: replaced or swapped, else the request still open. */
export function requestMarks(
  returns: readonly OrderReturn[],
  copy: Copy,
  fmt: Day,
): Record<string, LineMarks> {
  const notes: Record<string, LineNote[]> = {}
  const pieces: Record<string, Pieces> = {}
  for (const r of returns) {
    if (!r.newOrder && !OPEN.has(r.status)) continue
    for (const l of r.lines) {
      const p = pieces[l.id] ?? { of: l.quantity, replaced: 0, exchanged: 0, open: new Set() }
      pieces[l.id] = p
      let note: LineNote
      if (r.newOrder) {
        p[r.kind === 'exchange' ? 'exchanged' : 'replaced'] += l.returnQuantity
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
      { badges: badgesOf(p, copy), notes: notes[id] ?? [] },
    ]),
  )
}
