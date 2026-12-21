/** SOURCE OF TRUTH: the delivery charge of a draft made in the app
 * WHAT:  What the member chose (the store's cheapest rate, one rate, or a typed charge) and the
 *        charge that follows from it once the server has quoted the store's rates.
 * WHY:   Rates move with the items, the discount and the address; a typed charge does not.
 * WHERE: lib/draft-form.ts, hooks/use-draft-quote.ts and the New order page.
 */
import type { DraftInput, ShippingQuote, ShippingRate } from './draft-types'

export type Delivery =
  /** Nothing chosen yet: the cheapest rate the store has for the address. */
  | { kind: 'auto' }
  | { kind: 'rate'; rateId: string }
  | { kind: 'typed'; paise: number }
  /** As the draft was saved: the server keeps the rate it was sold on. */
  | { kind: 'saved'; paise: number; rateId: string | null; name: string | null }

/** `undefined` while it is being read, `failed` when it could not be. */
export type QuoteState = ShippingQuote | 'failed' | undefined

type Rate = DraftInput['shippingRate']

export type DeliveryCharge = {
  /** `waiting` for items or an address; `ask`: the store has no rate there, so it is typed. */
  state: 'ready' | 'notNeeded' | 'waiting' | 'loading' | 'failed' | 'ask'
  paise: number
  /** What is saved with the draft: null clears the rate, undefined keeps the saved one. */
  rate: Rate
  /** The rate behind the charge, for its name and days. */
  option: ShippingRate | null
  name: string | null
}

const none = (state: DeliveryCharge['state']): DeliveryCharge => ({
  state,
  paise: 0,
  rate: null,
  option: null,
  name: null,
})

export const ratesOf = (quote: QuoteState): ShippingRate[] =>
  quote && quote !== 'failed' && quote.kind === 'rates' ? quote.options : []

/** The charge as it stands. `ships` is false when only gift cards are ordered. */
export function deliveryCharge(
  chosen: Delivery,
  quote: QuoteState,
  { ships, asked }: { ships: boolean; asked: boolean },
): DeliveryCharge {
  if (chosen.kind === 'saved') {
    return { ...none('ready'), paise: chosen.paise, rate: undefined, name: chosen.name }
  }
  if (chosen.kind === 'typed') return { ...none('ready'), paise: chosen.paise }
  if (!ships) return none('notNeeded')
  if (!asked) return none('waiting')
  if (quote === undefined) return none('loading')
  if (quote === 'failed') return none('failed')
  // The server lists the cheapest first. A rate that no longer fits gives way to it.
  const options = ratesOf(quote)
  const option =
    (chosen.kind === 'rate' ? options.find((o) => o.rateId === chosen.rateId) : null) ?? options[0]
  if (!option) return none('ask')
  const { pricePaise, ...rate } = option
  return { state: 'ready', paise: pricePaise, rate, option, name: option.name }
}

/** After the items, discount or address changed: a saved rate is priced again, a typed one stays. */
export function reprice(chosen: Delivery): Delivery {
  if (chosen.kind !== 'saved') return chosen
  return chosen.rateId
    ? { kind: 'rate', rateId: chosen.rateId }
    : { kind: 'typed', paise: chosen.paise }
}
