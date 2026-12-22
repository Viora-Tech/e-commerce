import { siteConfig } from '@commerce/config/site'

/**
 * The merchant-guide page behind each app's "View setup guide", as a path under
 * `/merchant-guide/` on the docs site (`apps/docs/content/merchant-guide/<path>.mdx`).
 */
export const APP_GUIDE_PAGES: Record<string, string> = {
  affiliates: 'apps/affiliates',
  automations: 'apps/automations',
  'back-in-stock': 'apps/back-in-stock',
  bluedart: 'apps/couriers',
  cashfree: 'money-and-gst/cashfree',
  chatwoot: 'apps/chatwoot',
  'cod-rto': 'apps/cod-rto',
  decentro: 'money-and-gst/payments',
  delhivery: 'apps/couriers',
  'delivery-options': 'apps/delivery-options',
  'dhl-express': 'apps/international-couriers',
  dtdc: 'apps/couriers',
  ekart: 'apps/couriers',
  'emi-pay-later': 'apps/emi-and-pay-later',
  fedex: 'apps/international-couriers',
  forms: 'apps/forms',
  'google-search-console': 'apps/google-search-console',
  growthbook: 'apps/growthbook',
  'gst-invoices': 'money-and-gst/gst-invoices',
  inbox: 'apps/inbox',
  'india-post': 'apps/india-post',
  meilisearch: 'apps/meilisearch',
  pixels: 'apps/pixels',
  r2: 'content/files-and-storage',
  rapidshyp: 'apps/couriers',
  razorpay: 'money-and-gst/payments',
  reviews: 'apps/reviews',
  s3: 'content/files-and-storage',
  search: 'apps/search-and-discovery',
  ses: 'settings/sender-email',
  shadowfax: 'apps/couriers',
  shipglobal: 'apps/international-couriers',
  shiprocket: 'apps/couriers',
  'shopify-import': 'start-here/move-from-shopify',
  snapmint: 'apps/emi-and-pay-later',
  velocity: 'apps/emi-and-pay-later',
  umami: 'apps/umami',
  whatsapp: 'apps/whatsapp',
  xpressbees: 'apps/couriers',
}

/** An app without its own page opens the guide's Apps page, never the docs home. */
export const APP_GUIDE_FALLBACK = 'apps/app-store'

/** The full docs URL of an app's setup guide. */
export const appGuideUrl = (appId: string) =>
  `${siteConfig.urls.docs}/merchant-guide/${APP_GUIDE_PAGES[appId] ?? APP_GUIDE_FALLBACK}`
