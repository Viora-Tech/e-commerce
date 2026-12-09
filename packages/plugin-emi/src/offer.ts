/** SOURCE OF TRUTH: EMI & pay later app — WHAT its settings mean and WHEN the product page shows an offer. */
import { type CheckoutMethod, checkoutMethodsOf } from '@commerce/core/payment-methods'
import { z } from 'zod'
import type {
  EmiDisplayConfig,
  EmiOffersConfig,
  EmiProviderConfig,
  SnapmintPlanTerms,
} from './offer-for'
import { isSnapmintMerchantId } from './snapmint-script'

export {
  cheapestOffer,
  type EmiDisplayConfig,
  type EmiOffersConfig,
  type EmiPlacementsConfig,
  type EmiProviderConfig,
  emiOfferFor,
  providerOfferFor,
  type RazorpayEmiBankTerms,
  type SnapmintPlanTerms,
  withRazorpayTerms,
  withSnapmintTerms,
} from './offer-for'
export {
  bestPlanPerTenure,
  parseRazorpayEmiPlans,
  razorpayBanksFor,
  razorpayMethodsUrl,
  razorpayMonthlyPaise,
} from './razorpay-plans'
export { snapmintPlansFor } from './snapmint-plans'
export {
  isSnapmintMerchantId,
  parseSnapmintPlanTerms,
  snapmintMerchantScriptUrl,
} from './snapmint-script'

/*
 * Pure (no database, no network), so the storefront's client components and
 * the admin import it through `@commerce/plugin-emi/offer`. Settings live in
 * the store's existing `store.apps` JSON under this app's id (no table, no
 * migration); the admin writes them through the API, the storefront reads
 * them with the payment settings and calls `emiOffersConfig`.
 */

export const EMI_PAY_LATER_ID = 'emi-pay-later'

/**
 * Who can give the EMI, in the order the product page lists them. Razorpay and Cashfree take
 * EMI inside their checkout (Razorpay also has an official product-page widget); Snapmint is
 * its own way to pay at checkout.
 */
export const EMI_PROVIDERS = ['razorpay', 'snapmint', 'cashfree'] as const
export type EmiProvider = (typeof EMI_PROVIDERS)[number]

const minPrice = z.number().int().min(0).max(100_000_000)

/** The ticked providers, each once, in `EMI_PROVIDERS` order whatever order they were sent in. */
const providerList = z
  .array(z.enum(EMI_PROVIDERS))
  .max(EMI_PROVIDERS.length * 2)
  .transform((list) => EMI_PROVIDERS.filter((id) => list.includes(id)))

/** Tenures a merchant may make No Cost EMI on Razorpay (they pay the bank's interest). */
export const NO_COST_MONTHS = [3, 6, 9, 12] as const

/** The ticked No Cost EMI months, each once, shortest first. */
const noCostList = z
  .array(z.union(NO_COST_MONTHS.map((m) => z.literal(m))))
  .max(NO_COST_MONTHS.length * 2)
  .transform((list) => NO_COST_MONTHS.filter((m) => list.includes(m)))

/** Razorpay's EMI: which kinds shoppers can use, from what order amount, which months cost nothing. */
export const RazorpayEmiSettingsSchema = z.object({
  credit: z.boolean().default(true),
  debit: z.boolean().default(true),
  cardless: z.boolean().default(true),
  /** LazyPay, ICICI PayLater and the like: off until the merchant turns it on. */
  payLater: z.boolean().default(false),
  /** Card EMI shows only from this price; most banks start at ₹3,000. */
  minOrderPaise: minPrice.default(300_000),
  /**
   * Months shown as No Cost EMI (₹0 interest). Display only: the merchant sets the matching
   * No Cost EMI offer in their Razorpay dashboard; checkout prices are not changed here.
   */
  noCostMonths: noCostList.default([]),
})
export type RazorpayEmiSettings = z.infer<typeof RazorpayEmiSettingsSchema>

/** Snapmint: from what order amount, and whether the plans show the part paid now. */
export const SnapmintEmiSettingsSchema = z.object({
  minOrderPaise: minPrice.default(150_000),
  showDownPayment: z.boolean().default(true),
})
export type SnapmintEmiSettings = z.infer<typeof SnapmintEmiSettingsSchema>

/** Where shoppers see the offer, and the widget's optional lines. */
export const EmiPlacementsSchema = z.object({
  productPage: z.boolean().default(true),
  cart: z.boolean().default(true),
  checkout: z.boolean().default(true),
  /** "from ₹X/month" under product tiles in lists (the theme's embed must allow it too). */
  tiles: z.boolean().default(false),
  /** The merchant's own offers line ("Save up to ₹1,500 with HDFC card offers"). */
  offersLine: z.boolean().default(false),
  /** "Secured by Razorpay · Your bank sets the final plan at payment". */
  securedBy: z.boolean().default(true),
})
export type EmiPlacements = z.infer<typeof EmiPlacementsSchema>

const offersText = z.string().trim().max(120)

export const EmiWidgetSettingsSchema = z.object({
  /** Show the offer to shoppers at all (every placement below). */
  enabled: z.boolean().default(true),
  /** Whose EMI the product page shows; more than one can be on. */
  providers: providerList.default(['razorpay']),
  /** Products cheaper than this show nothing; most lenders start around ₹1,000. */
  minPricePaise: minPrice.default(100_000),
  razorpay: RazorpayEmiSettingsSchema.default(RazorpayEmiSettingsSchema.parse({})),
  snapmint: SnapmintEmiSettingsSchema.default(SnapmintEmiSettingsSchema.parse({})),
  placements: EmiPlacementsSchema.default(EmiPlacementsSchema.parse({})),
  /** The offers line's words, typed by the merchant; nothing shows while it is empty. */
  offersText: offersText.default(''),
})
export type EmiWidgetSettings = z.infer<typeof EmiWidgetSettingsSchema>

/**
 * A save from the settings page. Written out rather than `.partial()`, which
 * in zod 4 fills every missing field with its default and would reset what
 * the merchant saved before. The grouped settings are sent whole.
 */
export const EmiWidgetSettingsPatchSchema = z.object({
  enabled: z.boolean().optional(),
  providers: providerList.optional(),
  minPricePaise: minPrice.optional(),
  razorpay: RazorpayEmiSettingsSchema.optional(),
  snapmint: SnapmintEmiSettingsSchema.optional(),
  placements: EmiPlacementsSchema.optional(),
  offersText: offersText.optional(),
})
export type EmiWidgetSettingsPatch = z.infer<typeof EmiWidgetSettingsPatchSchema>

export const defaultEmiWidgetSettings: EmiWidgetSettings = EmiWidgetSettingsSchema.parse({})

/** The one provider the app had before several could be on (until 5 Dec 2026). */
const LEGACY_GATEWAYS: readonly string[] = ['razorpay', 'cashfree']

/**
 * Settings saved before 5 Dec 2026 hold one `gateway`; they read as a list of that one
 * provider. Nothing is migrated in the database: the next save writes the new shape.
 */
function migrated(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const o = raw as Record<string, unknown>
  if ('providers' in o) return o
  const { gateway, ...rest } = o
  return typeof gateway === 'string' && LEGACY_GATEWAYS.includes(gateway)
    ? { ...rest, providers: [gateway] }
    : rest
}

export function parseEmiWidgetSettings(raw: unknown): EmiWidgetSettings {
  const r = EmiWidgetSettingsSchema.safeParse(migrated(raw ?? {}))
  return r.success ? r.data : defaultEmiWidgetSettings
}

/** The slice of `store.payments` this app reads. `PaymentSettings` satisfies it. */
export type EmiPaymentsView = {
  enabled: string[]
  methods?: CheckoutMethod[] | undefined
  providers?: Record<string, Record<string, string>> | undefined
}

/**
 * Whether one provider can show on the product page, in the order a merchant would fix it:
 * connected and taking payments, then (Razorpay, Cashfree) EMI on at checkout.
 */
export type EmiProviderStatus = 'ready' | 'not-connected' | 'emi-off-at-checkout'

export function emiProviderStatus(id: EmiProvider, payments: EmiPaymentsView): EmiProviderStatus {
  if (!payments.enabled.includes(id)) return 'not-connected'
  if (id === 'snapmint') {
    return isSnapmintMerchantId(payments.providers?.snapmint?.merchantId?.trim())
      ? 'ready'
      : 'not-connected'
  }
  const emi = checkoutMethodsOf(payments).find((m) => m.id === 'emi')
  return emi?.on ? 'ready' : 'emi-off-at-checkout'
}

/**
 * Why the product page does or does not show an offer. `ready` (at least one ticked provider
 * ready) is the only state that shows anything; the page lists each provider's own status.
 */
export type EmiReadiness = 'off' | 'no-provider' | 'not-ready' | 'ready'

export function emiReadiness(settings: EmiWidgetSettings, payments: EmiPaymentsView): EmiReadiness {
  if (!settings.enabled) return 'off'
  if (settings.providers.length === 0) return 'no-provider'
  return settings.providers.some((id) => emiProviderStatus(id, payments) === 'ready')
    ? 'ready'
    : 'not-ready'
}

/**
 * The Razorpay key id the official widget needs (the public `rzp_…` id,
 * never the secret), when Razorpay is ticked and one is saved.
 */
export function razorpayKeyIdOf(settings: EmiWidgetSettings, payments: EmiPaymentsView) {
  if (!settings.providers.includes('razorpay')) return null
  const keyId = payments.providers?.razorpay?.keyId
  return keyId?.startsWith('rzp_') ? keyId : null
}

/**
 * The store's Snapmint merchant id, when Snapmint is ticked and ready: the storefront server
 * reads the merchant's plans with it (`snapmint-script.ts`). Public (it is in the URL of
 * Snapmint's widget script on every Snapmint merchant's site); the merchant key and token never
 * leave the payment settings.
 */
export function snapmintMerchantIdOf(settings: EmiWidgetSettings, payments: EmiPaymentsView) {
  if (!settings.enabled || !settings.providers.includes('snapmint')) return null
  if (emiProviderStatus('snapmint', payments) !== 'ready') return null
  return payments.providers?.snapmint?.merchantId?.trim() ?? null
}

/** What the widget shows besides the plans, from the settings (`EmiOffersConfig.display`). */
export function emiDisplayOf(settings: EmiWidgetSettings): EmiDisplayConfig {
  const text = settings.offersText.trim()
  return {
    noCostMonths: [...settings.razorpay.noCostMonths],
    offersText: settings.placements.offersLine && text ? text : null,
    securedBy: settings.placements.securedBy,
    showDownPayment: settings.snapmint.showDownPayment,
    cardKinds: { credit: settings.razorpay.credit, debit: settings.razorpay.debit },
    laterAtPayment: settings.razorpay.cardless || settings.razorpay.payLater,
  }
}

/**
 * Null unless the app is on and at least one ticked provider is ready; then the ready ones.
 * `snapmintTerms`: the merchant's Snapmint plans when the server could read them.
 */
export function emiOffersConfig(
  settings: EmiWidgetSettings,
  payments: EmiPaymentsView,
  snapmintTerms: SnapmintPlanTerms[] | null = null,
): EmiOffersConfig | null {
  if (emiReadiness(settings, payments) !== 'ready') return null
  const providers = EMI_PROVIDERS.filter(
    (id) => settings.providers.includes(id) && emiProviderStatus(id, payments) === 'ready',
  ).map((id): EmiProviderConfig => {
    if (id === 'razorpay') {
      return {
        id,
        razorpayKeyId: razorpayKeyIdOf(settings, payments),
        minPaise: settings.razorpay.minOrderPaise,
      }
    }
    if (id === 'snapmint')
      return { id, terms: snapmintTerms, minPaise: settings.snapmint.minOrderPaise }
    return { id }
  })
  return {
    minPricePaise: settings.minPricePaise,
    providers,
    display: emiDisplayOf(settings),
    placements: { ...settings.placements },
  }
}

/** The settings after a save: fields the patch leaves out keep their saved value. */
export function applyEmiSettingsPatch(
  current: EmiWidgetSettings,
  patch: EmiWidgetSettingsPatch,
): EmiWidgetSettings {
  const given = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
  return EmiWidgetSettingsSchema.parse({ ...current, ...given })
}
