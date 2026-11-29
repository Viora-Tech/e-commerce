/** SOURCE OF TRUTH: Cart drawer app discounts — WHAT: the Create discount builder's shape (Upcart's Overall, up to two Triggers and one Reward) and how it maps to and from a row of our discount engine (`toAppDiscountInput`, `appDiscountForm`), owned by the app (`managed_by = 'cart-upsell-discount'`) / WHY: the merchant builds cart offers in Upcart's words while checkout prices them with the one discount engine; browser-safe so the admin form validates with the same schema */
import { z } from 'zod'
import type { DiscountInput } from '../discounts/schemas'

/** `managed_by` of discounts made on the app's Discounts page (not the editor's reward tiers). */
export const CART_UPSELL_DISCOUNT_MANAGER = 'cart-upsell-discount'

export const MAX_APP_TRIGGERS = 2
const MAX_PICKED = 100

/** Upcart's trigger list, without Subscription and Customer is logged in (we have neither). */
export const APP_TRIGGER_KINDS = ['products', 'collections', 'cartTotal', 'cartQuantity'] as const
export type AppTriggerKind = (typeof APP_TRIGGER_KINDS)[number]

export const APP_REWARD_KINDS = ['gift', 'percent', 'fixed', 'freeShipping'] as const
export type AppRewardKind = (typeof APP_REWARD_KINDS)[number]

const TriggerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('products'), ids: z.array(z.uuid()).min(1).max(MAX_PICKED) }),
  z.object({ kind: z.literal('collections'), ids: z.array(z.uuid()).min(1).max(MAX_PICKED) }),
  z.object({ kind: z.literal('cartTotal'), paise: z.number().int().min(100).max(1_000_000_000) }),
  z.object({ kind: z.literal('cartQuantity'), quantity: z.number().int().min(1).max(10_000) }),
])
export type AppDiscountTrigger = z.infer<typeof TriggerSchema>

const RewardSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('gift'), productId: z.uuid() }),
  /** Basis points: 1000 = 10%. */
  z.object({ kind: z.literal('percent'), value: z.number().int().min(1).max(10_000) }),
  z.object({ kind: z.literal('fixed'), paise: z.number().int().min(100).max(100_000_000) }),
  z.object({ kind: z.literal('freeShipping') }),
])
export type AppDiscountReward = z.infer<typeof RewardSchema>

const SCOPES = new Set<AppTriggerKind>(['products', 'collections'])
const GOALS = new Set<AppTriggerKind>(['cartTotal', 'cartQuantity'])

export const AppDiscountFormSchema = z
  .object({
    title: z.string().trim().min(1).max(50),
    /** Empty: an automatic discount; else shoppers (or the drawer's code field) enter it. */
    code: z
      .string()
      .trim()
      .max(25)
      .regex(/^[A-Za-z0-9_-]*$/, 'Letters, numbers, - and _ only')
      .default(''),
    triggers: z.array(TriggerSchema).min(1).max(MAX_APP_TRIGGERS),
    reward: RewardSchema,
  })
  .superRefine((d, ctx) => {
    const kinds = d.triggers.map((t) => t.kind)
    const scopes = kinds.filter((k) => SCOPES.has(k)).length
    const goals = kinds.filter((k) => GOALS.has(k)).length
    if (scopes > 1 || goals > 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['triggers'],
        message: 'Use one product or collection trigger and one cart total or quantity trigger',
      })
    }
    if ((d.reward.kind === 'freeShipping' || d.reward.kind === 'gift') && scopes > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['reward'],
        message: 'Free shipping and a free gift go with a cart total or quantity trigger',
      })
    }
  })
export type AppDiscountForm = z.infer<typeof AppDiscountFormSchema>

/** What our discount engine stores for a builder form (`status` from Publish or Save draft). */
export function toAppDiscountInput(
  form: AppDiscountForm,
  combinesWith: DiscountInput['combinesWith'],
  status: 'active' | 'disabled',
): DiscountInput {
  const scope = form.triggers.find((t) => t.kind === 'products' || t.kind === 'collections')
  const total = form.triggers.find((t) => t.kind === 'cartTotal')
  const qty = form.triggers.find((t) => t.kind === 'cartQuantity')
  const r = form.reward
  const base = {
    title: form.title,
    kind: form.code ? ('code' as const) : ('automatic' as const),
    code: form.code || null,
    minSubtotalPaise: total?.kind === 'cartTotal' ? total.paise : null,
    minQuantity: qty?.kind === 'cartQuantity' ? qty.quantity : null,
    appliesTo: 'all' as const,
    appliesToIds: [] as string[],
    shippingStates: [],
    customerEligibility: 'all' as const,
    eligibleIds: [],
    combinesWith,
    status,
  }
  const scoped =
    scope && (scope.kind === 'products' || scope.kind === 'collections')
      ? { appliesTo: scope.kind, appliesToIds: scope.ids }
      : null
  if (r.kind === 'gift') {
    return {
      ...base,
      type: 'gift',
      method: 'percent',
      value: 10_000,
      appliesTo: 'products',
      appliesToIds: [r.productId],
    }
  }
  if (r.kind === 'freeShipping') {
    return { ...base, type: 'shipping', method: 'free_shipping', value: 0 }
  }
  const money = r.kind === 'percent' ? { method: 'percent' as const, value: r.value } : null
  const fixed = r.kind === 'fixed' ? { method: 'fixed' as const, value: r.paise } : null
  return {
    ...base,
    ...(scoped ?? {}),
    type: scoped ? 'products' : 'order',
    ...((money ?? fixed) as { method: 'percent' | 'fixed'; value: number }),
  }
}

type DiscountRowLike = {
  title: string
  code: string | null
  type: string
  method: string
  value: number
  minSubtotalPaise: number | null
  minQuantity: number | null
  appliesTo: string
  appliesToIds: string[]
}

/** A stored app discount back as the builder's form (for editing). */
export function appDiscountForm(row: DiscountRowLike): AppDiscountForm {
  const triggers: AppDiscountTrigger[] = []
  const gift = row.type === 'gift'
  if (!gift && (row.appliesTo === 'products' || row.appliesTo === 'collections')) {
    triggers.push({ kind: row.appliesTo, ids: row.appliesToIds })
  }
  if (row.minSubtotalPaise) triggers.push({ kind: 'cartTotal', paise: row.minSubtotalPaise })
  if (row.minQuantity) triggers.push({ kind: 'cartQuantity', quantity: row.minQuantity })
  const reward: AppDiscountReward = gift
    ? { kind: 'gift', productId: row.appliesToIds[0] ?? '' }
    : row.method === 'free_shipping'
      ? { kind: 'freeShipping' }
      : row.method === 'fixed'
        ? { kind: 'fixed', paise: row.value }
        : { kind: 'percent', value: row.value }
  return { title: row.title, code: row.code ?? '', triggers, reward }
}
