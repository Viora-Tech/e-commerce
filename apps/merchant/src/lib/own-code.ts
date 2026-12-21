import type { ApiClient } from '@commerce/api/client'
import { typedPaise } from './rupees'

type DiscountInput = Parameters<ApiClient['discounts']['create']>[0]

export const GIVES = ['percent', 'fixed', 'free_shipping'] as const
export const ENDS = ['never', 'week', 'month'] as const

export type OwnCode = {
  code: string
  gives: (typeof GIVES)[number]
  /** As typed: "15" for a percent, "200" or "199.50" for rupees. */
  amount: string
  ends: (typeof ENDS)[number]
  oncePerCustomer: boolean
}

export type OwnCodeProblem = 'code' | 'percent' | 'amount'

/** The server's own rule for a code. */
const CODE = /^[A-Za-z0-9-]{2,40}$/
const DAY_MS = 24 * 60 * 60 * 1000
const DAYS: Record<Exclude<OwnCode['ends'], 'never'>, number> = { week: 7, month: 30 }

/** "15" -> 1500, "7.5" -> 750 (basis points); nothing outside 1 to 100. */
function percentValue(text: string): number | null {
  const n = Number(text.replace(/[%\s]/g, ''))
  return Number.isFinite(n) && n >= 1 && n <= 100 ? Math.round(n * 100) : null
}

/** What `discounts.create` is asked for, or what has to be fixed first. */
export function ownDiscount(
  o: OwnCode,
  now: Date,
): { input: DiscountInput & { code: string; endsAt: Date | null } } | { problem: OwnCodeProblem } {
  const code = o.code.trim().toUpperCase()
  if (!CODE.test(code)) return { problem: 'code' }
  const value =
    o.gives === 'free_shipping'
      ? 0
      : o.gives === 'percent'
        ? percentValue(o.amount)
        : typedPaise(o.amount) || null
  if (value === null) return { problem: o.gives === 'percent' ? 'percent' : 'amount' }
  return {
    input: {
      title: code,
      kind: 'code',
      code,
      type: o.gives === 'free_shipping' ? 'shipping' : 'order',
      method: o.gives,
      value,
      ...(o.oncePerCustomer ? { usagePerCustomer: 1 } : {}),
      endsAt: o.ends === 'never' ? null : new Date(now.getTime() + DAYS[o.ends] * DAY_MS),
      status: 'active',
    },
  }
}
