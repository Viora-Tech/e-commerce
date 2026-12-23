/** SOURCE OF TRUTH: app logos — WHAT: which apps show a real third-party logo, and its file / WHY: the admin and the App Store site draw the same logo for an app */
/**
 * Real third-party logos, by app id (`@commerce/core/app-logos`, pure). Each file lives under
 * `public/app-logos` in the admin and on the App Store site (trademarks of their owners); the
 * `app-catalogue` sweep checks both. Apps not listed draw a tile instead.
 */
export const APP_LOGOS: Readonly<Record<string, string>> = {
  bluedart: '/app-logos/bluedart.svg',
  cashfree: '/app-logos/cashfree.png',
  chatwoot: '/app-logos/chatwoot.svg',
  decentro: '/app-logos/decentro.png',
  delhivery: '/app-logos/delhivery.png',
  'dhl-express': '/app-logos/dhl-express.svg',
  dtdc: '/app-logos/dtdc.png',
  ekart: '/app-logos/ekart.png',
  fedex: '/app-logos/fedex.svg',
  'google-search-console': '/app-logos/google-search-console.svg',
  growthbook: '/app-logos/growthbook.png',
  'india-post': '/app-logos/india-post.png',
  meilisearch: '/app-logos/meilisearch.svg',
  payu: '/app-logos/payu.svg',
  phonepe: '/app-logos/phonepe.svg',
  r2: '/app-logos/r2.svg',
  rapidshyp: '/app-logos/rapidshyp.png',
  razorpay: '/app-logos/razorpay.svg',
  s3: '/app-logos/s3.svg',
  ses: '/app-logos/ses.svg',
  shadowfax: '/app-logos/shadowfax.png',
  shipglobal: '/app-logos/shipglobal.png',
  shipway: '/app-logos/shipway.png',
  shiprocket: '/app-logos/shiprocket.png',
  shopify: '/app-logos/shopify.svg',
  stripe: '/app-logos/stripe.svg',
  snapmint: '/app-logos/snapmint.png',
  umami: '/app-logos/umami.svg',
  /** Our own plain text wordmark (no Velocity artwork), 22 Dec 2026. */
  velocity: '/app-logos/velocity.svg',
  whatsapp: '/app-logos/whatsapp.svg',
  xpressbees: '/app-logos/xpressbees.png',
}

/**
 * Our own apps' icons (the built-in family: a coloured tile with a custom mark), by app id. Each
 * file lives under `public/app-icons` in the admin and on the App Store site; the
 * `app-catalogue` sweep checks both. The tile and its corners are part of the file.
 */
export const APP_ICONS: Readonly<Record<string, string>> = {
  affiliates: '/app-icons/affiliates.svg',
  automations: '/app-icons/automations.svg',
  'back-in-stock': '/app-icons/back-in-stock.svg',
  'cart-upsell': '/app-icons/cart-upsell.svg',
  'cod-rto': '/app-icons/cod-rto.svg',
  'delivery-options': '/app-icons/delivery-options.svg',
  'emi-pay-later': '/app-icons/emi-pay-later.svg',
  forms: '/app-icons/forms.svg',
  'gst-invoices': '/app-icons/gst-invoices.svg',
  inbox: '/app-icons/inbox.svg',
  loyalty: '/app-icons/loyalty.svg',
  pixels: '/app-icons/pixels.svg',
  reviews: '/app-icons/reviews.svg',
  search: '/app-icons/search.svg',
  'shopify-import': '/app-icons/shopify-import.svg',
  social: '/app-icons/social.svg',
}
