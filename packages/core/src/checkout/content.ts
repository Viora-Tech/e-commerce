/** SOURCE OF TRUTH: checkout wording overrides — WHAT: Settings → Checkout → Checkout content (#158): which checkout strings a merchant may reword, per language (English, Hindi), stored per store on `preferences.checkout.content`, and the pure merge the storefront runs over its own defaults (`apps/storefront/src/data/checkout.ts`) / WHY: shops want their own words ("Mobile number for the delivery boy"), and the defaults must stay in one place */
import { z } from 'zod'
import { type CheckoutTextKey, type CheckoutTextOverrides, isCheckoutTextKey } from './content-text'

export * from './content-text'

const CHECKOUT_TEXT_LANGUAGES = ['en', 'hi'] as const
export type CheckoutTextLanguage = (typeof CHECKOUT_TEXT_LANGUAGES)[number]

/** Longest override; a label or a short hint, never a paragraph. */
export const CHECKOUT_TEXT_MAX = 200

/** One language's overrides: known keys only, trimmed, blanks dropped (blank means "our default"). */
const OverridesSchema = z
  .record(z.string(), z.string().max(CHECKOUT_TEXT_MAX))
  .default({})
  .transform((raw) => {
    const out: Partial<Record<CheckoutTextKey, string>> = {}
    for (const [k, v] of Object.entries(raw)) {
      const text = v.trim()
      if (isCheckoutTextKey(k) && text) out[k] = text
    }
    return out
  })

export const CheckoutTextSchema = z.object({
  en: OverridesSchema,
  hi: OverridesSchema,
})
export type CheckoutText = z.infer<typeof CheckoutTextSchema>
/**
 * The overrides for a shopper's language. Hindi falls back key by key to the English
 * override, then to our default; any other language gets the English overrides.
 */
export function checkoutTextFor(text: CheckoutText, locale: string): CheckoutTextOverrides {
  return locale === 'hi' ? { ...text.en, ...text.hi } : { ...text.en }
}
