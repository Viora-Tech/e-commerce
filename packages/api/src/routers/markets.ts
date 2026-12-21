import {
  activeCourierIds,
  createMarket,
  deleteMarket,
  getMarket,
  getMarketSettings,
  internationalCouriers,
  listMarkets,
  loadMarketShippingCoverage,
  MarketCreateSchema,
  MarketEnabledSchema,
  MarketError,
  MarketIdSchema,
  MarketSettingsSchema,
  MarketUpdateSchema,
  permissions,
  saveMarketSettings,
  setMarketEnabled,
  updateMarket,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { ORPCError } from '@orpc/server'
import { can } from '../procedures'
import { storeRegistries } from '../services/apps.service'
import { syncMarketCourierZone } from '../services/markets-shipping.service'
import { suggestedMarketCountries } from '../services/markets-suggestions.service'
import { loadShippingSettings } from '../services/shipping.service'

type Ctx = { scope: { storeId: string }; tx: StoreTx }
const ctxOf = (context: Ctx) => ({ storeId: context.scope.storeId, tx: context.tx })

const STATUS: Record<string, 'NOT_FOUND' | 'CONFLICT' | 'BAD_REQUEST'> = {
  MARKET_NOT_FOUND: 'NOT_FOUND',
  MARKET_CONFLICT: 'CONFLICT',
  MARKET_INVALID: 'BAD_REQUEST',
}

/** A refused market change as its HTTP error, keeping the words the admin shows. */
async function marketErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof MarketError) {
      throw new ORPCError(STATUS[err.code] ?? 'BAD_REQUEST', { message: err.message })
    }
    throw err
  }
}

/** The market as saved, after its automatic courier zone is in place (when a courier ships abroad). */
async function withCourierZone<T extends { id: string }>(context: Ctx, saved: T): Promise<T> {
  await syncMarketCourierZone(context.tx, context.scope.storeId, saved.id)
  return saved
}

const read = () => can(permissions.SETTINGS_READ)
const manage = () => can(permissions.SETTINGS_MANAGE)

/** Settings → Markets: the countries the store sells to, each with its currency, languages and way in. */
export const marketsRouter = {
  /** Every market with its countries, the primary market (India) first. */
  list: read().handler(({ context }) => listMarkets(ctxOf(context))),

  /**
   * Which of each market's countries a shipping zone with a rate covers, and the connected
   * courier app that ships abroad: the Market page's Shipping card and the list's warning.
   */
  listShipping: read().handler(async ({ context }) => {
    const { tx, scope } = context
    const [{ shipping }, settings] = await Promise.all([
      storeRegistries(tx, scope.storeId),
      loadShippingSettings(tx, scope.storeId),
    ])
    return loadMarketShippingCoverage(
      tx,
      internationalCouriers(shipping, activeCourierIds(settings)),
    )
  }),

  /** The busiest countries (by shoppers' carts) no market sells to yet: the list's suggestions. */
  suggestions: read().handler(({ context }) =>
    suggestedMarketCountries(context.tx, context.scope.storeId),
  ),

  /** One market with its countries. */
  get: read()
    .input(MarketIdSchema)
    .handler(({ context, input }) => marketErrors(() => getMarket(ctxOf(context), input.id))),

  /** Add a market: its countries, currency, languages, prices and how shoppers reach it. */
  create: manage()
    .input(MarketCreateSchema)
    .handler(({ context, input }) =>
      marketErrors(async () => withCourierZone(context, await createMarket(ctxOf(context), input))),
    ),

  /** Change a market; the primary market only changes its name and languages. */
  update: manage()
    .input(MarketUpdateSchema)
    .handler(({ context, input }) =>
      marketErrors(async () => withCourierZone(context, await updateMarket(ctxOf(context), input))),
    ),

  /** Turn a market on or off for shoppers; the primary market is always on. */
  setEnabled: manage()
    .input(MarketEnabledSchema)
    .handler(({ context, input }) =>
      marketErrors(async () =>
        withCourierZone(context, await setMarketEnabled(ctxOf(context), input)),
      ),
    ),

  /** Settings for every market: whether the storefront suggests the visitor's market. */
  settings: read().handler(({ context }) => getMarketSettings(ctxOf(context))),

  /** Save the settings for every market. */
  saveSettings: manage()
    .input(MarketSettingsSchema)
    .handler(({ context, input }) => saveMarketSettings(ctxOf(context), input)),

  /** Delete a market; one with orders is turned off instead, so its orders keep it. */
  delete: manage()
    .input(MarketIdSchema)
    .handler(({ context, input }) => marketErrors(() => deleteMarket(ctxOf(context), input))),
}
