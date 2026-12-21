/** SOURCE OF TRUTH: checkout wording keys — WHAT: the strings a merchant may reword and the merge that writes them over the storefront's defaults / WHY: the checkout runs the merge in the browser, so it has no zod; the saved settings are in `content.ts`, which exports all of this too */

/**
 * The strings a merchant can change, as dotted paths into the storefront's `checkoutContent`.
 * Only plain text: messages with numbers or amounts in them stay ours.
 */
export const CHECKOUT_TEXT_KEYS = [
  'sections.label.contact',
  'sections.label.address',
  'sections.label.shipping',
  'sections.label.payment',
  'express.heading',
  'fields.phone',
  'fields.phoneHint',
  'fields.email',
  'fields.emailOptional',
  'marketing.shareOrder',
  'fields.name',
  'fields.firstName',
  'fields.lastName',
  'fields.company',
  'fields.companyOptional',
  'fields.pincode',
  'fields.line1',
  'fields.line1Placeholder',
  'fields.line2',
  'fields.line2Required',
  'fields.city',
  'fields.state',
  'fields.note',
  'fields.notePlaceholder',
  'business',
  'summary',
  'placeOrder',
  'taxes',
] as const
export type CheckoutTextKey = (typeof CHECKOUT_TEXT_KEYS)[number]

/** Whether a path is one a merchant may reword. */
export const isCheckoutTextKey = (k: string): k is CheckoutTextKey =>
  (CHECKOUT_TEXT_KEYS as readonly string[]).includes(k)

export type CheckoutTextOverrides = Partial<Record<CheckoutTextKey, string>>

/**
 * `base` with the overrides written over it, path by path. Pure and structure-preserving: only
 * an existing string leaf is replaced, so functions, arrays and unknown paths are left alone.
 */
export function applyCheckoutText<T extends object>(base: T, overrides: CheckoutTextOverrides): T {
  let out: T = base
  for (const [key, value] of Object.entries(overrides)) {
    if (typeof value === 'string' && isCheckoutTextKey(key))
      out = setLeaf(out, key.split('.'), value)
  }
  return out
}

function setLeaf<T>(node: T, path: string[], value: string): T {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return node
  const [head, ...rest] = path as [string, ...string[]]
  const current = (node as Record<string, unknown>)[head]
  if (rest.length === 0) {
    return typeof current === 'string' ? ({ ...node, [head]: value } as T) : node
  }
  const next = setLeaf(current, rest, value)
  return next === current ? node : ({ ...node, [head]: next } as T)
}
