/** SOURCE OF TRUTH: Cart drawer & upsells offers config — WHAT: the zod shapes of the drawer's urgency timer and opt-in add-ons, the product page offers (frequently bought together bundles and quantity breaks) and the post-purchase offer on the order page / WHY: one `CartDrawerConfig` holds every offer, so Publish writes all of their discounts together and the editor, the storefront and the server read one shape; browser-safe */
import { z } from 'zod'

const text = (max: number) => z.string().trim().max(max)
const tid = z.string().regex(/^[a-z0-9]{4,16}$/)

export const MAX_ADDONS = 3
export const MAX_BUNDLES = 10
export const MAX_BUNDLE_ITEMS = 3
export const MAX_BREAK_OFFERS = 10
export const MAX_BREAK_TIERS = 4
export const MAX_POST_PURCHASE_PRODUCTS = 3

/**
 * A per-shopper countdown in the drawer. It starts the first time this browser session opens
 * the drawer and never restarts in that session; at zero it hides or shows the end text. It
 * holds no stock and no price, so the words must not say it does (the editor says so).
 */
export const TimerSchema = z.object({
  minutes: z.number().int().min(1).max(60).default(15),
  /** `{time}` is the time left (`9:41`). */
  text: text(120).default('Your items are reserved for {time}'),
  end: z.enum(['hide', 'text']).default('hide'),
  endText: text(120).default('Your cart is still here when you are ready'),
})
export type CartTimer = z.infer<typeof TimerSchema>

/**
 * Opt-in extras under the lines: shipping protection, gift wrap or any product the merchant
 * sells. Never ticked for the shopper: ticking adds the product's variant as a normal line at its
 * own price, unticking removes it.
 */
const AddonSchema = z.object({
  id: tid,
  kind: z.enum(['protection', 'gift_wrap', 'product']),
  productId: z.union([z.uuid(), z.literal('')]),
  variantId: z.union([z.uuid(), z.literal('')]),
  title: text(80).min(1),
  /** What it covers or does, shown under the title (a policy line for protection). */
  description: text(200).default(''),
})
export type CartAddon = z.infer<typeof AddonSchema>
export const AddonsSchema = z.array(AddonSchema).max(MAX_ADDONS).default([])

const OfferDiscountSchema = z.discriminatedUnion('method', [
  /** Basis points: 1000 = 10%. */
  z.object({ method: z.literal('percent'), value: z.number().int().min(1).max(10_000) }),
  z.object({ method: z.literal('fixed'), value: z.number().int().min(100).max(100_000_000) }),
])
export type CartOfferDiscount = z.infer<typeof OfferDiscountSchema>

/**
 * Frequently bought together: on `productId`'s page, the product with up to three others and
 * "Add all". The discount is a combo deal over the whole set (it applies only with every item in
 * the cart), owned by the app like the reward tiers.
 */
const BundleSchema = z.object({
  id: tid,
  productId: z.union([z.uuid(), z.literal('')]),
  itemIds: z.array(z.uuid()).max(MAX_BUNDLE_ITEMS).default([]),
  title: text(60).default('Frequently bought together'),
  discount: OfferDiscountSchema.nullable().default(null),
  discountId: z.uuid().nullable().default(null),
})
export type CartBundle = z.infer<typeof BundleSchema>

/** One quantity break: buy `quantity` (of the offer's products together) for `percent` off. */
const BreakTierSchema = z.object({
  quantity: z.number().int().min(1).max(100),
  /** Basis points off each unit; 0 for the plain "Buy 1" row. */
  percent: z.number().int().min(0).max(9_000),
  label: text(40).min(1),
  popular: z.boolean().default(false),
  /** The automatic discount Publish wrote for this tier (set by the server). */
  discountId: z.uuid().nullable().default(null),
})
export type CartBreakTier = z.infer<typeof BreakTierSchema>

/** Volume deal bars on the pages of `productIds` (items of those products count together). */
const BreakOfferSchema = z
  .object({
    id: tid,
    productIds: z.array(z.uuid()).max(50).default([]),
    title: text(60).default('Buy more, save more'),
    tiers: z.array(BreakTierSchema).min(2).max(MAX_BREAK_TIERS),
  })
  .superRefine((o, ctx) => {
    const qs = o.tiers.map((t) => t.quantity)
    if (new Set(qs).size !== qs.length) {
      ctx.addIssue({ code: 'custom', path: ['tiers'], message: 'Each quantity once' })
    }
    if (o.tiers.filter((t) => t.popular).length > 1) {
      ctx.addIssue({ code: 'custom', path: ['tiers'], message: 'One "Most popular" at most' })
    }
  })
export type CartBreakOffer = z.infer<typeof BreakOfferSchema>

export const ProductOffersSchema = z.object({
  bundles: z.array(BundleSchema).max(MAX_BUNDLES).default([]),
  breaks: z.array(BreakOfferSchema).max(MAX_BREAK_OFFERS).default([]),
  /**
   * Put the offers under the buy button by themselves (our themes and imported ones). Off when
   * the merchant places the "Product offers" app block in the theme editor instead.
   */
  autoPlace: z.boolean().default(true),
})
export type CartProductOffers = z.infer<typeof ProductOffersSchema>

/**
 * After checkout, on the order page: one tap adds a product to the order just placed, at the
 * offer price. Only cash on delivery orders that are unpaid and not packed yet, within
 * `windowMinutes` of placing (a prepaid order would need a second payment: not in this phase).
 */
export const PostPurchaseSchema = z.object({
  enabled: z.boolean().default(false),
  title: text(80).default('Add this to your order'),
  body: text(200).default(
    'Delivered with your order. Pay for it together with the rest, on delivery.',
  ),
  /** Empty: the merchant's complementary picks for the order's products. */
  productIds: z.array(z.uuid()).max(MAX_POST_PURCHASE_PRODUCTS).default([]),
  discount: OfferDiscountSchema.nullable().default({ method: 'percent', value: 1000 }),
  windowMinutes: z.number().int().min(5).max(120).default(30),
  buttonText: text(30).default('Add to my order'),
})
export type CartPostPurchase = z.infer<typeof PostPurchaseSchema>
