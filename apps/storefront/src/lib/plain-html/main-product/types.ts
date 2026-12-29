import type { MarketPricing } from '@commerce/money'

/**
 * What the plain HTML product buy box (`html.ts`) is drawn from: the same values the React
 * `ProductView` gets on an imported theme's product page (`products/[handle]/page.tsx`), as
 * plain JSON. Next fills it from its loaders (`load.ts`); the Rust storefront fills the same
 * shape from its own queries (`src/pages/render/main_product/`), and the two writers turn it
 * into the same bytes (`gen_main_product.ts` cases, `whole.py` product cases).
 */

export type PlainImage = {
  url: string
  alt: string | null
  contentType: string | null
  /** `media.variants`: sized AVIF and WebP copies by width. */
  variants: Record<string, { avif: string; webp: string }> | null
  /** The original's pixel width, when known. */
  width: number | null
  /** A video's smaller copy, which the gallery plays (`videoSrc`). */
  compactUrl: string | null
}

export type PlainVariant = {
  id: string
  title: string
  pricePaise: number | null
  mrpPaise: number | null
  /** Units on hand to sell (`availableFor`). */
  available: number
  purchasable: boolean
  optionValueIds: string[]
  imageUrl: string | null
  imageUrls: string[]
  /** The variant's "Allow pre-order" switch (`preorderOf(v).enabled`). */
  preorder: boolean
  /** Pre-order units left under the limit, beyond stock (`preorderRoom`); null when unlimited. */
  preorderRoom: number | null
  /**
   * Lowest price in the 30 days before the current price began, only while the store's
   * Preferences > Sale prices switch is on (`withLowestPrices`); absent otherwise. The Rust
   * storefront hands such a product page back to Next, so it never fills this.
   */
  lowest30dPaise?: number | undefined
}

export type PlainProduct = {
  id: string
  handle: string
  title: string
  vendor: string | null
  productType: string | null
  /** The breadcrumb's middle step (`breadcrumbCollection`). */
  collection: { title: string; url: string } | null
  images: PlainImage[]
  options: { id: string; name: string; values: { id: string; value: string }[] }[]
  variants: PlainVariant[]
  /** `custom` fields as text and panel HTML (sanitised), by key. */
  fields: Record<string, { text: string; html: string }>
}

/** A Shipping or Returns panel from a published store policy (`policyPanels`). */
export type PlainPolicyPanel = { title: string; text: string; href: string; linkLabel: string }

/** `MainProductSettings` with every copy value a string (rich copy already sanitised). */
export type PlainSettings = {
  showEmiHint: boolean
  showTaxNote: boolean
  showSaving: boolean
  showUpiPrice: boolean
  showDispatchLine: boolean
  showDeliveryEstimate: boolean
  galleryLayout: 'rail' | 'stacked'
  lensZoom: boolean
  showVendor: boolean
  showRating: boolean
  showRatingInvite: boolean
  showPreorderBadge: boolean
  ratingValue: number
  ratingCount: number
  showPaymentSignals: boolean
  paymentNote: string
  upiPercent: number
  offerHeading: string
  /** Sanitised HTML. */
  offerBody: string
  offerSupportLabel: string
  offerSupportUrl: string
  showStockBar: boolean
  stockThreshold: number
  showPreorderLink: boolean
  preorderLinkUrl: string
  deliveryText: string
  showSpecs: boolean
  specFields: string
  specRows: string
  showDescription: boolean
  showAccordions: boolean
  /** Bodies are sanitised HTML. */
  accordions: { title: string; body: string; metafieldKey: string }[]
  showPolicyPanels: boolean
  showTrustBadges: boolean
  trustBadges: { icon: string; label: string }[]
  trustWhatsappLabel: string
  showAssurance: boolean
  assuranceReturns: string
  assuranceReturnsPreorder: string
  showReturnsLine: boolean
  showWhatsappAsk: boolean
  whatsappNumber: string
  whatsappMessage: string
  showShare: boolean
  uppercaseTitle: boolean
  addToCartStyle: 'outline' | 'solid'
  trustBadgesLayout: 'chips' | 'grid'
}

export type PlainMainProductInput = {
  product: PlainProduct
  settings: PlainSettings
  /** The store's UPI / bank transfer discount (`storeUpiDiscount`); null without one. */
  upiDiscount: { type: 'fixed' | 'percent'; value: number } | null
  /** The store's price format (`MoneyFormatContext`); null for the currency's own. */
  moneyFormat: string | null
  policyPanels: PlainPolicyPanel[]
  /**
   * A launch date still ahead: `at` as the React page has it (ISO), `when` in the store's words
   * (`formatInZone`, medium date and short time) and `countdown` (`formatCountdown`) at load time.
   */
  launch: { at: string; when: string; countdown: string } | null
  /** The product's pre-order terms (`ProductDetail['preorder']` outside a campaign); null when off. */
  preorder: PlainPreorder | null
  /**
   * The market's pricing when it shows another currency or adjusts rupees (`marketPricingFor`):
   * every price in the box converts as React's `Price` and `useFormatPaise` do; null for rupees.
   */
  pricing: MarketPricing | null
  /** Outside the market's catalog (Markets › Catalogs): the page shows, never sells. */
  notSoldHere: boolean
}

/**
 * A pre-order's words under the button, as `ProductBuyButtons` shows them: the label, the
 * expected ship date in the store's words (`formatInZone`, medium date), the note (#936), the
 * deposit split and, where an unpaid balance forfeits it, the days to pay it.
 */
export type PlainPreorder = {
  buttonLabel: string
  shipDate: string | null
  note: string | null
  deposit: { payNowPaise: number; payLaterPaise: number } | null
  nonRefundableDays: number | null
  /** A campaign's badge words (Products › Pre-orders), above the price line. */
  badgeText: string | null
  /** A campaign's pre-order price after its discount, when it differs from the price. */
  pricePaise: number | null
  /** A campaign's hex colours for the button and the badge (`campaignColours`); null outside one. */
  colours: {
    buttonBackground: string | null
    buttonText: string | null
    badgeBackground: string | null
    badgeText: string | null
  } | null
}
