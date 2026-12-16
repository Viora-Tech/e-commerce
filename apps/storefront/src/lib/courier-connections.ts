/** SOURCE OF TRUTH: couriers made ready for a checkout — WHAT: opens the connections to the store's Indian couriers when a shopper opens checkout and again when they leave the contact field, before the PIN code asks for prices / WHY: couriers close an idle connection (Delhivery after 180 s) and shoppers come further apart than that, so the first quote paid 1 to 3 s for new connections and missed checkout's limit. Only on a real checkout: no timer, no pings while nobody is buying. */
import 'server-only'
import { loadEnv } from '@commerce/config'
import { activeDeliveryConfig, resolveShippingProviders } from '@commerce/core'
import { registriesForStore } from '@commerce/core/registries'
import { withStore } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import { servesDestination } from '@commerce/shipping'
import { db } from './db'
import { loadShippingSettings } from './shipping'

/** Run it in `after()`: the shopper never waits for it, and it never throws. */
export async function openCheckoutCouriers(storeId: string): Promise<void> {
  try {
    const providers = await withStore(db(), storeId, async (tx) => {
      // Without the Delivery options app checkout asks no courier for prices.
      if (!(await activeDeliveryConfig(tx, storeId))) return []
      const settings = await loadShippingSettings(tx, storeId)
      const { shipping } = await registriesForStore(tx, storeId)
      const secret = loadEnv(process.env).SETTINGS_SECRET
      return resolveShippingProviders(shipping, settings, secret).providers
    })
    await Promise.all(
      providers.filter((p) => servesDestination(p, 'IN')).map((p) => p.openConnections?.()),
    )
  } catch (error) {
    logger.warn('opening courier connections failed', { storeId, error: String(error) })
  }
}
