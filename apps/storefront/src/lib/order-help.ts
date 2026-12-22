/**
 * The order page's actions column (Fuaark's layout): one block per option the shop has on, each
 * Available or Unavailable with a plain reason. Pure, so the rules are tested without a database;
 * the windows themselves come from `orderReturnState`, `exchangeState` and `warrantyState`.
 */
import type { Eligibility, ExchangeState } from '@commerce/core'
import { aftercareContent } from '@/data/aftercare'

export type OrderHelpBlock = {
  id: 'return' | 'exchange' | 'warranty'
  title: string
  available: boolean
  reason: string
  href: string
  button: string
}

export type OrderHelpInput = {
  orderNumber: number
  /** Return window; null when the shop takes no returns online (no block then). */
  ret: { why: Eligibility['why']; closesAt: Date | null } | null
  /** Exchange window; null when exchanges are off. */
  exchange: { why: ExchangeState['why']; closesAt: Date | null } | null
  /** Warranty cover; null when warranty claims are off. */
  warranty: {
    open: boolean
    cancelled: boolean
    lines: { endsAt: Date | null; covered: boolean; claimable: number }[]
  } | null
  formatDate: (d: Date) => string
}

const copy = aftercareContent.help

const latest = (dates: (Date | null)[]): Date | null =>
  dates.reduce<Date | null>((a, d) => (d && (!a || d > a) ? d : a), null)

function windowReason(
  kind: 'Return' | 'Exchange',
  why: ExchangeState['why'],
  closesAt: Date | null,
  formatDate: (d: Date) => string,
): string {
  const date = closesAt ? formatDate(closesAt) : ''
  switch (why) {
    case 'ok':
      return kind === 'Return' ? copy.returnOpen(date) : copy.exchangeOpen(date)
    case 'window_closed':
      return copy.windowEnded(kind, date)
    case 'cancelled':
      return copy.cancelled
    case 'nothing_left':
      return copy.nothingLeft
    case 'nothing_to_swap':
      return copy.noSwap
    case 'disabled':
      return copy.noExchange
    default:
      return copy.notDelivered
  }
}

function warrantyReason(w: NonNullable<OrderHelpInput['warranty']>, fmt: (d: Date) => string) {
  const open = w.lines.filter((l) => l.covered && l.claimable > 0)
  if (w.open) return copy.covered(fmt(latest(open.map((l) => l.endsAt)) ?? new Date()))
  if (w.cancelled) return copy.cancelled
  const ends = latest(w.lines.map((l) => l.endsAt))
  if (!ends) return copy.noCover
  if (open.length > 0) return copy.notDelivered
  if (w.lines.some((l) => l.covered)) return copy.nothingLeft
  return copy.coverEnded(fmt(ends))
}

/** The blocks to show, in Return, Exchange, Warranty order; empty when the shop has none on. */
export function orderHelpBlocks(input: OrderHelpInput): OrderHelpBlock[] {
  const base = `/account/orders/${input.orderNumber}`
  const blocks: OrderHelpBlock[] = []
  const { ret, exchange, warranty, formatDate } = input
  if (ret && ret.why !== 'disabled') {
    blocks.push({
      id: 'return',
      title: copy.return.title,
      available: ret.why === 'ok',
      reason: windowReason('Return', ret.why, ret.closesAt, formatDate),
      href: `${base}/return`,
      button: copy.return.button,
    })
  }
  if (exchange) {
    blocks.push({
      id: 'exchange',
      title: copy.exchange.title,
      available: exchange.why === 'ok',
      reason: windowReason('Exchange', exchange.why, exchange.closesAt, formatDate),
      href: `${base}/exchange`,
      button: copy.exchange.button,
    })
  }
  if (warranty) {
    blocks.push({
      id: 'warranty',
      title: copy.warranty.title,
      available: warranty.open,
      reason: warrantyReason(warranty, formatDate),
      href: `${base}/warranty`,
      button: copy.warranty.button,
    })
  }
  return blocks
}
