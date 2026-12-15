/** SOURCE OF TRUTH: a delivery option's price at place order — WHAT: re-runs the engine on the courier answers checkout priced the shopper's choice from (the quote snapshot, or cache-only answers), inside the order transaction, and returns the shipping charged and the route saved / WHY: `placeOrder` must never call a courier and never charge more than the shopper saw. */
import { type OrderDeliveryRoute, store } from '@commerce/db'
import { eq } from 'drizzle-orm'
import type { StoreContext } from '../../context'
import { CheckoutRuleViolation, ShippingRateUnavailable } from '../../errors'
import type { ShippingRateOption } from '../rates'
import { parseShippingSettings, toShippingPolicy } from '../settings'
import { type DeliveryChoice, orderDeliveryFor, type SnapshotParcel } from './checkout'
import { lateQuoteFor } from './late-quote'
import { resolveParcelDeliveries } from './parcels'
import type { ZoneQuote } from './resolve-types'
import type { ProviderAnswer } from './routes'
import { activeDeliveryConfig, cartItemFacts, cartParcelFor } from './service'

/**
 * The shopper's option (and sub-choice and insurance tick) with the courier answers checkout
 * priced it from. Omitted, or the app off: zone rates, as before.
 */
export type OrderDeliveryInput = {
  choice: DeliveryChoice
  answers: ProviderAnswer[]
  /** The prices the snapshot says were shown; null when there is no snapshot for this cart. */
  shown: Record<string, number> | null
  /** A cart checkout priced as several parcels (one per location): each re-priced, added up. */
  parcels?: readonly SnapshotParcel[] | null | undefined
  /**
   * Each parcel's answers with the couriers that answered after checkout gave up (`landedAnswers`):
   * only an order left on backup reads them, for what delivery will cost the store.
   */
  late?: readonly ProviderAnswer[][] | null | undefined
}

/**
 * The shipping charged and the route saved for the choice, or null when the app is off (zone
 * rates price the order instead). COD on a prepaid-only option and an option that no longer
 * shows both refuse the order.
 */
export async function priceOrderDelivery(
  ctx: StoreContext,
  delivery: OrderDeliveryInput,
  cart: {
    lines: ReadonlyArray<{ variantId: string; quantity: number }>
    valuePaise: number
    zone: ZoneQuote
    payment: 'prepaid' | 'cod'
  },
): Promise<{
  shipping: ShippingRateOption
  delivery: OrderDeliveryRoute
  backupRateId: string | null
} | null> {
  const config = await activeDeliveryConfig(ctx.tx, ctx.storeId)
  if (!config) return null
  const [s] = await ctx.tx
    .select({ shipping: store.shipping })
    .from(store)
    .where(eq(store.id, ctx.storeId))
  const settings = parseShippingSettings(s?.shipping)
  /* Billed weight, as checkout priced it (#1546): the cost cards must match what was shown. A
     cart checkout split by location is re-priced parcel by parcel and added up, the same way. */
  const split = delivery.parcels && delivery.parcels.length > 1 ? delivery.parcels : null
  const parts = split ?? [
    { lines: cart.lines, valuePaise: cart.valuePaise, answers: delivery.answers },
  ]
  const parcels = await Promise.all(
    parts.map(async (p) => ({
      cart: {
        valuePaise: p.valuePaise,
        weightGrams: (await cartParcelFor(ctx.tx, p.lines, settings.boxPresets)).billedGrams,
        items: await cartItemFacts(
          ctx.tx,
          p.lines.map((l) => l.variantId),
        ),
      },
      answers: p.answers,
    })),
  )
  const base = {
    config,
    zone: cart.zone,
    policy: toShippingPolicy(settings),
    now: new Date(),
    // The tick as the shopper left it (checkout sends the state it last showed).
    insure: delivery.choice.insured,
  }
  const result = resolveParcelDeliveries(base, parcels, cart.valuePaise)
  // A split cart saves every parcel's quoted courier, keyed by where it leaves from.
  const out = orderDeliveryFor(
    result,
    delivery.choice,
    cart.payment,
    delivery.shown,
    config,
    split?.map((p) => p.key),
  )
  if (out.ok) {
    // Each parcel's variants, so placing the order makes one parcel per route (rule splits).
    const routes = out.delivery.parcels?.map((p, i) => ({
      ...p,
      variantIds: split?.[i]?.lines.map((l) => l.variantId) ?? [],
    }))
    // On backup: what the courier that answered too late costs, for Profit only.
    const late = delivery.late
    const lateQuote =
      late && !out.delivery.route
        ? lateQuoteFor(
            resolveParcelDeliveries(
              base,
              parcels.map((p, i) => ({ ...p, answers: late[i] ?? p.answers })),
              cart.valuePaise,
            ),
            delivery.choice,
            cart.payment,
            config,
            split?.map((p) => p.key),
            split?.map((p) => p.lines.map((l) => l.variantId)),
          )
        : null
    return {
      shipping: out.shipping,
      delivery: {
        ...out.delivery,
        ...(routes ? { parcels: routes } : {}),
        ...(lateQuote ? { lateQuote } : {}),
      },
      backupRateId: out.backupRateId,
    }
  }
  if (out.problem === 'prepaid_only') {
    throw new CheckoutRuleViolation('cod_prepaid_only_option', { storeId: ctx.storeId })
  }
  throw new ShippingRateUnavailable(delivery.choice.optionId, ctx.storeId)
}
