import type { EmiBankOffer, EmiPlan } from '@commerce/blocks'

/*
 * Razorpay's card EMI plans, as Razorpay Checkout and its Affordability Widget show them. Pure
 * and free of zod, so the storefront's buy box runs it in the browser for the selected variant.
 *
 * Source: Razorpay's Methods API (`GET https://api.razorpay.com/v1/methods?key_id=<key id>`,
 * https://razorpay.com/docs/payments/payment-gateway/s2s-integration/payment-methods/methods-api/),
 * which needs only the public key id. Its `emi_plans` is keyed by bank code
 * (`{ "HDFC": { "min_amount": 300000, "plans": { "3": 15, "6": 15 } } }`): the smallest amount
 * in paise and, per tenure in months, the bank's yearly interest rate in percent. Codes ending in
 * `_DC` are debit card EMI; every other code is credit card EMI. Only the banks enabled for the
 * merchant's account are listed.
 */

/** One bank's card EMI terms, read from Razorpay's `emi_plans`. */
export type RazorpayEmiBankTerms = {
  code: string
  minAmountPaise: number
  /** Tenure in months and the yearly interest rate in percent, shortest first. */
  plans: { months: number; ratePct: number }[]
}

/** The public Methods API URL for a key id; null for anything that is not a `rzp_` key id. */
export function razorpayMethodsUrl(keyId: string | null | undefined): string | null {
  if (!keyId || !/^rzp_(test|live)_[A-Za-z0-9]{6,40}$/.test(keyId)) return null
  return `https://api.razorpay.com/v1/methods?key_id=${keyId}`
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function plansOf(raw: unknown): { months: number; ratePct: number }[] {
  // Razorpay sends `{ "3": 15 }`; an array of `{ duration, interest }` is read the same way.
  const pairs: [unknown, unknown][] = Array.isArray(raw)
    ? raw.filter(isRecord).map((p) => [p.duration ?? p.months, p.interest ?? p.rate])
    : isRecord(raw)
      ? Object.entries(raw)
      : []
  return pairs
    .map(([m, r]) => ({ months: Number(m), ratePct: Number(r) }))
    .filter(
      (p) =>
        Number.isInteger(p.months) &&
        p.months > 0 &&
        p.months <= 60 &&
        Number.isFinite(p.ratePct) &&
        p.ratePct >= 0 &&
        p.ratePct < 100,
    )
    .sort((a, b) => a.months - b.months)
}

/**
 * The banks in a Methods API response, in Razorpay's order; null when the response carries no
 * readable `emi_plans` (then the page shows the estimate or Razorpay's own widget).
 */
export function parseRazorpayEmiPlans(json: unknown): RazorpayEmiBankTerms[] | null {
  if (!isRecord(json) || !isRecord(json.emi_plans)) return null
  const banks: RazorpayEmiBankTerms[] = []
  for (const [code, raw] of Object.entries(json.emi_plans)) {
    if (!/^[A-Za-z0-9_]{2,20}$/.test(code) || !isRecord(raw)) continue
    const plans = plansOf(raw.plans)
    const min = Number(raw.min_amount ?? 0)
    if (plans.length === 0) continue
    banks.push({ code, minAmountPaise: Number.isFinite(min) && min > 0 ? min : 0, plans })
  }
  return banks
}

/**
 * The monthly instalment on a reducing balance, as card EMI is charged:
 * `P × r × (1 + r)^n / ((1 + r)^n − 1)` with `r` the monthly rate; the price ÷ months at 0%.
 */
export function razorpayMonthlyPaise(pricePaise: number, ratePct: number, months: number): number {
  if (ratePct <= 0) return Math.ceil(pricePaise / months)
  const r = ratePct / 1200
  const grow = (1 + r) ** months
  return Math.round((pricePaise * r * grow) / (grow - 1))
}

function bankPlan(pricePaise: number, months: number, ratePct: number): EmiPlan {
  const monthlyPaise = razorpayMonthlyPaise(pricePaise, ratePct, months)
  const extra = Math.max(0, monthlyPaise * months - pricePaise)
  return {
    months,
    monthlyPaise,
    downPaymentPaise: null,
    noCost: ratePct === 0,
    extraPaise: ratePct === 0 ? null : extra,
    ratePct,
  }
}

/** Every bank with card EMI for the price: its plans worked out, lowest monthly first per bank. */
export function razorpayBanksFor(
  pricePaise: number,
  terms: readonly RazorpayEmiBankTerms[],
): EmiBankOffer[] {
  return terms
    .filter((b) => pricePaise >= b.minAmountPaise)
    .map((b): EmiBankOffer => {
      const plans = b.plans.map((p) => bankPlan(pricePaise, p.months, p.ratePct))
      return {
        code: b.code,
        debit: b.code.toUpperCase().endsWith('_DC'),
        monthlyPaise: Math.min(...plans.map((p) => p.monthlyPaise)),
        plans,
      }
    })
}

/**
 * The provider's plans across banks, one per tenure: the bank plan with the lowest monthly
 * amount. What the line under the price and the product tiles name.
 */
export function bestPlanPerTenure(banks: readonly EmiBankOffer[]): EmiPlan[] {
  const best = new Map<number, EmiPlan>()
  for (const bank of banks) {
    for (const plan of bank.plans) {
      const kept = best.get(plan.months)
      if (!kept || plan.monthlyPaise < kept.monthlyPaise) best.set(plan.months, plan)
    }
  }
  return [...best.values()].sort((a, b) => a.months - b.months)
}
