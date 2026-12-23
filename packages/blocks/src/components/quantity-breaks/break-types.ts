/** SOURCE OF TRUTH: the tier cards' data — WHAT: a deal as the product page draws it, the product's variants it needs, and the look set in the theme editor / WHY: the storefront route, the app's block and embed and the admin's preview all pass these */
import type { QuantityTier } from '@commerce/money'

export type BreakTier = QuantityTier & {
  name: string
  /** The small line under the name; `{saved}` is the saving. Empty: "you save {saved}". */
  label: string
  badge: string
}

/** One tier's free gift as the page offers it (phase 2). */
export type BreakGift = {
  quantity: number
  productId: string
  title: string
  /** What the gift would cost, struck through beside "Free". */
  worthPaise: number
  count: number
  /** The colours or sizes in stock now; empty: "Gift out of stock" (the tier still works). */
  variants: { id: string; title: string }[]
}

/** One paid add-on under the tiers: never ticked when the page opens, never counts. */
export type BreakAddon = {
  productId: string
  variantId: string
  title: string
  pricePaise: number
  dealPricePaise: number
}

/** A deal's gifts and add-ons (Quantity breaks phase 2); the server prices both again. */
export type BreakExtras = {
  gifts: BreakGift[]
  showLocked: boolean
  giftLine: string
  giftTag: string
  addons: BreakAddon[]
  /** The smallest tier that shows the add-ons; null: every tier. */
  addonFrom: number | null
  addonTitle: string
  addonLine: string
  addonTag: string
}

export type QuantityBreakDeal = {
  id: string
  /** The name shoppers see in the cart and at checkout. */
  title: string
  tiers: BreakTier[]
  defaultQuantity: number
  /** Phase 2 gifts and add-ons; absent or null on a deal without them. */
  extras?: BreakExtras | null | undefined
}

/** What a picked tier sends besides its lines: the gift's colour and the ticked add-ons. */
export type BreakExtrasPick = { giftVariantId: string | null; addonVariantIds: string[] }

export type BreakVariant = {
  id: string
  /** The number an imported theme's form posts for it. */
  numericId?: string | undefined
  title: string
  pricePaise: number
  /** The most that can be bought; null: no limit. */
  cap: number | null
  purchasable: boolean
  optionValueIds: string[]
}

export type BreakProduct = {
  id: string
  title: string
  /** The variant the page opens on; the first one that can be bought without it. */
  firstVariantId?: string | undefined
  options: { id: string; name: string; values: { id: string; value: string }[] }[]
  variants: BreakVariant[]
}

export type BreakLook = {
  heading: string
  /** "Save 10%" or "Save Rs. 500". */
  savings: 'percent' | 'amount'
  /** Hex colours; empty follows the theme. */
  accentColour: string
  savingColour: string
  cardColour: string
  /** The cards' corners; `theme` follows the theme's cards. */
  corners: 'theme' | 'square' | 'small' | 'medium' | 'large'
  showEach: boolean
  showPicker: boolean
  showBadge: boolean
  hideStepper: boolean
}

export const BREAK_LOOK: BreakLook = {
  heading: 'Buy more, save more',
  savings: 'percent',
  accentColour: '',
  savingColour: '',
  cardColour: '',
  corners: 'theme',
  showEach: true,
  showPicker: true,
  showBadge: true,
  hideStepper: true,
}

const HEX = /^#[0-9a-f]{6}$/i
const CORNERS = ['theme', 'square', 'small', 'medium', 'large'] as const

/** Saved theme settings as a look; anything missing or wrong falls back to the default. */
export function breakLook(raw: Record<string, unknown> | null | undefined): BreakLook {
  const p = raw ?? {}
  const colour = (v: unknown) => (typeof v === 'string' && HEX.test(v) ? v : '')
  return {
    heading: typeof p.heading === 'string' ? p.heading : BREAK_LOOK.heading,
    savings: p.savings === 'amount' ? 'amount' : 'percent',
    accentColour: colour(p.accentColour),
    savingColour: colour(p.savingColour),
    cardColour: colour(p.cardColour),
    corners: CORNERS.find((c) => c === p.corners) ?? 'theme',
    showEach: p.showEach !== false,
    showPicker: p.showPicker !== false,
    showBadge: p.showBadge !== false,
    hideStepper: p.hideStepper !== false,
  }
}

/** A cart line's share of the tier its items reached. */
export type CartLineBreak = {
  /** All the items that count together towards the tier, on this line and others. */
  items: number
  /** Whole percent off, for a percent tier; null for an amount or a set price. */
  percent: number | null
  /** This line's share of the saving. */
  savedPaise: number
  /** The saving of all the items together. */
  groupSavedPaise: number
}

/** The next tier within reach: how many more, of what, and the saving then. */
export type CartNudge = {
  /** 0 when only the gift line below speaks. */
  needed: number
  /** "Add N more to get your free gift": a gift that left below its tier (phase 2). */
  giftNeeded?: number | null | undefined
  /** The product's name; null when any of the deal's products counts. */
  product: string | null
  percent: number | null
  amountPaise: number
}
