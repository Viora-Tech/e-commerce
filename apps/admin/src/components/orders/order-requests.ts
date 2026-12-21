import type { orderRequestsContent } from '@/data/order-requests'
import type { Formatters } from '@/lib/format'
import { routes } from '@/lib/routes'
import type { OrderReturn } from './use-order-returns'

type Copy = typeof orderRequestsContent
type Day = Pick<Formatters, 'pattern'>

const SHORT = { day: 'numeric', month: 'short' } as const
const OPEN = new Set(['requested', 'approved', 'in_transit', 'received'])

/** A line under a product: words, then what they link to. */
export type LineNote = { text: string; link: string; href: string }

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

/** The notes under the old order's products: replaced or swapped, else the request still open. */
export function requestNotes(
  returns: readonly OrderReturn[],
  copy: Copy,
  fmt: Day,
): Record<string, LineNote[]> {
  const notes: Record<string, LineNote[]> = {}
  for (const r of returns) {
    const note: LineNote | null = r.newOrder
      ? {
          text: `${(r.kind === 'exchange' ? copy.notes.exchangedOn : copy.notes.replacedOn)(
            fmt.pattern(r.newOrder.createdAt, SHORT),
          )} ·`,
          link: `#${r.newOrder.number}`,
          href: routes.orders.detail(r.newOrder.id),
        }
      : OPEN.has(r.status)
        ? {
            text: `${copy.notes.open[r.kind]} ·`,
            link: r.label,
            href: routes.orders.returnDetail(r.id),
          }
        : null
    if (!note) continue
    for (const l of r.lines) {
      const part =
        l.returnQuantity < l.quantity ? copy.notes.part(l.returnQuantity, l.quantity) : ''
      notes[l.id] = [...(notes[l.id] ?? []), { ...note, text: `${part}${note.text}` }]
    }
  }
  return notes
}
