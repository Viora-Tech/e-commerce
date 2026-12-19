/** SOURCE OF TRUTH: the total the shopper saw against the total charged — WHAT: the checkout step `checkShownTotal`, which stops the order (`TotalWentUp`) when the total or the amount due now is higher than the page showed, and the figures both sides compare / WHY: a price that went up while checkout was open was charged without the shopper ever seeing it (owner, 19 Dec 2026) */
import { minorDigits, presentmentCartMinor } from '@commerce/money'
import { CommerceError } from '../errors'
import type { WorkflowStep } from '../workflow/run'
import { chargeNowPaise, splitTenderPaise, sumPaise } from './place-order-rules'
import type { State } from './place-order-types'

/**
 * What the checkout page showed when Pay was pressed. Sent by the browser, so it is only ever
 * compared: nothing is priced, charged or recorded from it.
 */
export type ShownTotal = {
  /** The summary's Total: goods, discount, payment fee and shipping, before gift cards and credit. */
  totalPaise: number
  /** The amount on the Pay button: less gift cards, store credit and what a pre-order leaves for later. */
  payNowPaise: number
  /** Markets: both as the page read them in the market's currency ($44.55), in its minor units. */
  market?: { currency: string; totalMinor: number; payNowMinor: number } | null | undefined
}

/** More would be charged than the page showed: no order, the shopper checks `now` first. */
export class TotalWentUp extends CommerceError {
  readonly now: ShownTotal
  /** `payNow`: the total is the one shown, but more of it is due now (a bigger deposit, less credit). */
  readonly rose: 'total' | 'payNow'

  constructor(now: ShownTotal, rose: 'total' | 'payNow', storeId?: string) {
    super('TOTAL_WENT_UP', 'The total changed since checkout showed it', { storeId })
    this.now = now
    this.rose = rose
  }
}

const isAmount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0

/** The browser's figures when they can be compared; null (an older page, nonsense) checks nothing. */
function cleanShown(raw: ShownTotal | null | undefined): ShownTotal | null {
  if (!raw || !isAmount(raw.totalPaise) || !isAmount(raw.payNowPaise)) return null
  const m = raw.market
  const market =
    m && typeof m.currency === 'string' && isAmount(m.totalMinor) && isAmount(m.payNowMinor)
      ? m
      : null
  return { totalPaise: raw.totalPaise, payNowPaise: raw.payNowPaise, market }
}

/** The order's figures, added up the way the checkout summary adds up its own. */
function chargedTotal(s: State): ShownTotal {
  const { totalPaise, pricing, lines } = s
  const payNowPaise = Math.max(0, chargeNowPaise(s) - splitTenderPaise(s))
  // Only a way to pay that charges the market's currency is judged in it; the rest charge rupees,
  // which a new exchange rate does not move (`attemptPresentment` draws the same line).
  const inMarket =
    pricing && minorDigits(pricing.currency) === 2 && s.input.paymentProvider.chargesPresentment
  if (!pricing || !inMarket) return { totalPaise, payNowPaise }
  const cartLines = lines.map((l) => ({ ...l, linePaise: l.quantity * l.unitPricePaise }))
  const minor = (paise: number) => presentmentCartMinor(paise, cartLines, sumPaise(lines), pricing)
  return {
    totalPaise,
    payNowPaise,
    market: {
      currency: pricing.currency.toUpperCase(),
      totalMinor: minor(totalPaise),
      payNowMinor: minor(payNowPaise),
    },
  }
}

/** One cent: the day's exchange rate moving a price by that much is not worth stopping a sale for. */
const RATE_TICK_MINOR = 1

/** Which figure is higher than the page showed, or null when neither is. */
function whatRose(shown: ShownTotal, now: ShownTotal): TotalWentUp['rose'] | null {
  if (now.market && shown.market?.currency.toUpperCase() === now.market.currency) {
    if (now.market.totalMinor > shown.market.totalMinor + RATE_TICK_MINOR) return 'total'
    return now.market.payNowMinor > shown.market.payNowMinor + RATE_TICK_MINOR ? 'payNow' : null
  }
  if (now.totalPaise > shown.totalPaise) return 'total'
  return now.payNowPaise > shown.payNowPaise ? 'payNow' : null
}

/**
 * Runs once everything that decides the charge is settled (prices, shipping, fees, deposit, gift
 * cards, store credit) and before the payment is recorded, in the order's own transaction: it
 * judges the very figures the payment is written with, so no change can slip in between, and
 * stopping rolls back the order, its stock, tenders, discount use and number together.
 */
export const checkShownTotal: WorkflowStep<State> = {
  name: 'checkShownTotal',
  async run(state) {
    const shown = cleanShown(state.input.shownTotal)
    if (!shown) return {}
    const now = chargedTotal(state)
    const rose = whatRose(shown, now)
    if (rose) throw new TotalWentUp(now, rose, state.ctx.storeId)
    return {}
  },
}
