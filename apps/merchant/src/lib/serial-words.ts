import type { serialsCopy } from '@/data/serials'
import { fill } from './fill'
import { count, longDate, shortDate } from './format'
import type { Tone } from './order-status'
import type { SerialRow, SerialUnit } from './serial-types'

type Copy = typeof serialsCopy

export const STATUS_TONE: Record<SerialRow['status'], Tone> = {
  in_stock: 'ok',
  sold: 'info',
  returned: 'warn',
  replaced: 'idle',
  written_off: 'idle',
}

/** The warranty in plain words: the big line, the chip, and what it is counted from. */
export function warrantyWords(
  w: SerialRow['warranty'],
  copy: Copy['unit'],
): { big: string; chip: { tone: Tone; label: string }; note: string | null; left: boolean } {
  const from =
    w.startsAt && w.startFrom
      ? fill(copy.explain[w.startFrom], { date: longDate(w.startsAt) })
      : null
  if (w.state === 'covered') {
    const days = w.daysLeft ?? 0
    const big =
      days === 0 ? copy.lastDay : days === 1 ? copy.day : fill(copy.days, { n: count(days) })
    return { big, chip: { tone: 'ok', label: copy.chips.covered }, note: from, left: true }
  }
  if (w.state === 'ended') {
    return {
      big: copy.ended,
      chip: { tone: 'bad', label: copy.chips.ended },
      note: from,
      left: false,
    }
  }
  if (w.state === 'not_sold') {
    return {
      big: copy.notSold,
      chip: { tone: 'idle', label: copy.chips.notSold },
      note: copy.explain.not_sold,
      left: false,
    }
  }
  const none = w.state === 'none'
  return {
    big: none ? copy.noneSet : copy.unknown,
    chip: { tone: 'idle', label: none ? copy.chips.none : copy.unknown },
    note: none ? copy.explain.none : copy.explain.unknown,
    left: false,
  }
}

type LifeEvent = SerialUnit['life'][number]

/** One line of "Life of this unit". The customer's name is only known for the sale it has now. */
export function lifeWords(
  e: LifeEvent,
  copy: Copy['unit']['events'],
  now: { orderId: string; name: string | null } | null,
): string {
  const n = e.order?.number ?? 0
  const label = e.return?.label ?? ''
  switch (e.kind) {
    case 'received':
      return e.purchaseOrder
        ? fill(copy.received, { n: e.purchaseOrder.number })
        : copy.receivedPlain
    case 'packed':
      if (!e.order) return copy.packedPlain
      return now?.name && now.orderId === e.order.id
        ? fill(copy.packedTo, { name: now.name, n })
        : fill(copy.packed, { n })
    case 'returned':
      return label ? fill(copy.returned, { label }) : copy.returnedPlain
    case 'replaced':
      return label ? fill(copy.replaced, { label }) : copy.replacedPlain
    case 'corrected':
      return fill(copy.corrected, { note: e.note ?? '' })
    case 'written_off':
      return e.note ? fill(copy.written_off, { note: e.note }) : copy.writtenOffPlain
    default:
      return copy[e.kind]
  }
}

/** Warranty claims this unit has had. */
export function claimCount(life: readonly LifeEvent[]): number {
  return new Set(life.flatMap((e) => (e.return?.kind === 'warranty' ? [e.return.id] : []))).size
}

/** "Came in with #PO33 · 2 Dec", or that staff added it by hand. */
export function cameInWords(row: SerialRow, copy: Copy['unit']): string {
  const c = row.cameInWith
  if (!c) return fill(copy.byHand, { date: shortDate(row.addedAt) })
  return c.receivedAt
    ? fill(copy.cameIn, { n: c.number, date: shortDate(c.receivedAt) })
    : fill(copy.cameInOnly, { n: c.number })
}
