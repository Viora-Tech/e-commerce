import type { EmiPlan } from '@commerce/blocks'

/*
 * Velocity's pay later plan for a price, worked out from the Velocity app's own settings
 * (22 Dec 2026): Velocity has no plan terms API, so the product page shows the plan the merchant
 * picked on Apps → Velocity → Connect (Pay in 3, 4 or 6) as equal parts of the price. Pure and
 * free of zod, so the storefront's buy box runs it in the browser for the selected variant.
 */

/** The parts a Velocity plan splits the price into. */
export const VELOCITY_PARTS = [3, 4, 6] as const
export type VelocityParts = (typeof VELOCITY_PARTS)[number]

/** What the product page needs from the Velocity app's saved settings. */
export type VelocityTerms = {
  parts: VelocityParts
  /** The merchant's smallest and largest order for Velocity, in paise; null: no limit. */
  minPaise: number | null
  maxPaise: number | null
}

/** The plan's parts from its saved `emiType` (`pay_in_4` → 4); Pay in 3 for anything else. */
export function velocityPartsOf(emiType: string | null | undefined): VelocityParts {
  const n = Number(/^pay_in_(\d)$/.exec(emiType ?? '')?.[1])
  return (VELOCITY_PARTS as readonly number[]).includes(n) ? (n as VelocityParts) : 3
}

/** A whole-rupee amount typed in the app (`"1500"`, `" 25,000 "`) in paise; null when empty or not one. */
export function rupeesFieldPaise(raw: string | null | undefined): number | null {
  const text = (raw ?? '').replace(/[,\s₹]/g, '')
  if (!/^\d{1,9}$/.test(text)) return null
  const rupees = Number(text)
  return rupees > 0 ? rupees * 100 : null
}

/** The Velocity app's saved settings (`payments.providers.velocity`) as product page terms. */
export function velocityTermsOf(
  saved: Record<string, string | undefined> | null | undefined,
): VelocityTerms {
  return {
    parts: velocityPartsOf(saved?.emiType),
    minPaise: rupeesFieldPaise(saved?.minOrderRupees),
    maxPaise: rupeesFieldPaise(saved?.maxOrderRupees),
  }
}

/**
 * Each part, rounded up to the whole rupee so the parts never add up to less than the price
 * (₹10,000 in 3 → ₹3,334).
 */
export function velocityPartPaise(pricePaise: number, parts: number): number {
  return Math.ceil(pricePaise / parts / 100) * 100
}

/**
 * The plan for a price: `parts` equal parts, nothing paid apart. Velocity's fee is paid by the
 * merchant (subvention), so the plan adds nothing to the price and reads as No cost, unless the
 * shop adds its own fee for paying with Velocity at checkout (`fee`): then it is never called
 * No cost, the same rule as Snapmint (22 Dec 2026). Empty outside the merchant's order limits.
 */
export function velocityPlansFor(pricePaise: number, terms: VelocityTerms, fee = false): EmiPlan[] {
  if (!Number.isFinite(pricePaise) || pricePaise <= 0) return []
  if (terms.minPaise !== null && pricePaise < terms.minPaise) return []
  if (terms.maxPaise !== null && pricePaise > terms.maxPaise) return []
  return [
    {
      months: terms.parts,
      monthlyPaise: velocityPartPaise(pricePaise, terms.parts),
      downPaymentPaise: null,
      noCost: !fee,
      extraPaise: null,
    },
  ]
}
