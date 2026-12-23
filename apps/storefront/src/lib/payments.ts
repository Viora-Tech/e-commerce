import 'server-only'
import { settingsSecret } from '@commerce/config'
import {
  checkoutMethodsOf,
  type FallbackTry,
  fallbackChain,
  type GatewaySupports,
  gatewayOffersEmi,
  hiddenGateways,
  intlBankAccountFor,
  isGatewayHidden,
  isGatewayProvider,
  isLenderProvider,
  MANUAL_ROW_IDS,
  type ManualRowId,
  manualRowOn,
  manualRowReady,
  methodsForGateway,
  type OnlineMethodId,
  type PaymentAdjustment,
  type PaymentMethodRule,
  type PaymentRegistry,
  parsePaymentSettings,
  refreshPaymentCredentials,
  resolvePaymentProviders,
  resolveStartedPaymentProviders,
} from '@commerce/core'
import { registriesForStore } from '@commerce/core/registries'
import type { StoreTx } from '@commerce/db'
import { store } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import { type PaymentProvider, providersForBuyer } from '@commerce/payments'
import { velocityTermsOf } from '@commerce/plugin-emi/offer'
import { eq } from 'drizzle-orm'

/** Why a lender cannot take this order: the lender turned the shopper away, or the amount does. */
export type LenderBlock = 'shopper' | 'amount'

export type CheckoutMethod = {
  id: string
  label: string
  /** Fee or discount the merchant attached to this method; undefined when none. */
  adjustment?: PaymentAdjustment | undefined
  /** For the main gateway: the ways to pay the merchant turned on, in their order. */
  methods?: OnlineMethodId[] | undefined
  /** The gateway runs on its test keys: shown as "Test mode", no real money moves. */
  test?: boolean | undefined
  /** For the shop's own UPI ID / bank transfer: which of the two rows are on. */
  manualKinds?: ManualRowId[] | undefined
  /**
   * Markets: on a market in another currency, this way to pay charges in it (Razorpay's cards
   * and PayPal, or a bank transfer to the shop's account in that currency).
   */
  abroad?: { currency: string; paypal?: boolean | undefined } | undefined
  /** A lender that cannot take this order: shown with the reason, never picked. */
  blocked?: LenderBlock | undefined
  /**
   * Velocity: the order limits the merchant set in its app (22 Dec 2026), in paise; null: no
   * limit. Outside them the row is blocked like Snapmint's (`lender-block.ts`).
   */
  limits?: { minPaise: number | null; maxPaise: number | null } | undefined
}

/** The merchant's own order limits for a lender, when it has any (Velocity's app). */
function lenderLimitsOf(
  providers: Record<string, Record<string, string>>,
  id: string,
): CheckoutMethod['limits'] {
  if (id !== 'velocity') return undefined
  const { minPaise, maxPaise } = velocityTermsOf(providers.velocity)
  return minPaise === null && maxPaise === null ? undefined : { minPaise, maxPaise }
}

/** The online methods each gateway can take, from its app's factory. */
const supportsOf =
  (registry: PaymentRegistry): GatewaySupports =>
  (id) =>
    registry.get(id)?.methods

async function loadSettings(tx: StoreTx, storeId: string) {
  const [s] = await tx.select({ payments: store.payments }).from(store).where(eq(store.id, storeId))
  return parsePaymentSettings(s?.payments)
}

async function providersOf(
  tx: StoreTx,
  storeId: string,
  resolve: typeof resolvePaymentProviders | typeof resolveStartedPaymentProviders,
) {
  const { payments } = await registriesForStore(tx, storeId)
  const secret = settingsSecret()
  // Renew a gateway's OAuth token before it is used; a no-op unless one is due.
  const refreshed = await refreshPaymentCredentials({ storeId, tx }, payments, secret)
  for (const r of refreshed) {
    if (!r.ok) {
      logger.warn('payment token refresh failed', {
        storeId,
        provider: r.providerId,
        reason: r.error,
      })
    }
  }
  const settings = await loadSettings(tx, storeId)
  const { providers, errors } = resolve(payments, settings, secret)
  if (errors.length) logger.warn('misconfigured payment providers', { storeId, errors })
  return providers
}

/** Who is paying: the store's own staff (signed in with "Sign in as customer") or a shopper. */
export type PaymentBuyer = { staff: boolean }

/**
 * Providers the store has enabled and configured, in checkout order: what a new payment may use.
 * A gateway whose sandbox is staff only (Velocity on its test keys) is left out unless `buyer`
 * is staff, so a shopper can neither see it nor pay with it. Default: a shopper.
 */
export const storePaymentProviders = async (
  tx: StoreTx,
  storeId: string,
  buyer: PaymentBuyer = { staff: false },
) => providersForBuyer(await providersOf(tx, storeId, resolvePaymentProviders), buyer)

/**
 * Providers that may answer for a payment already started: also a gateway switched off since,
 * while its keys are saved. Only to confirm or look up a payment, never to start one.
 */
export const storeStartedPaymentProviders = (tx: StoreTx, storeId: string) =>
  providersOf(tx, storeId, resolveStartedPaymentProviders)

/**
 * Gateway ids checkout hides now: their keys were refused and have not passed a check since
 * (`payments/gateway-health.ts`; one past its cool-down is checked here first).
 */
async function storeHiddenGateways(
  tx: StoreTx,
  storeId: string,
  providers: PaymentProvider[],
): Promise<ReadonlySet<string>> {
  return hiddenGateways(tx, storeId, providers)
}

/** The provider ids among `providers` that checkout hides now (for the form to drop). */
export async function storeUnavailableMethods(
  tx: StoreTx,
  storeId: string,
  providers: PaymentProvider[],
): Promise<string[]> {
  const hidden = await storeHiddenGateways(tx, storeId, providers)
  return providers.filter((p) => isGatewayHidden(hidden, p.id)).map((p) => p.id)
}

/**
 * What the checkout form shows: one option per configured provider, in the
 * order of the merchant's "Shoppers can pay with" row (the `enabled` list is
 * saved in that order), plus its price adjustment. The main gateway's option
 * carries the online methods it offers, so the shopper sees "UPI, Cards".
 */
export async function storeCheckoutMethods(
  tx: StoreTx,
  storeId: string,
  /** Markets: the checkout's currency; another than rupees offers only what works abroad. */
  opts: {
    currency?: string | null | undefined
    /** The store's staff: also the gateways whose sandbox is staff only. */
    staff?: boolean | undefined
  } = {},
): Promise<CheckoutMethod[]> {
  const providers = await storePaymentProviders(tx, storeId, { staff: opts.staff === true })
  const settings = await loadSettings(tx, storeId)
  const supports = supportsOf((await registriesForStore(tx, storeId)).payments)
  const manual = settings.providers.manual
  // A gateway that refused the store's keys stays off checkout until they pass a check again.
  const hidden = await storeHiddenGateways(tx, storeId, providers)
  const currency = opts.currency?.toUpperCase()
  if (currency && currency !== 'INR') {
    return methodsAbroad(providers, hidden, settings, currency)
  }
  // Each gateway carries the methods routed to it (all of them for a single gateway); a
  // gateway that takes none is left out.
  return providers.flatMap((p) => {
    if (isGatewayHidden(hidden, p.id)) return []
    const methods = isGatewayProvider(p.id)
      ? methodsForGateway(settings, p.id, supports)
      : undefined
    if (methods && methods.length === 0) return []
    const manualKinds =
      p.id === 'manual'
        ? MANUAL_ROW_IDS.filter(
            (k) => manualRowOn(settings.manualRows, k) && manualRowReady(k, manual),
          )
        : undefined
    // On only for transfers abroad (no UPI ID or Indian bank row on): nothing to offer in India.
    if (manualKinds?.length === 0) return []
    return [
      {
        id: p.id,
        label: p.label,
        adjustment: settings.adjustments[p.id],
        methods,
        test: p.mode === 'test' ? true : undefined,
        manualKinds,
        limits: lenderLimitsOf(settings.providers, p.id),
      },
    ]
  })
}

/**
 * Ways to pay on a market abroad (/us): only providers that charge in the market's currency.
 * A gateway (Razorpay) offers cards and PayPal there, whatever its Indian method row says; the
 * shop's own transfer offers its account in that currency, never the UPI ID or Indian bank, and
 * without the UPI discount. UPI apps, Snapmint and cash on delivery are Indian ways to pay.
 */
function methodsAbroad(
  providers: PaymentProvider[],
  hidden: ReadonlySet<string>,
  settings: Awaited<ReturnType<typeof loadSettings>>,
  currency: string,
): CheckoutMethod[] {
  return providers.flatMap((p): CheckoutMethod[] => {
    if (isGatewayHidden(hidden, p.id) || p.chargesPresentment !== true) return []
    if (p.id === 'manual') {
      if (!intlBankAccountFor(settings.intlBank, currency)) return []
      return [{ id: p.id, label: p.label, manualKinds: [], abroad: { currency } }]
    }
    if (!isGatewayProvider(p.id)) return []
    return [
      {
        id: p.id,
        label: p.label,
        adjustment: settings.adjustments[p.id],
        methods: ['card'],
        test: p.mode === 'test' ? true : undefined,
        abroad: { currency, paypal: p.offersPaypal === true },
      },
    ]
  })
}

/**
 * The gateways checkout tries next when `providerId` cannot open the payment, in the
 * merchant's fallback order, each offering the methods the shopper was shown (audit #150).
 * Empty for a store with one gateway or without a saved routing.
 */
export async function storePaymentFallbacks(
  tx: StoreTx,
  storeId: string,
  providers: PaymentProvider[],
  providerId: string,
): Promise<FallbackTry<PaymentProvider>[]> {
  if (!isGatewayProvider(providerId)) return []
  const settings = await loadSettings(tx, storeId)
  const supports = supportsOf((await registriesForStore(tx, storeId)).payments)
  const offered = methodsForGateway(settings, providerId, supports)
  const hidden = await storeHiddenGateways(tx, storeId, providers)
  return fallbackChain(settings, providerId, offered, supports).flatMap((step) => {
    const provider = providers.find((p) => p.id === step.gatewayId)
    return provider && !isGatewayHidden(hidden, provider.id)
      ? [{ provider, methods: step.methods }]
      : []
  })
}

/** The methods the cart names, from the store's own row, so it never lists one checkout lacks. */
export async function storeCartMethods(tx: StoreTx, storeId: string): Promise<string[]> {
  const settings = await loadSettings(tx, storeId)
  const on = checkoutMethodsOf(settings).filter((m) => m.on)
  const gateway = settings.enabled.some(isGatewayProvider)
  return on.flatMap((m) => {
    if (m.id === 'cod') return settings.enabled.includes('cod') ? [m.id] : []
    return gateway ? [m.id] : []
  })
}

/** True when Razorpay or Cashfree is enabled with EMI on (the method row, or the older EMI switch). */
export async function storeOffersEmi(tx: StoreTx, storeId: string): Promise<boolean> {
  return gatewayOffersEmi(await loadSettings(tx, storeId))
}

/**
 * The store's discount for paying by UPI or bank transfer to its own account (the `manual`
 * method's adjustment), when that method is on and the adjustment takes money off; null
 * otherwise. The product page shows the price after it ("₹6,304 with UPI").
 */
export async function storeUpiDiscount(
  tx: StoreTx,
  storeId: string,
): Promise<PaymentAdjustment | null> {
  const settings = await loadSettings(tx, storeId)
  const adjustment = settings.adjustments.manual
  if (!settings.enabled.includes('manual') || !adjustment || adjustment.value >= 0) return null
  return adjustment
}

/**
 * Settings → Payments → Payment rules (#150), for the checkout to hide the ways to pay they
 * hide as the total and PIN code change. `placeOrder` re-checks them.
 */
export async function storePaymentMethodRules(
  tx: StoreTx,
  storeId: string,
): Promise<PaymentMethodRule[]> {
  return (await loadSettings(tx, storeId)).methodRules ?? []
}

/** Paid outside a gateway; never the target of "Pay online instead". */
const OFFLINE_METHODS: ReadonlySet<string> = new Set(['manual', 'cod', 'gift_card', 'store_credit'])

/**
 * The gateway a transfer order can pay through instead (issue 1010): the first online option in
 * the store's checkout order. A gateway on its test keys is offered only for a test order, so a
 * real order never "pays" with test money. `except` leaves out the way to pay that just failed.
 * Null when the store takes no (other) online payments.
 */
export async function payOnlineGateway(
  tx: StoreTx,
  storeId: string,
  isTestOrder: boolean,
  except?: string | undefined,
): Promise<{ method: CheckoutMethod; provider: PaymentProvider } | null> {
  const methods = await storeCheckoutMethods(tx, storeId)
  // Leaving a lender goes to a gateway, never to another lender.
  const skipLenders = !!except && isLenderProvider(except)
  const method = methods.find(
    (m) =>
      !OFFLINE_METHODS.has(m.id) &&
      m.id !== except &&
      !(skipLenders && isLenderProvider(m.id)) &&
      (isTestOrder || !m.test),
  )
  if (!method) return null
  const provider = (await storePaymentProviders(tx, storeId)).find((p) => p.id === method.id)
  return provider ? { method, provider } : null
}
