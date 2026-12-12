/** SOURCE OF TRUTH: asking a connected courier app for its services abroad — WHAT: the `CourierQuoter` that prices "Calculated by courier" rates through the store's own courier app (its saved login), and `providerOptions` (every service a courier quotes, or its one price) / WHY: checkout (storefront), `placeOrder` and admin draft orders must price a parcel abroad through one path */
import { type StoreTx, store } from '@commerce/db'
import type { RateOption, RateQuery, ShippingProvider, ShippingRegistry } from '@commerce/shipping'
import { eq } from 'drizzle-orm'
import type { CourierQuoter } from './courier-calculated'
import { parseShippingSettings, resolveShippingProviders } from './settings'

/**
 * A courier app's services for one parcel abroad: every service it quotes, or its one price
 * as a single service when it only quotes one. Empty when it has no price.
 */
export async function providerOptions(
  provider: ShippingProvider,
  query: RateQuery,
): Promise<RateOption[]> {
  if (provider.quoteOptions) return provider.quoteOptions(query)
  const one = provider.quoteRate ? await provider.quoteRate(query) : null
  if (!one) return []
  return [
    {
      serviceId: '',
      serviceLabel: provider.label,
      carrier: null,
      pricePaise: one.pricePaise,
      minTransitDays: one.minTransitDays,
      maxTransitDays: one.maxTransitDays,
      codAvailable: false,
      charges: [],
      chargeableWeightGrams: null,
    },
  ]
}

/**
 * Asks a connected courier app (ShipGlobal) for its services to an address abroad, with the
 * store's saved login (decrypted with `secret`), from the store's origin PIN code, prepaid. Core
 * caches the answer and bounds the wait (`courier-calculated.ts`). An app that is not
 * connected throws, so its rate is not offered. `shippingRegistry` is the store's installed
 * courier apps (`registriesForStore(tx, storeId).shipping`, from `@commerce/core/registries`,
 * which the root entry never imports: it loads commerce.config).
 */
export function courierQuoterFor(
  storeId: string,
  secret: string,
  shippingRegistry: (tx: StoreTx) => Promise<ShippingRegistry>,
): CourierQuoter {
  return async (tx: StoreTx, q) => {
    const [s] = await tx
      .select({ shipping: store.shipping })
      .from(store)
      .where(eq(store.id, storeId))
    const settings = parseShippingSettings(s?.shipping)
    const registry = await shippingRegistry(tx)
    const provider = resolveShippingProviders(registry, settings, secret).providers.find(
      (p) => p.id === q.appId,
    )
    if (!provider) throw new Error(`courier app ${q.appId} is not connected`)
    return providerOptions(provider, {
      originPincode: settings.policy.originPincode,
      destinationPincode: q.postcode,
      destinationCountry: q.countryCode,
      weightGrams: q.weightGrams,
      declaredValuePaise: q.valuePaise,
      paymentMode: 'prepaid',
      ...(q.dimensionsCm
        ? {
            dimensionsCm: {
              length: q.dimensionsCm.lengthCm,
              width: q.dimensionsCm.widthCm,
              height: q.dimensionsCm.heightCm,
            },
          }
        : {}),
    })
  }
}
