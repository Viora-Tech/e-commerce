/** SOURCE OF TRUTH: late courier answers — WHAT: `landedAnswers` finds the answers that reached the
 * quote cache after checkout stopped waiting for them, and `lateQuoteFor` reads from them what
 * the courier costs on an order placed on backup / WHY: such an order has no quote of its own, so
 * Profit took the highest charge to that state in 60 days (order #2599, 15 Dec 2026: ₹269.86
 * where the courier asks about ₹59). Cost only: the shopper's price, the courier list and the
 * booking never read it, and with no late answer there is no late quote.
 */
import type { OrderLateQuote } from '@commerce/db'
import { type DeliveryChoice, orderDeliveryFor } from './checkout'
import type { DeliveryConfig } from './config'
import type { CachedEntry, QuoteCache } from './quotes'
import type { DeliveryResolveResult } from './resolve-types'
import type { ProviderAnswer } from './routes'

/**
 * Each parcel's answers with the ones that missed the deadline filled in from the cache, or null
 * when none has landed (or the cache is down: an order never waits on this).
 */
export async function landedAnswers(
  cache: Pick<QuoteCache, 'get'>,
  parcels: readonly (readonly ProviderAnswer[])[],
): Promise<ProviderAnswer[][] | null> {
  let landed = false
  const filled = await Promise.all(
    parcels.map((answers) =>
      Promise.all(
        answers.map(async (a): Promise<ProviderAnswer> => {
          if (a.status === 'ok' || !a.lateKey) return a
          const entry = await cache.get<CachedEntry>(a.lateKey).catch(() => null)
          if (!entry?.answer) return a
          landed = true
          return { ...a, ...entry.answer, status: 'ok', source: 'cache', error: null }
        }),
      ),
    ),
  )
  return landed ? filled : null
}

/**
 * What the courier would cost for the shopper's choice, from the engine's result on the late
 * answers; null when they still leave it on backup. `parcelKeys` and `variantIds` (a split cart)
 * are in parcel order, as in `orderDeliveryFor`.
 */
export function lateQuoteFor(
  result: DeliveryResolveResult,
  choice: DeliveryChoice,
  payment: 'prepaid' | 'cod',
  config: Pick<DeliveryConfig, 'options'>,
  parcelKeys?: readonly string[],
  variantIds?: readonly string[][],
): OrderLateQuote | null {
  const out = orderDeliveryFor(result, choice, payment, null, config, parcelKeys)
  if (!out.ok || !out.delivery.route || out.delivery.courierCostPaise === null) return null
  const parcels = out.delivery.parcels?.map((p, i) => ({
    locationId: p.locationId,
    onHold: p.onHold,
    variantIds: variantIds?.[i],
    courierCostPaise: p.courierCostPaise,
  }))
  return {
    courierCostPaise: out.delivery.courierCostPaise,
    ...(parcels ? { parcels } : {}),
  }
}
