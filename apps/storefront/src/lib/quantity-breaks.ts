import 'server-only'
import type { DrawerTheme } from '@commerce/blocks/cart-upsell'
import {
  type BreakProduct,
  breakProduct,
  type QuantityBreakDeal,
} from '@commerce/blocks/quantity-breaks'
import {
  cartDrawerTheme,
  dealExtrasView,
  liveDeal,
  productDeals,
  quantityBreaksState,
  recordDealVisit,
  visitorTiers,
} from '@commerce/core'
import { isBotUserAgent } from '@commerce/core/marketing'
import type { QuantityBreaksSettings } from '@commerce/core/quantity-breaks'
import { numericId } from '@commerce/core/theme-import'
import { logger } from '@commerce/observability/logging'
import { headers } from 'next/headers'
import { after } from 'next/server'
import type { ProductDetail } from './catalog'
import { discoveryVisitor } from './discovery-events'
import { clientIp, rateLimited } from './rate-limit'
import { storeRead } from './store-cache'
import { inStore } from './store-context'

/** What the product page needs to show a product's deal; null without one running now. */
export type ProductBreaks = {
  deal: QuantityBreakDeal
  product: BreakProduct
  /** An imported theme's own colours (and the sign that its buy form is not ours). */
  theme: DrawerTheme | null
}

/** The shopper's visitor id for a deal's A/B test (analytics yes only), and whether a crawler asks. */
async function dealVisitor(storeId: string): Promise<{ visitorId: string | null; bot: boolean }> {
  try {
    const bot = isBotUserAgent((await headers()).get('user-agent'))
    return { visitorId: await discoveryVisitor(storeId), bot }
  } catch {
    // Outside a request (a background warm): nobody, so version A.
    return { visitorId: null, bot: false }
  }
}

/** A visitor counts once a day per deal; one address adds at most 30 visitors a day per deal. */
const DAY_ONE = { limit: 1, windowMs: 24 * 60 * 60 * 1000 }
const IP_RULE = { limit: 30, windowMs: 24 * 60 * 60 * 1000 }

/** The visit rules above; a limiter that cannot be reached lets the visit through. */
async function visitAllowed(deal: string, visitorId: string, ip: string): Promise<boolean> {
  try {
    if (!(await rateLimited('qb-visit', `${deal}:${visitorId}`, DAY_ONE)).ok) return false
    return (await rateLimited('qb-visit:ip', `${deal}:${ip}`, IP_RULE)).ok
  } catch {
    return true
  }
}

/**
 * The Quantity breaks app's deal on one product. The deals are cached per store version with
 * their dates and the running one is picked per request, so a start or end acts at once. Under an
 * A/B test the visitor gets their version (the cart and checkout price the same one, from the
 * cart's visitor id), and their first view is noted for the results. Gifts and add-ons are read
 * per request so their stock is never stale.
 */
export async function productBreaks(
  storeId: string,
  product: ProductDetail,
): Promise<ProductBreaks | null> {
  const deals = await storeRead(storeId, `quantity-breaks|${product.id}`, (tx) =>
    productDeals({ storeId, tx }, product.id),
  )
  const live = liveDeal(deals)
  if (!live) return null
  const who = live.abTest?.status === 'running' ? await dealVisitor(storeId) : null
  const { arm, version } = visitorTiers(live, who?.visitorId ?? null, who?.bot ?? false)
  const test = live.abTest
  if (arm && test && who?.visitorId) {
    const visit = { dealId: live.id, testId: test.id, visitorId: who.visitorId, arm }
    const ip = clientIp(await headers())
    after(async () => {
      // One row per visitor per deal a day at most, and a cap on new visitors from one address,
      // so a script cannot pad the results (the limiter fails open: a missed visit is harmless).
      if (!(await visitAllowed(`${storeId}:${live.id}`, visit.visitorId, ip))) return
      await inStore(storeId, (tx) => recordDealVisit(tx, storeId, visit)).catch((err) =>
        logger.warn('could not note a deal test visit', { storeId, error: err }),
      )
    })
  }
  const shown = version && breakProduct(product, numericId)
  if (!version || !shown) return null
  const extras =
    version.gift || version.addon
      ? await inStore(storeId, (tx) => dealExtrasView({ storeId, tx }, version.gift, version.addon))
      : null
  const deal: QuantityBreakDeal = {
    id: live.id,
    title: live.title,
    tiers: version.tiers,
    defaultQuantity: version.tiers.some((t) => t.quantity === live.defaultQuantity)
      ? live.defaultQuantity
      : (version.tiers[0]?.quantity ?? 1),
    extras,
  }
  // The same read as the Cart drawer's (`cart-upsell-request.ts`), kept under the same key.
  const look = await storeRead(storeId, 'cart-drawer-theme', (tx) => cartDrawerTheme(tx, storeId))
  return { deal, product: shown, theme: look.liquid ? look.theme : null }
}

/** What the cart shows about a deal (the app's Settings page). */
export async function breaksSettings(storeId: string): Promise<QuantityBreaksSettings> {
  const state = await storeRead(storeId, 'quantity-breaks-settings', (tx) =>
    quantityBreaksState(tx, storeId),
  )
  return state.settings
}
