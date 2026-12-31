/** SOURCE OF TRUTH: the Cart drawer & upsells view types — WHAT: what the drawer draws (the look the merchant set, and one cart's lines, rewards, upsells and totals worked out on the server) / WHY: the storefront drawer and the admin editor's live preview render the same component from these shapes; `@commerce/core/cart-upsell` builds them */

export type DrawerSectionKey =
  | 'settings'
  | 'announcement'
  | 'timer'
  | 'rewards'
  | 'recommendations'
  | 'lineItems'
  | 'upsells'
  | 'notes'
  | 'addons'
  | 'discountCode'
  | 'savings'
  | 'subtotal'
  | 'trust'
  | 'paymentIcons'
  | 'checkout'

/** The merchant's look and words (a `CartDrawerConfig` satisfies it). */
export type DrawerLook = {
  sections: { key: DrawerSectionKey; enabled: boolean }[]
  settings: {
    /** Classic, Compact, Upsell-first, Side panel or Minimal (`applyLayout`). */
    layout: 'classic' | 'compact' | 'upsellFirst' | 'side' | 'minimal'
    position: 'right' | 'left'
    style: 'attached' | 'floating'
    widthRem: number
    radiusRem: number
    title: string
    showCount: boolean
    emptyTitle: string
    emptyButton: string
    emptyUrl: string
  }
  design: {
    overlayOpacity: number
    /** The add-to-cart animation (`lib/cart-motion.ts` in the storefront); unset is Simple. */
    addAnimation?: 'off' | 'simple' | 'fly' | undefined
  }
  announcement: { text: string }
  rewards: { showOnEmpty: boolean }
  upsells: {
    layout: 'carousel' | 'list'
    /** `side`: beside the drawer on wide screens (inside it on phones). */
    placement: 'inside' | 'side'
    showRating: boolean
    title: string
    buttonText: string
    emptyCart: boolean
    emptyTitle: string
    /** The heading while `DrawerData.upsellGap` is set: `{remaining}` and `{reward}` filled in. */
    gapTitle?: string | undefined
  }
  lineItems: { variantSwitch: boolean; compareAt: boolean; lineSavings: boolean }
  footer: {
    codeLinkText: string
    savingsText: string
    trustText: string
    paymentIcons: string[]
    checkoutText: string
    note: string
  }
  /** The order note field (section `notes`). */
  notes: { title: string; placeholder: string }
  /** The merchant's own HTML and CSS, cleaned and scoped when drawn. */
  custom: { css: string; html: string }
  /** "Get it by {date}" above the footer, while `DrawerData.deliveryBy` is set. */
  delivery?: { enabled: boolean; text: string } | undefined
  /** The per-session countdown (section `timer`). */
  timer: { minutes: number; text: string; end: 'hide' | 'text'; endText: string }
}

/**
 * The store theme's colours, font and button corners, as the drawer paints with them. Left out,
 * the drawer reads our themes' CSS variables (`--color-bg`, `--btn-bg`...) on the page.
 */
export type DrawerTheme = {
  background: string
  text: string
  muted: string
  line: string
  accent: string
  accentText: string
  savings: string
  /** The body font stack, or null to inherit the page's. */
  font: string | null
  /** The theme's button corner radius in rem, or null for the drawer's own. */
  buttonRadiusRem: number | null
  /**
   * The page itself sets our colour variables (`--color-bg`, `--color-brand`...), as an imported
   * theme built on our tokens does, and switches them in dark mode: the drawer reads them and
   * keeps the colours above as fallbacks. Only the storefront sets it (never the admin preview).
   */
  pageVars?: boolean
}

export type DrawerVariant = {
  id: string
  title: string
  /** What the cart line will cost: the campaign's price on a pre-order. */
  pricePaise: number
  available: boolean
  /** Sold ahead (nothing in stock): when it should ship (ISO) and the shop's pre-order note. */
  preorder?: { shipDate: string | null; note: string | null } | undefined
  /**
   * A suggested card the automatic picks' discount covers: what it takes off this variant when
   * bought with the cart ("Add for ₹X less"). Absent: no discount on it.
   */
  lessPaise?: number | undefined
}

export type DrawerLine = {
  id: string
  variantId: string
  productId: string
  handle: string
  title: string
  /** Null for a product's only ("Default") variant. */
  variantTitle: string | null
  imageUrl: string | null
  quantity: number
  unitPricePaise: number
  linePaise: number
  /** One unit's compare-at price (MRP) when above the price; null otherwise. */
  compareAtPaise: number | null
  /** Most units this line may hold. */
  available: number
  /** The product's variants for the inline switch (one or none: no switch). */
  variants: DrawerVariant[]
  /**
   * The free gift a reached tier put in (Automatic gift on): its tier's discount takes this one
   * unit off, so the line says Free and always offers its variants.
   */
  gift?: true | undefined
  /**
   * The price as the page wrote it, shown in place of `linePaise` while an add is on its way
   * and its paise are not known (a card on a page Rust draws, `CartAddingDetail.priceText`).
   */
  priceText?: string | undefined
}

export type DrawerUpsell = {
  productId: string
  handle: string
  title: string
  imageUrl: string | null
  compareAtPaise: number | null
  variants: DrawerVariant[]
  /** The product's published reviews (Reviews app), when it has any. */
  rating?: { value: number; count: number } | null | undefined
}

/** An opt-in add-on (shipping protection, gift wrap), priced on the server. */
export type DrawerAddon = {
  id: string
  kind: 'protection' | 'gift_wrap' | 'product'
  title: string
  description: string
  variantId: string
  pricePaise: number
  available: boolean
  /** The cart line holding it once ticked; null while not ticked. */
  lineId: string | null
}

/** An add from the drawer the cart refused: the variant pressed, and why in words. */
export type DrawerRefusal = { variantId: string; text: string }

export type DrawerTier = {
  id: string
  label: string
  kind: 'free_shipping' | 'percent' | 'fixed' | 'gift'
  goal: number
  positionPercent: number
  reached: boolean
  remaining: number
  applied: boolean
  /** Reached, and a higher tier took over ("highest tier only"). */
  superseded: boolean
  /** A gift tier's variant, to add it once reached. */
  giftVariantId: string | null
  giftInCart: boolean
  beforeText: string
  afterText: string
}

export type DrawerRewards = {
  goal: 'amount' | 'quantity'
  fillPercent: number
  tiers: DrawerTier[]
  nextId: string | null
  done: boolean
  doneText: string
}

export type DrawerData = {
  lines: DrawerLine[]
  itemCount: number
  subtotalPaise: number
  /** Each discount in force (codes and automatic offers, the rewards' own among them). */
  discounts: { label: string; code: string | null; amountPaise: number }[]
  discountPaise: number
  /** The code on the cart, while it still works. */
  code: string | null
  /** The saved code stopped working (the field says so and drops it). */
  codeRejected: boolean
  freeShipping: boolean
  /** Subtotal less discounts, before shipping and payment fees. */
  totalPaise: number
  /** Compare-at savings on the lines plus the discounts. */
  savingsPaise: number
  rewards: DrawerRewards | null
  upsells: DrawerUpsell[]
  /**
   * The empty cart's automatic picks: `upsells` is a larger pool and each open shows this many
   * of it at random (`pickShownUpsells`). Absent: show `upsells` as sent, in order.
   */
  pickCount?: number | undefined
  /**
   * "Close the gap": the next reward still to reach and what is left to add (paise); the
   * upsells are ordered for it and their heading says so. Absent: the usual heading.
   */
  upsellGap?: { remainingPaise: number; reward: string } | undefined
  addons: DrawerAddon[]
  /**
   * The latest day the store's delivery estimate promises for this cart (`date` ISO, `label`
   * "Fri, 3 Jan"); absent while the setting is off or nothing can be promised (pre-orders).
   */
  deliveryBy?: { date: string; label: string } | undefined
  /** The theme editor's sample lines, not a cart: the drawer's buttons do nothing. */
  sample?: true | undefined
}

/** Where an add in the drawer came from (the analytics' sources). */
export type DrawerAddSource = 'upsell' | 'gift' | 'addon'

/** What the drawer asks its host to do; the storefront calls its server actions. */
export type DrawerActions = {
  onClose: () => void
  onQuantity: (lineId: string, quantity: number) => void
  onSwapVariant: (lineId: string, variantId: string) => void
  onAdd: (variantId: string, source?: DrawerAddSource) => void
  /** Resolves with an error message, or null when the code applied. */
  onApplyCode: (code: string) => Promise<string | null>
  onRemoveCode: () => void
}
