import 'server-only'
import type { BreakLook, BreakProduct, QuantityBreakDeal } from '@commerce/blocks/quantity-breaks'
import {
  liveDeal,
  loadProductPageExtras,
  parseAppsSettings,
  productDeals,
  withLowestPrices,
} from '@commerce/core'
import { isAbroad } from '@commerce/core/checkout-address'
import { depositIsNonRefundable, parsePreorderStoreSettings } from '@commerce/core/preorder'
import { breaksPlacement } from '@commerce/core/quantity-breaks-blocks'
import { emiPlacement } from '@commerce/core/theme'
import { formatCountdown, formatInZone } from '@commerce/dates'
import { store } from '@commerce/db'
import { hasFixedPrice, isCurrency } from '@commerce/money'
import { eq } from 'drizzle-orm'
import { headers } from 'next/headers'
import { productCartOffers } from '../../cart-offers'
import { getProductByHandle, type ProductDetail } from '../../catalog'
import { productEmiDeals } from '../../emi-deals'
import { storeEmiOffers, withEmiPlans } from '../../emi-offers'
import { emiConfigWhere } from '../../emi-tiles'
import { marketPricingFor } from '../../market-pricing'
import { MARKET_HEADERS } from '../../markets'
import { storeOffersEmi, storeUpiDiscount } from '../../payments'
import { type ProductBreaks, productBreaks } from '../../quantity-breaks'
import { policyPanels } from '../../related'
import { productReviews } from '../../reviews'
import { type PlainReviewsWidget, plainReviewsWidget } from './reviews-widget'
import { storeRead } from '../../store-cache'
import { requestThemeSettings } from '../../store-layout'
import { breakStyle, type PlainBreaks } from './breaks'
import { type PlainEmi, plainEmiOf } from './emi'
import { plainSettings, rich } from './settings'
import type { PlainMainProductInput, PlainPreorder, PlainSettings } from './types'

/**
 * SOURCE OF TRUTH KEYWORDS: plain MainProduct data, product page skip reasons
 * WHAT:  The product page's buy box data as the React page loads it
 *        (`products/[handle]/page.tsx`), shaped for the plain writer (`html.ts`), or the reason
 *        the box cannot be drawn plain yet (`main-product:<what>`), which hands the page back to
 *        React. Not drawn plain yet: a market's prices in the Quantity breaks cards or EMI tiles, a
 *        pre-order under a campaign (its badge, price and
 *        colours), the stacked gallery, the description, share, WhatsApp, assurance and PIN check blocks, and the
 *        Back in stock and Cart drawer offers, a Quantity breaks deal under an A/B test (a
 *        deal without one draws its cards, `breaks.ts`), and EMI through Snapmint or Razorpay, a
 *        Velocity on Sandbox keys or the app's Offers card (Cashfree and Velocity draw, `emi.ts`).
 * WHY:   The Rust storefront answers the same question with the same reasons
 *        (`main_product/load.rs`), so the two only differ where whole.py shows it.
 * WHERE: `plain-html/render.ts`.
 */

/** A launch still ahead, as the buy buttons word it (`ProductView`'s `msUntil` countdown). */
function launchOf(at: string | null | undefined): PlainMainProductInput['launch'] {
  const ms = at ? Date.parse(at) - Date.now() : 0
  if (!at || !(ms > 0)) return null
  return {
    at,
    when: formatInZone(at, { dateStyle: 'medium', timeStyle: 'short' }),
    countdown: formatCountdown(ms),
  }
}

/** The pre-order's words around the button (`ProductBuyButtons`), with a campaign's badge, price and colours. */
function preorderOf(
  p: NonNullable<ProductDetail['preorder']>,
  policy: ReturnType<typeof parsePreorderStoreSettings>,
): PlainPreorder {
  const deposit = p.depositPreview ?? null
  return {
    buttonLabel: p.buttonLabel,
    shipDate: p.shipDate ? formatInZone(p.shipDate, { dateStyle: 'medium' }) : null,
    note: p.note ?? null,
    deposit: deposit
      ? { payNowPaise: deposit.payNowPaise, payLaterPaise: deposit.payLaterPaise }
      : null,
    // `withDepositPolicy`: a deposit the store keeps when the balance goes unpaid is said so.
    nonRefundableDays: deposit && depositIsNonRefundable(policy) ? policy.payWithinDays : null,
    badgeText: p.badgeText ?? null,
    pricePaise: p.preorderPricePaise ?? null,
    colours: p.colours ?? null,
  }
}

export type MainProductLoad =
  | {
      input: PlainMainProductInput
      product: ProductDetail
      rating: { value: number; count: number } | null
      /** The first published reviews (Reviews app), for the structured data. */
      reviews: { author: string; rating: number; title: string; body: string }[]
      /** The Quantity breaks cards above the buttons; null without a deal shown here. */
      breaks: PlainBreaks | null
      /** The EMI & offers widget under the price; null where it does not show. */
      emi: PlainEmi | null
      /** The Reviews app's widget for a theme's reviews slot; null without the app. */
      reviewsWidget: PlainReviewsWidget | null
    }
  | { skip: string }

/** A block of the box the plain writer does not draw yet, switched on: its skip reason. */
function unsupported(s: PlainSettings): string | null {
  if (s.galleryLayout === 'stacked') return 'main-product:stacked'
  if (s.showDescription) return 'main-product:description'
  if (s.showShare) return 'main-product:share'
  if (s.showWhatsappAsk) return 'main-product:whatsapp'
  if (s.showAssurance) return 'main-product:assurance'
  if (s.showDeliveryEstimate) return 'main-product:delivery-estimate'
  return null
}

/** Apps whose parts in the box are not drawn plain yet. */
const APPS_NOT_YET: readonly [string, string][] = [
  ['back-in-stock', 'main-product:notify'],
  ['cart-upsell', 'main-product:cart-offers'],
]

/**
 * The cards' data with every key in one fixed order (the Rust page writes the same JSON for the
 * island): tiers as `{quantity, method, value, name, label, badge}` whatever order the stored
 * JSON had, and the variants without the imported theme's numbers.
 */
function plainBreaksOf(
  deal: QuantityBreakDeal,
  product: BreakProduct,
  look: BreakLook,
  style: string,
): PlainBreaks {
  const x = deal.extras
  return {
    deal: {
      id: deal.id,
      title: deal.title,
      tiers: deal.tiers.map((t) => ({
        quantity: t.quantity,
        method: t.method,
        value: t.value,
        name: t.name,
        label: t.label,
        badge: t.badge,
      })),
      defaultQuantity: deal.defaultQuantity,
      extras: x
        ? {
            gifts: x.gifts.map((g) => ({
              quantity: g.quantity,
              productId: g.productId,
              title: g.title,
              worthPaise: g.worthPaise,
              count: g.count,
              variants: g.variants.map((v) => ({ id: v.id, title: v.title })),
            })),
            showLocked: x.showLocked,
            giftLine: x.giftLine,
            giftTag: x.giftTag,
            addons: x.addons.map((a) => ({
              productId: a.productId,
              variantId: a.variantId,
              title: a.title,
              pricePaise: a.pricePaise,
              dealPricePaise: a.dealPricePaise,
            })),
            addonFrom: x.addonFrom,
            addonTitle: x.addonTitle,
            addonLine: x.addonLine,
            addonTag: x.addonTag,
          }
        : null,
    },
    product: {
      id: product.id,
      title: product.title,
      firstVariantId: product.firstVariantId,
      options: product.options.map((o) => ({
        id: o.id,
        name: o.name,
        values: o.values.map((v) => ({ id: v.id, value: v.value })),
      })),
      variants: product.variants.map((v) => ({
        id: v.id,
        title: v.title,
        pricePaise: v.pricePaise,
        cap: v.cap,
        purchasable: v.purchasable,
        optionValueIds: v.optionValueIds,
      })),
    },
    look: {
      heading: look.heading,
      savings: look.savings,
      accentColour: look.accentColour,
      savingColour: look.savingColour,
      cardColour: look.cardColour,
      corners: look.corners,
      showEach: look.showEach,
      showPicker: look.showPicker,
      showBadge: look.showBadge,
      hideStepper: look.hideStepper,
    },
    style,
  }
}

/** The product's deal, or `ab` while a deal on it runs an A/B test (each visit is noted). */
async function breaksOrTest(
  storeId: string,
  product: ProductDetail,
): Promise<ProductBreaks | 'ab' | null> {
  const deals = await storeRead(storeId, `quantity-breaks|${product.id}`, (tx) =>
    productDeals({ storeId, tx }, product.id),
  )
  if (liveDeal(deals)?.abTest?.status === 'running') return 'ab'
  return productBreaks(storeId, product)
}

/** The buy box's data for `/products/<handle>` and the section's saved props. */
export async function loadMainProduct(
  storeId: string,
  handle: string,
  props: Record<string, unknown>,
): Promise<MainProductLoad> {
  const h = await headers()
  // A shopper abroad sees no EMI or UPI (Indian ways to pay); a market's prices convert.
  const abroad = isAbroad(h.get(MARKET_HEADERS.country) ?? 'IN')
  const pricing = await marketPricingFor(storeId, h.get(MARKET_HEADERS.id))
  const base = await storeRead(storeId, `plain-product|${handle}`, async (tx) => {
    const [s] = await tx
      .select({
        preorder: store.preorder,
        apps: store.apps,
        moneyFormat: store.moneyFormat,
        preferences: store.preferences,
      })
      .from(store)
      .where(eq(store.id, storeId))
    const policy = parsePreorderStoreSettings(s?.preorder)
    const found = await getProductByHandle(tx, handle, policy.note)
    if (!found) return null
    // Preferences > Sale prices: each variant's lowest price in the last 30 days, when on.
    const product = await withLowestPrices(tx, found, s?.preferences)
    const extras = await loadProductPageExtras(tx, product.id, product.vendor)
    return {
      product,
      extras,
      policy,
      installed: parseAppsSettings(s?.apps).installed,
      moneyFormat: s?.moneyFormat ?? null,
    }
  })
  if (!base) return { skip: 'not-found' }
  const { product, extras, installed } = base
  // Only the exact handle: an old link's ASCII slug finds the product on the React page.
  if (product.handle !== handle) return { skip: 'main-product:handle' }
  for (const [app, reason] of APPS_NOT_YET) if (installed.includes(app)) return { skip: reason }
  // The Reviews app's published figure for the stars, else the rating imported from Shopify's
  // review app, and its first reviews for the structured data, as the React page reads them.
  const reviews = installed.includes('reviews')
    ? await productReviews(storeId, product, { requestToken: null, storeName: '' })
    : undefined
  const rating =
    reviews && reviews.summary.count > 0
      ? { value: reviews.summary.rating, count: reviews.summary.count }
      : extras.rating
  const ldReviews =
    reviews?.widget.reviews.slice(0, 5).map((r) => ({
      author: r.name,
      rating: r.rating,
      title: r.title,
      body: r.body,
    })) ?? []
  const shown = plainSettings(props, rating)
  // Indian GST is inside rupee prices: an export price abroad carries no tax note (#210).
  let settings = {
    ...shown,
    ...(pricing && pricing.currency !== 'INR' ? { showTaxNote: false } : {}),
    ...(abroad ? { showPaymentSignals: false } : {}),
  }
  const why = unsupported(settings)
  if (why) return { skip: why }
  const [upiDiscount, legacyEmi, emiApp, panels, breaks, offers, shownTheme] = await Promise.all([
    storeRead(storeId, 'upi-discount', (tx) => storeUpiDiscount(tx, storeId)),
    storeRead(storeId, 'legacy-emi', (tx) => storeOffersEmi(tx, storeId)),
    // Snapmint's plans and Razorpay's banks: the same cached reads (at most 1.5 s) as React's.
    storeRead(storeId, 'emi-offers', (tx) => storeEmiOffers(tx, storeId)).then(withEmiPlans),
    storeRead(storeId, 'policy-panels', (tx) => policyPanels(tx)),
    // A deal under a running A/B test notes each visit: React's page for now.
    breaksOrTest(storeId, product),
    productCartOffers(storeId, product.id),
    requestThemeSettings(storeId),
  ])
  // The line under the price shows where the theme's EMI offers embed puts it (React sets the
  // box's `showEmiHint` to this): the older built-in hint before the app is installed, else the
  // app's widget.
  const emiUnderPrice = emiPlacement(shownTheme.theme).underPrice
  if (!abroad && !emiApp.installed && legacyEmi && emiUnderPrice) {
    return { skip: 'main-product:emi-hint' }
  }
  const emiConfig = emiUnderPrice && !abroad ? emiConfigWhere(emiApp.config, 'productPage') : null
  let plainEmi: PlainEmi | null = null
  let upiInOffers = false
  if (emiConfig) {
    const made = plainEmiOf(emiConfig, product.title)
    if (typeof made === 'string') return { skip: made }
    // The app's Offers card and tab (UPI price, bank offers, codes, free shipping), as React's
    // page reads them.
    const deals = await productEmiDeals(storeId, product.id, emiApp.deals, upiDiscount)
    plainEmi = deals ? { ...made, deals } : made
    // The UPI price is one of those offers then: no "… with UPI" line under the price.
    if (deals?.upi) {
      settings = { ...settings, showPaymentSignals: false }
      upiInOffers = true
    }
  }
  // EMI tiles stay in rupees at the rupee price in a market (React's \`EmiOffers\` too); abroad
  // they hide (\`abroad\` above).
  if (breaks === 'ab') return { skip: 'main-product:breaks-ab' }
  let plainBreaks: PlainBreaks | null = null
  if (breaks) {
    // The cards go above the buttons where the theme's Quantity breaks embed is on.
    const look = breaksPlacement(shownTheme.theme)
    if (look) {
      plainBreaks = plainBreaksOf(breaks.deal, breaks.product, look, breakStyle(look, breaks.theme))
    }
  }
  // In a market the cards convert every amount, a catalog's fixed prices summed per line
  // (\`breaksHtml\`).
  // A currency the page cannot word shows rupees: with fixed prices that is React's still.
  if (
    plainBreaks &&
    pricing &&
    !isCurrency(pricing.currency) &&
    plainBreaks.product.variants.some((v) => hasFixedPrice(pricing, v.id))
  ) {
    return { skip: 'main-product:market-breaks-fixed' }
  }
  if (offers) return { skip: 'main-product:cart-offers' }
  const fields = Object.fromEntries(
    Object.entries(extras.fields).map(([k, f]) => [k, { text: f.text, html: rich(f.html) }]),
  )
  return {
    product,
    rating,
    reviews: ldReviews,
    breaks: plainBreaks,
    emi: plainEmi,
    reviewsWidget: reviews ? plainReviewsWidget(reviews.widget) : null,
    input: {
      product: {
        id: product.id,
        handle: product.handle,
        title: product.title,
        vendor: product.vendor,
        productType: product.productType,
        collection: extras.collection,
        images: product.images.map((i) => ({
          url: i.url,
          alt: i.alt,
          contentType: i.contentType ?? null,
          variants: i.variants ?? null,
          width: i.width ?? null,
          compactUrl: i.compactUrl ?? null,
        })),
        options: product.options,
        variants: product.variants.map((v) => ({
          id: v.id,
          title: v.title,
          pricePaise: v.pricePaise,
          mrpPaise: v.mrpPaise,
          available: v.available,
          purchasable: v.purchasable,
          optionValueIds: v.optionValueIds,
          imageUrl: v.imageUrl,
          imageUrls: v.imageUrls ?? [],
          preorder: v.preorder !== false,
          preorderRoom: v.preorderRoom ?? null,
          ...(v.lowest30dPaise != null ? { lowest30dPaise: v.lowest30dPaise } : {}),
        })),
        fields,
      },
      settings,
      upiDiscount:
        upiDiscount && !abroad && !upiInOffers
          ? { type: upiDiscount.type, value: upiDiscount.value }
          : null,
      moneyFormat: base.moneyFormat,
      policyPanels: panels,
      launch: launchOf(product.launchAt),
      preorder: product.preorder ? preorderOf(product.preorder, base.policy) : null,
      pricing,
      notSoldHere: Boolean(product.notSoldHere),
    },
  }
}
