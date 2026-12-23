import 'server-only'
import { appSettingsOf, parseAppsSettings, parsePaymentSettings } from '@commerce/core'
import { isAbroad } from '@commerce/core/checkout-address'
import { emiPlacement, type Theme } from '@commerce/core/theme'
import { type StoreTx, store } from '@commerce/db'
import {
  EMI_PAY_LATER_ID,
  type EmiDealsSettings,
  type EmiOffersConfig,
  emiForBuyer,
  emiOffersConfig,
  parseEmiWidgetSettings,
  snapmintMerchantIdOf,
  withRazorpayTerms,
  withSnapmintTerms,
} from '@commerce/plugin-emi/offer'
import { eq } from 'drizzle-orm'
import { headers } from 'next/headers'
import { isStaffShopper } from './customer-session'
import { tileEmiConfig } from './emi-tiles'
import { MARKET_HEADERS } from './markets'
import { keptRazorpayEmiBanks, razorpayEmiBanks } from './razorpay-emi-terms'
import { keptSnapmintPlanTerms, snapmintPlanTerms } from './snapmint-terms'
import { storeRead } from './store-cache'

/**
 * `installed: false` leaves the product page on its older built-in EMI hint.
 * Once the EMI & offers app is installed it owns the line under the price:
 * `config` is null (nothing shown) until the app is on and at least one ticked
 * provider is ready. `snapmintMerchantId` is set when Snapmint is one of them,
 * so `withSnapmintPlans` can read the merchant's plans outside the transaction.
 */
type StoreEmiOffers = {
  installed: boolean
  config: EmiOffersConfig | null
  snapmintMerchantId: string | null
  /** The Offers card's settings (`lib/emi-deals.ts`); null while the app shows nothing. */
  deals?: EmiDealsSettings | null | undefined
}

export async function storeEmiOffers(tx: StoreTx, storeId: string): Promise<StoreEmiOffers> {
  const [s] = await tx
    .select({ apps: store.apps, payments: store.payments })
    .from(store)
    .where(eq(store.id, storeId))
  const apps = parseAppsSettings(s?.apps)
  if (!apps.installed.includes(EMI_PAY_LATER_ID)) {
    return { installed: false, config: null, snapmintMerchantId: null, deals: null }
  }
  const settings = parseEmiWidgetSettings(appSettingsOf(apps, EMI_PAY_LATER_ID))
  const payments = parsePaymentSettings(s?.payments)
  const config = emiOffersConfig(settings, payments)
  return {
    installed: true,
    config,
    snapmintMerchantId: config ? snapmintMerchantIdOf(settings, payments) : null,
    deals: config ? settings.offers : null,
  }
}

/**
 * The offers this request's visitor may see: Velocity on its Sandbox keys only for the store's
 * staff (`emiForBuyer`). Every page that draws EMI goes through this or `storeKeptEmi`.
 */
export async function emiForRequest(
  storeId: string,
  offers: StoreEmiOffers,
): Promise<StoreEmiOffers> {
  if (!offers.config) return offers
  const config = emiForBuyer(offers.config, { staff: await isStaffShopper(storeId) })
  return config === offers.config ? offers : { ...offers, config }
}

/** The product page's offers with the merchant's Snapmint plans in (a network read, cached). */
export async function withSnapmintPlans(offers: StoreEmiOffers): Promise<StoreEmiOffers> {
  if (!offers.config || !offers.snapmintMerchantId) return offers
  const terms = await snapmintPlanTerms(offers.snapmintMerchantId)
  return { ...offers, config: withSnapmintTerms(offers.config, terms) }
}

/** The Razorpay key id of a ready Razorpay provider in the config, for its card EMI banks. */
function razorpayKeyOf(config: EmiOffersConfig | null): string | null {
  const p = config?.providers.find((x) => x.id === 'razorpay')
  return p?.id === 'razorpay' ? p.razorpayKeyId : null
}

/**
 * The product page's offers with the merchant's Snapmint plans and Razorpay card EMI banks in
 * (two network reads side by side, each cached; the page waits at most 1.5 s for either).
 */
export async function withEmiPlans(offers: StoreEmiOffers): Promise<StoreEmiOffers> {
  if (!offers.config) return offers
  const [snap, banks] = await Promise.all([
    withSnapmintPlans(offers),
    razorpayEmiBanks(razorpayKeyOf(offers.config)),
  ])
  return { ...snap, config: banks ? withRazorpayTerms(snap.config, banks) : snap.config }
}

/**
 * The store's EMI config for product tiles in lists, the cart and checkout's payment step, with
 * the merchant's Snapmint plans and Razorpay banks only when this process already holds them:
 * these pages never wait for a provider, so on a cold cache they show the estimate ("or from
 * ₹X/month"). Same cached read as the product page. Each caller checks its own placement
 * (`emiConfigWhere`).
 */
export async function storeKeptEmi(storeId: string): Promise<EmiOffersConfig | null> {
  const offers = await emiForRequest(
    storeId,
    await storeRead(storeId, 'emi-offers', (tx) => storeEmiOffers(tx, storeId)),
  )
  if (!offers.config) return null
  const config = withSnapmintTerms(offers.config, keptSnapmintPlanTerms(offers.snapmintMerchantId))
  const banks = keptRazorpayEmiBanks(razorpayKeyOf(config))
  return banks ? withRazorpayTerms(config, banks) : config
}

/**
 * The tiles' EMI config for this request (`tileEmiConfig`): where the theme's "EMI offers" embed
 * puts the offer on cards. A preview always draws it: the canvas hides it while the embed is off
 * (`data-card-emi`), so switching the embed on shows it without a reload.
 */
export async function requestTileEmi(
  storeId: string,
  theme: Pick<Theme, 'appEmbeds'>,
  preview: boolean,
): Promise<EmiOffersConfig | null> {
  const showOnCards = preview || emiPlacement(theme).onCards
  return tileEmiConfig({
    config: showOnCards ? await storeKeptEmi(storeId) : null,
    abroad: isAbroad((await headers()).get(MARKET_HEADERS.country) ?? 'IN'),
    showOnCards,
  })
}
