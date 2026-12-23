/** SOURCE OF TRUTH: Quantity breaks deal shape — WHAT: the zod shape of one deal as the admin form saves it (products, tiers, dates, status), the app's settings, and how a deal becomes the one automatic discount it owns (`dealDiscountRow`) / WHY: the form, the API and the service validate the same shape; browser-safe (no database), so the admin imports it through `@commerce/core/quantity-breaks` */
import type { DiscountTier, QuantityBreakTierText } from '@commerce/db'
import { z } from 'zod'

export const QUANTITY_BREAKS_APP_ID = 'quantity-breaks'

/** `discount.managed_by` of the discounts the app owns. */
export const QUANTITY_BREAKS_MANAGER = 'quantity-breaks'

export const MAX_DEAL_TIERS = 6
const MAX_TIER_QUANTITY = 100
const MAX_PICKED = 500
const MAX_PAISE = 1_000_000_000

const TierSchema = z
  .object({
    quantity: z.number().int().min(1, 'Enter how many').max(MAX_TIER_QUANTITY),
    /** Off each item as a percent (basis points) or an amount (paise), or what the set costs. */
    method: z.enum(['percent', 'fixed', 'price']),
    value: z.number().int().min(0).max(MAX_PAISE),
    name: z.string().trim().max(40).default(''),
    /** The small line under the name; `{saved}` is the saving. */
    label: z.string().trim().max(40).default(''),
    badge: z.string().trim().max(24).default(''),
  })
  .superRefine((t, ctx) => {
    if (t.method === 'percent' && t.value > 10_000) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'At most 100%' })
    }
    if (t.method === 'price' && t.value < 1) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'Enter the price' })
    }
  })
export type DealTier = z.infer<typeof TierSchema>

/** Paid add-ons one deal may offer (owner, 23 Dec 2026). */
export const MAX_DEAL_ADDONS = 3
const MAX_GIFT_COUNT = 10

const GiftSchema = z.object({
  enabled: z.boolean(),
  tiers: z
    .array(
      z.object({
        quantity: z.number().int().min(1).max(MAX_TIER_QUANTITY),
        productId: z.uuid(),
        count: z.number().int().min(1).max(MAX_GIFT_COUNT),
      }),
    )
    .max(MAX_DEAL_TIERS),
  showLocked: z.boolean(),
  line: z.string().trim().max(40),
  tag: z.string().trim().max(16),
})

const AddonItemSchema = z
  .object({
    productId: z.uuid(),
    method: z.enum(['percent', 'fixed', 'price']),
    value: z.number().int().min(0).max(MAX_PAISE),
  })
  .superRefine((t, ctx) => {
    if (t.method === 'percent' && t.value > 10_000) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'At most 100%' })
    }
    if (t.method === 'price' && t.value < 1) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'Enter the price' })
    }
  })

const AddonSchema = z.object({
  enabled: z.boolean(),
  items: z.array(AddonItemSchema).max(MAX_DEAL_ADDONS, `At most ${MAX_DEAL_ADDONS} add-ons`),
  fromQuantity: z.number().int().min(1).max(MAX_TIER_QUANTITY).nullable(),
  title: z.string().trim().max(60),
  line: z.string().trim().max(60),
  tag: z.string().trim().max(16),
})

export const DealInputSchema = z
  .object({
    /** Only the merchant sees it. */
    name: z.string().trim().min(1, 'Name this deal').max(80),
    /** Shoppers see it beside the saving in the cart, at checkout and on the order. */
    title: z.string().trim().min(1, 'Enter the name shoppers see').max(60),
    appliesTo: z.enum(['products', 'collections', 'all']),
    appliesToIds: z.array(z.uuid()).max(MAX_PICKED).default([]),
    /** Count different products of the deal together, instead of each on its own. */
    together: z.boolean().default(false),
    tiers: z.array(TierSchema).min(1, 'Add a tier').max(MAX_DEAL_TIERS),
    defaultQuantity: z.number().int().min(1).max(MAX_TIER_QUANTITY),
    startsAt: z.coerce.date().nullable().default(null),
    endsAt: z.coerce.date().nullable().default(null),
    status: z.enum(['active', 'disabled']).default('active'),
    /** Phase 2; null (every phase 1 deal) gives no gift and no add-on. */
    gift: GiftSchema.nullable().default(null),
    addon: AddonSchema.nullable().default(null),
  })
  .superRefine((d, ctx) => {
    const own = new Set(d.appliesTo === 'products' ? d.appliesToIds : [])
    d.gift?.tiers.forEach((g, i) => {
      if (!d.tiers.some((t) => t.quantity === g.quantity)) {
        ctx.addIssue({ code: 'custom', path: ['gift', 'tiers', i], message: 'No such tier' })
      }
      // A gift line apart from the bought one: never a product the deal itself sells.
      if (own.has(g.productId)) {
        const message = 'Pick a product the deal does not sell'
        ctx.addIssue({ code: 'custom', path: ['gift', 'tiers', i, 'productId'], message })
      }
    })
    if (d.gift?.enabled && d.gift.tiers.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['gift', 'tiers'], message: 'Pick a tier for the gift' })
    }
    if (d.addon?.enabled && d.addon.items.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['addon', 'items'], message: 'Pick an add-on product' })
    }
    d.addon?.items.forEach((a, i) => {
      if (own.has(a.productId)) {
        const message = 'Pick a product the deal does not sell'
        ctx.addIssue({ code: 'custom', path: ['addon', 'items', i, 'productId'], message })
      }
    })
    const from = d.addon?.fromQuantity
    if (from != null && !d.tiers.some((t) => t.quantity === from)) {
      ctx.addIssue({ code: 'custom', path: ['addon', 'fromQuantity'], message: 'No such tier' })
    }
    if (d.appliesTo !== 'all' && d.appliesToIds.length === 0) {
      const message = d.appliesTo === 'products' ? 'Pick a product' : 'Pick a collection'
      ctx.addIssue({ code: 'custom', path: ['appliesToIds'], message })
    }
    const counts = d.tiers.map((t) => t.quantity)
    counts.forEach((q, i) => {
      if (counts.indexOf(q) !== i) {
        const message = `Two tiers are for ${q}`
        ctx.addIssue({ code: 'custom', path: ['tiers', i, 'quantity'], message })
      }
    })
    if (d.tiers.every((t) => t.value === 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['tiers'],
        message: 'Give at least one tier a price drop',
      })
    }
    if (!counts.includes(d.defaultQuantity)) {
      ctx.addIssue({ code: 'custom', path: ['defaultQuantity'], message: 'Pick the default tier' })
    }
    if (d.startsAt && d.endsAt && d.endsAt <= d.startsAt) {
      ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'End must be after start' })
    }
  })
export type DealInput = z.infer<typeof DealInputSchema>
export type DealGift = NonNullable<DealInput['gift']>
export type DealAddon = NonNullable<DealInput['addon']>

/** Version B of an A/B test as the admin starts it. */
export const VersionBSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({
    kind: z.literal('deal'),
    tiers: z.array(TierSchema).min(1).max(MAX_DEAL_TIERS),
    gift: z.boolean(),
    addon: z.boolean(),
  }),
])
export type VersionBInput = z.infer<typeof VersionBSchema>

export const StartTestSchema = z.object({
  b: VersionBSchema,
  metric: z.enum(['revenue', 'orders']).default('revenue'),
})

/** Where a deal is in its life right now; derived from its status and dates. */
export type DealState = 'active' | 'scheduled' | 'ended' | 'paused'

export function dealState(
  d: { status: string; startsAt: Date | null; endsAt: Date | null },
  now = new Date(),
): DealState {
  if (d.status !== 'active') return 'paused'
  if (d.endsAt && d.endsAt <= now) return 'ended'
  return d.startsAt && d.startsAt > now ? 'scheduled' : 'active'
}

/** A deal's tiers, fewest items first, as the discount engine prices them. */
const discountTiers = (tiers: readonly DealTier[]): DiscountTier[] =>
  [...tiers]
    .sort((a, b) => a.quantity - b.quantity)
    .map(({ quantity, method, value }) => ({ quantity, method, value }))

/** The words on each tier's card, in the order the cards show. */
export const tierTexts = (tiers: readonly DealTier[]): QuantityBreakTierText[] =>
  tiers.map(({ quantity, name, label, badge }) => ({ quantity, name, label, badge }))

/** The stored prices and words back as one list of tiers, in the merchant's order. */
export function dealTiers(
  tiers: readonly DiscountTier[] | null,
  texts: readonly QuantityBreakTierText[],
): DealTier[] {
  const at = (quantity: number) => texts.findIndex((t) => t.quantity === quantity)
  return [...(tiers ?? [])]
    .sort((a, b) => at(a.quantity) - at(b.quantity))
    .map((t) => {
      const w = texts[at(t.quantity)]
      return { ...t, name: w?.name ?? '', label: w?.label ?? '', badge: w?.badge ?? '' }
    })
}

/**
 * The columns of the automatic product discount a deal owns. `method` and `value` are unused:
 * the tiers price it. It combines with order and shipping discounts; one product discount applies
 * per cart, except that deals on different products apply side by side (`combineDiscounts`).
 */
export function dealDiscountRow(d: DealInput) {
  return {
    title: d.title,
    type: 'products' as const,
    kind: 'automatic' as const,
    code: null,
    method: 'percent' as const,
    value: 0,
    appliesTo: d.appliesTo,
    appliesToIds: d.appliesTo === 'all' ? [] : [...new Set(d.appliesToIds)],
    tiers: discountTiers(d.tiers),
    tierCountMode: d.together ? ('together' as const) : ('per_product' as const),
    combinesWith: { products: true, order: true, shipping: true },
    startsAt: d.startsAt,
    endsAt: d.endsAt,
    status: d.status,
    managedBy: QUANTITY_BREAKS_MANAGER,
  }
}

/** The app's store-wide switches, kept in `store.apps.settings['quantity-breaks']`. */
export const QuantityBreaksSettingsSchema = z.object({
  /** "2 pads · Save 10%" on the cart line and at checkout. */
  cartChip: z.boolean().default(true),
  /** "Add 1 more and save ₹1,125" in the cart. */
  cartNudge: z.boolean().default(true),
})
export type QuantityBreaksSettings = z.infer<typeof QuantityBreaksSettingsSchema>

/** The store's settings, defaults filled; a bad stored value reads as the defaults. */
export function parseQuantityBreaksSettings(raw: unknown): QuantityBreaksSettings {
  const r = QuantityBreaksSettingsSchema.safeParse(raw ?? {})
  return r.success ? r.data : QuantityBreaksSettingsSchema.parse({})
}
