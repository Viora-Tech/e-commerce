/** SOURCE OF TRUTH: payment method rule checks — WHAT: which ways to pay the store's rules hide for an order / WHY: the checkout runs it in the browser, so it has no zod; the rules' schema is in `method-rules.ts`, which exports all of this too */
import type { PaymentMethodRule } from './method-rules'

export type MethodRuleOrder = {
  /** Items that are not gift cards, after the discount, plus shipping. */
  orderValuePaise: number
  /** The delivery PIN code, six digits (blank before the shopper types one). */
  pincode: string
  productIds: readonly string[]
}

/** The conditions a rule sets, each answered for this order. A rule with none never fires. */
function conditionResults(rule: PaymentMethodRule, order: MethodRuleOrder): boolean[] {
  const out: boolean[] = []
  if (rule.totalAbovePaise !== null) out.push(order.orderValuePaise > rule.totalAbovePaise)
  if (rule.totalBelowPaise !== null) out.push(order.orderValuePaise < rule.totalBelowPaise)
  if (rule.pincodes.length > 0)
    out.push(rule.pincodes.includes(order.pincode.replace(/[\s-]/g, '')))
  if (rule.productIds.length > 0)
    out.push(order.productIds.some((id) => rule.productIds.includes(id)))
  return out
}

/** Whether a rule fires for this order. */
export function ruleMatches(rule: PaymentMethodRule, order: MethodRuleOrder): boolean {
  if (!rule.enabled) return false
  const results = conditionResults(rule, order)
  if (results.length === 0) return false
  return rule.match === 'all' ? results.every(Boolean) : results.some(Boolean)
}

/** Every payment provider id the store's rules hide for this order. */
export function hiddenPaymentMethods(
  rules: readonly PaymentMethodRule[] | undefined,
  order: MethodRuleOrder,
): Set<string> {
  const hidden = new Set<string>()
  for (const rule of rules ?? []) {
    if (ruleMatches(rule, order)) for (const m of rule.methods) hidden.add(m)
  }
  return hidden
}
