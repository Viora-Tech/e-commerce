/** SOURCE OF TRUTH: Cart drawer & upsells config — WHAT: the zod shape of one cart drawer (section order and On/Off, settings, design, announcement, reward tiers, upsells, line items, footer) and `parseCartDrawerConfig`, which fills defaults and keeps every section key once / WHY: the admin editor, the API, Publish (which writes the reward discounts) and the storefront drawer all read one shape; browser-safe (no database) so the editor imports it */
import { z } from 'zod'
import { AddonsSchema, PostPurchaseSchema, ProductOffersSchema, TimerSchema } from './offer-schemas'

export const CART_UPSELL_APP_ID = 'cart-upsell'

/** Every section (Upcart's modules), in its default order. `checkout` is always on. */
const CART_SECTION_KEYS = [
  'settings',
  'announcement',
  'timer',
  'rewards',
  'recommendations',
  'lineItems',
  'upsells',
  'notes',
  'addons',
  'discountCode',
  'savings',
  'subtotal',
  'trust',
  'paymentIcons',
  'checkout',
] as const
export type CartSectionKey = (typeof CART_SECTION_KEYS)[number]

/** Upcart's module groups: General (the drawer and its header), Body and Footer. */
export const CART_SECTION_GROUPS = ['general', 'body', 'footer'] as const
export type CartSectionGroup = (typeof CART_SECTION_GROUPS)[number]

/** The tree group each section sits in; drag reorders within a group only. */
export const SECTION_GROUP: Record<CartSectionKey, CartSectionGroup> = {
  settings: 'general',
  announcement: 'body',
  timer: 'body',
  rewards: 'body',
  recommendations: 'body',
  lineItems: 'body',
  upsells: 'body',
  notes: 'body',
  addons: 'footer',
  discountCode: 'footer',
  savings: 'footer',
  subtotal: 'footer',
  trust: 'footer',
  paymentIcons: 'footer',
  checkout: 'footer',
}

/** Sections that cannot be switched off (the drawer needs them). */
export const ALWAYS_ON: ReadonlySet<CartSectionKey> = new Set(['settings', 'lineItems', 'checkout'])

export const MAX_REWARD_TIERS = 4
const MAX_UPSELL_PRODUCTS = 12
export const PAYMENT_ICONS = ['upi', 'visa', 'mastercard', 'rupay', 'amex', 'cod'] as const
/**
 * The drawer's layouts (the setup wizard's first step and the Design tab). Colours, fonts and
 * buttons are never the app's: the drawer takes them from the store's theme.
 */
export const DRAWER_LAYOUTS = ['classic', 'compact', 'upsellFirst', 'side', 'minimal'] as const
export type DrawerLayout = (typeof DRAWER_LAYOUTS)[number]

const text = (max: number) => z.string().trim().max(max)

const SectionSchema = z.object({ key: z.enum(CART_SECTION_KEYS), enabled: z.boolean() })

const SettingsSchema = z.object({
  layout: z.enum(DRAWER_LAYOUTS).default('classic'),
  position: z.enum(['right', 'left']).default('right'),
  openOnAdd: z.boolean().default(true),
  style: z.enum(['attached', 'floating']).default('attached'),
  /** Drawer width on desktop, in rem; phones always use the full width. */
  widthRem: z.number().min(20).max(36).default(24),
  /** Corner radius of a floating drawer and of buttons and cards, in rem. */
  radiusRem: z.number().min(0).max(1.5).default(0.75),
  title: text(60).default('Cart'),
  showCount: z.boolean().default(true),
  emptyTitle: text(80).default('Your cart is empty'),
  emptyButton: text(40).default('Start shopping'),
  emptyUrl: text(200).default('/collections/all'),
})

/**
 * Only how strongly the page dims. The colours a drawer saved before 29 Nov 2026 (its own
 * palette) are dropped on read, so the store's theme colours win (owner, 29 Nov 2026).
 */
/** The add-to-cart animation on the store's pages (Design › Add-to-cart animation). */
export const ADD_ANIMATIONS = ['off', 'simple', 'fly'] as const
export type AddAnimation = (typeof ADD_ANIMATIONS)[number]

const DesignSchema = z.object({
  overlayOpacity: z.number().int().min(0).max(90).default(40),
  /**
   * Simple (the default, what every store had): the button presses in and springs back with a
   * tick, and the header's cart count pops. Fly adds the product picture flying into the drawer's
   * new line, a shine where it lands and rolling numbers. Off: none.
   */
  addAnimation: z.enum(ADD_ANIMATIONS).default('simple'),
})

const AnnouncementSchema = z.object({
  text: text(200).default('Free delivery on prepaid orders'),
})

const RewardSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('free_shipping') }),
  /** Basis points: 1000 = 10%. */
  z.object({ kind: z.literal('percent'), value: z.number().int().min(1).max(10_000) }),
  z.object({ kind: z.literal('fixed'), paise: z.number().int().min(100).max(100_000_000) }),
  z.object({
    kind: z.literal('gift'),
    // Empty while the merchant is still picking the gift; Publish refuses an empty one.
    productId: z.union([z.uuid(), z.literal('')]),
    variantId: z.union([z.uuid(), z.literal('')]),
    title: text(120).default(''),
  }),
])
export type CartReward = z.infer<typeof RewardSchema>

const TierSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{4,16}$/),
  /** Paise for an amount goal, items for a quantity goal. */
  goal: z.number().int().min(1).max(1_000_000_000),
  reward: RewardSchema,
  /** Under the milestone ("Free shipping"); also the discount's name at checkout. */
  label: text(40).min(1),
  /** Before the goal: `{remaining}` is the amount or items still to add. */
  beforeText: text(160).default('Add {remaining} more to unlock {reward}'),
  afterText: text(160).default('You unlocked {reward}'),
  /** The automatic discount Publish wrote for this tier (set by the server). */
  discountId: z.uuid().nullable().default(null),
})
export type CartRewardTier = z.infer<typeof TierSchema>

/** Most items a quantity goal may ask for (the discount's minimum quantity cap). */
const MAX_QUANTITY_GOAL = 10_000

const RewardsSchema = z
  .object({
    goal: z.enum(['amount', 'quantity']).default('amount'),
    /**
     * `all`: every tier reached applies (one per kind, the bigger one). `highest`: only the
     * highest tier reached applies; each tier's discount stops at the next tier's goal.
     */
    stacking: z.enum(['all', 'highest']).default('all'),
    showOnEmpty: z.boolean().default(true),
    /**
     * A reached gift tier's gift goes into the cart by itself (₹0, its variant switchable in the
     * drawer) and comes out again when the cart drops below the tier: only a gift the drawer put
     * in, and never again in that browser session once the shopper took it out. Off: "Add gift".
     */
    autoGift: z.boolean().default(false),
    doneText: text(160).default('Every reward unlocked'),
    tiers: z.array(TierSchema).max(MAX_REWARD_TIERS).default([]),
  })
  .superRefine((r, ctx) => {
    if (r.goal !== 'quantity') return
    r.tiers.forEach((t, i) => {
      if (t.goal > MAX_QUANTITY_GOAL) {
        ctx.addIssue({
          code: 'custom',
          path: ['tiers', i, 'goal'],
          message: 'At most 10,000 items',
        })
      }
    })
  })
export type CartRewards = z.infer<typeof RewardsSchema>

const UpsellDiscountSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('percent'), value: z.number().int().min(1).max(10_000) }),
  z.object({ method: z.literal('fixed'), value: z.number().int().min(100).max(100_000_000) }),
])

/** Most suggestion rules a cart keeps, and most collections one rule suggests from. */
export const MAX_SUGGESTION_RULES = 12
export const MAX_RULE_TARGETS = 3

/**
 * "When the cart has a product from this collection, suggest products from these, in order."
 * Either side may be unset while the merchant is still choosing; such a rule never fires.
 */
const SuggestionRuleSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{4,16}$/),
  triggerCollectionId: z.uuid().nullable().default(null),
  targetCollectionIds: z.array(z.uuid()).max(MAX_RULE_TARGETS).default([]),
})
export type SuggestionRule = z.infer<typeof SuggestionRuleSchema>

const UpsellsSchema = z.object({
  /** `auto`: the merchant's complementary and related picks for the cart, then same collection. */
  mode: z.enum(['auto', 'manual']).default('auto'),
  productIds: z.array(z.uuid()).max(MAX_UPSELL_PRODUCTS).default([]),
  trigger: z.enum(['all', 'products', 'collections']).default('all'),
  triggerIds: z.array(z.uuid()).max(200).default([]),
  limit: z.number().int().min(1).max(6).default(3),
  layout: z.enum(['carousel', 'list']).default('carousel'),
  /** `side`: on wide screens the cards sit in a column beside the drawer instead of inside it. */
  placement: z.enum(['inside', 'side']).default('inside'),
  /** Star rating on each card (the Reviews app's, when it is installed). */
  showRating: z.boolean().default(true),
  title: text(60).default('You may also like'),
  buttonText: text(24).default('Add'),
  hideInCart: z.boolean().default(true),
  /** Before 29 Nov 2026: the empty cart's picks; now the Recommendations section's switch. */
  emptyCart: z.boolean().default(true),
  emptyTitle: text(60).default('Popular picks'),
  /** Off a picked upsell when it is bought with something else (manual picks only). */
  discount: UpsellDiscountSchema.nullable().default(null),
  discountId: z.uuid().nullable().default(null),
  /** Automatic mode: collection rules tried after a product's own picks. None: as before. */
  rules: z.array(SuggestionRuleSchema).max(MAX_SUGGESTION_RULES).default([]),
  /**
   * While a reward tier is not reached, picks whose price closes the gap come first, nearest
   * the gap first, under `gapTitle` (`{remaining}` and `{reward}` filled in). Off: as before.
   */
  closeGap: z.boolean().default(false),
  gapTitle: text(80).default('Add {remaining} more for {reward}'),
  /**
   * Automatic mode: off a suggested product when it is bought with something else ("Add for ₹X
   * less"). Publish writes it over the products automatic mode suggests from the merchant's own
   * picks (product picks, approved AI picks, the suggestion rules' collections); null: none.
   */
  autoDiscount: UpsellDiscountSchema.nullable().default(null),
  autoDiscountId: z.uuid().nullable().default(null),
})
export type CartUpsells = z.infer<typeof UpsellsSchema>

/** The order note field (Upcart's Additional notes); checkout starts with what was typed. */
const NotesSchema = z.object({
  title: text(80).default('Add special instructions'),
  placeholder: text(120).default('Special instructions for your order'),
})

/**
 * The merchant's own code (Upcart's Custom HTML and Custom CSS tabs). HTML is cleaned with the
 * Embed element's allow-list when drawn; CSS is scoped to the drawer (`scopedDrawerCss` in `@commerce/blocks/cart-upsell`).
 */
const CustomCodeSchema = z.object({
  css: z.string().max(10_000).default(''),
  html: z.string().max(10_000).default(''),
})

/**
 * "Get it by Fri, 3 Jan" above the footer: the store's own delivery estimate (its dispatch days
 * and transit days, or a courier answer already cached for the shopper's saved PIN code). The
 * drawer never asks a courier.
 */
const DeliverySchema = z.object({
  enabled: z.boolean().default(false),
  /** `{date}` is the latest day the estimate promises. */
  text: text(80).default('Get it by {date}'),
})

const LineItemsSchema = z.object({
  variantSwitch: z.boolean().default(true),
  compareAt: z.boolean().default(true),
  lineSavings: z.boolean().default(true),
})

const FooterSchema = z.object({
  codeLinkText: text(40).default('Have a discount code?'),
  savingsText: text(60).default('You save {amount}'),
  trustText: text(120).default('Easy returns · Secure payments'),
  paymentIcons: z
    .array(z.enum(PAYMENT_ICONS))
    .max(6)
    .default(['upi', 'visa', 'mastercard', 'rupay']),
  checkoutText: text(40).default('Checkout'),
  note: text(120).default('Shipping and taxes worked out at checkout'),
})

export const CartDrawerConfigSchema = z.object({
  sections: z
    .array(SectionSchema)
    .max(CART_SECTION_KEYS.length * 2)
    .default([]),
  settings: SettingsSchema.default(SettingsSchema.parse({})),
  design: DesignSchema.default(DesignSchema.parse({})),
  announcement: AnnouncementSchema.default(AnnouncementSchema.parse({})),
  rewards: RewardsSchema.default(RewardsSchema.parse({})),
  upsells: UpsellsSchema.default(UpsellsSchema.parse({})),
  lineItems: LineItemsSchema.default(LineItemsSchema.parse({})),
  notes: NotesSchema.default(NotesSchema.parse({})),
  custom: CustomCodeSchema.default(CustomCodeSchema.parse({})),
  footer: FooterSchema.default(FooterSchema.parse({})),
  delivery: DeliverySchema.default(DeliverySchema.parse({})),
  timer: TimerSchema.default(TimerSchema.parse({})),
  addons: AddonsSchema,
  productOffers: ProductOffersSchema.default(ProductOffersSchema.parse({})),
  postPurchase: PostPurchaseSchema.default(PostPurchaseSchema.parse({})),
})
export type CartDrawerConfig = z.infer<typeof CartDrawerConfigSchema>
export type CartDrawerDesign = CartDrawerConfig['design']
export type CartDrawerSection = CartDrawerConfig['sections'][number]

/**
 * Sections switched on in a new drawer: Upcart's footer is the code field and Checkout only, so
 * You save, Totals and the trust line start off (each one switch away in the editor).
 */
const DEFAULT_ON: ReadonlySet<CartSectionKey> = new Set([
  'settings',
  'rewards',
  'recommendations',
  'lineItems',
  'upsells',
  'discountCode',
  'checkout',
])

/**
 * Every section key exactly once, in the saved order (a key saved twice keeps its first place,
 * a missing key joins at its default place), grouped as the tree shows them; always-on
 * sections stay on.
 */
export function normaliseSections(saved: readonly CartDrawerSection[]): CartDrawerSection[] {
  const seen = new Map<CartSectionKey, boolean>()
  for (const s of saved) if (!seen.has(s.key)) seen.set(s.key, s.enabled)
  const order = [...[...seen.keys()], ...CART_SECTION_KEYS.filter((k) => !seen.has(k))]
  const groupRank = (k: CartSectionKey) => CART_SECTION_GROUPS.indexOf(SECTION_GROUP[k])
  return order
    .map((key, i) => ({ key, i }))
    .sort((a, b) => groupRank(a.key) - groupRank(b.key) || a.i - b.i)
    .map(({ key }) => ({
      key,
      enabled: ALWAYS_ON.has(key) || (seen.get(key) ?? DEFAULT_ON.has(key)),
    }))
}

/** A stored config (or anything) as a full config; null when it does not parse. */
export function parseCartDrawerConfig(raw: unknown): CartDrawerConfig | null {
  const r = CartDrawerConfigSchema.safeParse(raw ?? {})
  if (!r.success) return null
  return { ...r.data, sections: normaliseSections(r.data.sections) }
}

/** A new drawer's config. */
export function defaultCartDrawerConfig(): CartDrawerConfig {
  return parseCartDrawerConfig({}) as CartDrawerConfig
}

/** Whether a section is on in this config. */
export function sectionOn(config: CartDrawerConfig, key: CartSectionKey): boolean {
  return config.sections.find((s) => s.key === key)?.enabled ?? false
}
