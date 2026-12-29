import { mainProductSettings, variantOnPreorder } from '@commerce/blocks'
import { ProductOffers, QuantityBreakCards } from '@commerce/blocks/app-parts'
import { ProductView, ReviewsWidget } from '@commerce/blocks/parts'
import { mainProductRichtext, productFieldsRichtext } from '@commerce/blocks/richtext-node'
import { loadProductPageExtras, withLowestPrices } from '@commerce/core'
import { seoProse, seoSnippet } from '@commerce/core/catalog'
import { isAbroad } from '@commerce/core/checkout-address'
import { productOfferPolicies } from '@commerce/core/offer-policies'
import {
  depositIsNonRefundable,
  type PreorderStoreSettings,
  parsePreorderStoreSettings,
} from '@commerce/core/preorder'
import { breaksPlacement, QUANTITY_BREAKS_BLOCK } from '@commerce/core/quantity-breaks-blocks'
import { emiPlacement } from '@commerce/core/theme'
import { numericId } from '@commerce/core/theme-import'
import { store } from '@commerce/db'
import { formatMoney, isCurrency } from '@commerce/money'
import { emiOfferFor } from '@commerce/plugin-emi/offer'
import { parseRichText, richTextToPlainText } from '@commerce/richtext'
import { eq } from 'drizzle-orm'
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { cache, type ReactNode } from 'react'
import PixelTrack from '@/components/analytics/pixel-track'
import LiquidProductOffers from '@/components/cart/liquid-product-offers'
import DeliveryEstimateWidget from '@/components/product/delivery-estimate'
import EmiHint from '@/components/product/emi-hint'
import EmiOffers from '@/components/product/emi-offers'
import EmiOffersProvider from '@/components/product/emi-offers-provider'
import NotifyMeForm from '@/components/product/notify-me-form'
import RecentlyViewed from '@/components/product/recently-viewed'
import RecordView from '@/components/product/record-view'
import RelatedProducts from '@/components/product/related-products'
import JsonLd from '@/components/seo/json-ld'
import LiquidAppBlock from '@/components/theme/liquid-app-block'
import LiquidPreorderNote from '@/components/theme/liquid-preorder-note'
import { notifyMeAction } from '@/lib/back-in-stock-actions'
import { backInStockContext } from '@/lib/back-in-stock-context'
import { buyNowAction } from '@/lib/buy-now-actions'
import { addLineAction } from '@/lib/cart-actions'
import { addOfferAction } from '@/lib/cart-offer-actions'
import { productCartOffers } from '@/lib/cart-offers'
import { getProductByHandle, getProductSeo, type ProductDetail } from '@/lib/catalog'
import { productEmiDeals } from '@/lib/emi-deals'
import { emiForRequest, storeEmiOffers, withEmiPlans } from '@/lib/emi-offers'
import { emiConfigWhere } from '@/lib/emi-tiles'
import { LiquidQuantityBreaks } from '@/lib/layout-parts'
import { MARKET_HEADERS } from '@/lib/markets'
import { storeOffersEmi, storeUpiDiscount } from '@/lib/payments'
import { productForView } from '@/lib/product-view-props'
import { addBreakAction, buyBreakNowAction } from '@/lib/quantity-break-actions'
import { productBreaks } from '@/lib/quantity-breaks'
import { recentlyViewedShown } from '@/lib/recently-viewed-shown'
import { policyPanels } from '@/lib/related'
import { productReviews } from '@/lib/reviews'
import {
  marketCanonical,
  metaDescription,
  paiseToAmount,
  productDescription,
  productGraph,
  requestOrigin,
} from '@/lib/seo'
import { productTitle } from '@/lib/seo-merchant'
import { shareImageUrl } from '@/lib/share-image'
import { estimateDeliveryAction } from '@/lib/shipping-actions'
import { storeRead } from '@/lib/store-cache'
import { requestThemeSettings } from '@/lib/store-layout'
import { renderTemplate } from '@/lib/template-render'

/** Same rule ProductView uses for its initial pick: the first purchasable variant. */
function defaultVariant(product: ProductDetail) {
  return product.variants.find((v) => v.purchasable) ?? product.variants[0]
}

type Params = {
  params: Promise<{ storeId: string; handle: string }>
  searchParams: Promise<{ view?: string; review?: string; write?: string }>
}

/**
 * The pre-order note per variant that sells on pre-order, for an imported theme's buy button
 * (#936), keyed by the numeric id its Liquid writes and by the UUID.
 */
function liquidPreorderNotes(product: ProductDetail): Record<string, string> {
  const note = product.preorder?.note
  if (!note) return {}
  return Object.fromEntries(
    product.variants
      .filter((v) => variantOnPreorder(product, v))
      .flatMap((v) => [
        [String(numericId(v.id)), note],
        [v.id, note],
      ]),
  )
}

const limitOf = (value: unknown) => (typeof value === 'number' ? value : 4)
const headingOf = (value: unknown) => (typeof value === 'string' ? value : '')

/** A deposit the store keeps when the balance goes unpaid is said so next to "Pay X now". */
function withDepositPolicy(product: ProductDetail, policy: PreorderStoreSettings): ProductDetail {
  if (!product.preorder?.depositPreview || !depositIsNonRefundable(policy)) return product
  return {
    ...product,
    preorder: { ...product.preorder, nonRefundableDepositDays: policy.payWithinDays },
  }
}

/** One load per store version (and per request), shared by the metadata and the page. */
const loadProduct = cache((storeId: string, handle: string) =>
  storeRead(storeId, `product-page|${handle}`, async (tx) => {
    const [s] = await tx
      .select({
        name: store.name,
        currency: store.currency,
        preorder: store.preorder,
        preferences: store.preferences,
      })
      .from(store)
      .where(eq(store.id, storeId))
    const policy = parsePreorderStoreSettings(s?.preorder)
    const loaded = await getProductByHandle(tx, handle, policy.note)
    if (!loaded) return null
    // Preferences > Sale prices: each variant's lowest price in the last 30 days, when on.
    const found = await withLowestPrices(tx, loaded, s?.preferences)
    const seo = await getProductSeo(tx, found.id)
    const product = withDepositPolicy(found, policy)
    const text = richTextToPlainText(parseRichText(product.description))
    const storeName = s?.name ?? ''
    const currency = s?.currency ?? 'INR'
    const pricePaise = defaultVariant(product)?.pricePaise
    return {
      product,
      seoTitle: seo?.seoTitle ?? null,
      description: productDescription({
        seoDescription: seo?.seoDescription,
        prose: seoProse(text),
        title: product.title,
        vendor: product.vendor,
        storeName,
        price:
          pricePaise != null && isCurrency(currency) ? formatMoney(pricePaise, currency) : null,
      }),
      // The structured data keeps the body's own words, spec rows and all.
      ldDescription: metaDescription(seo?.seoDescription || seoSnippet(text)),
      storeName,
      currency,
    }
  }),
)

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { storeId, handle } = await params
  const found = await loadProduct(storeId, handle)
  if (!found) return {}
  const { product, description } = found
  const extras = await storeRead(storeId, `product-extras|${product.id}`, (tx) =>
    loadProductPageExtras(tx, product.id, product.vendor),
  )
  // A thin title gets its collection or brand (`productTitle`), as the plain page writes it.
  const title = productTitle({
    seoTitle: found.seoTitle,
    title: product.title,
    vendor: product.vendor,
    collection: extras.collection?.title,
    storeName: found.storeName,
  })
  const url = await marketCanonical(`/products/${product.handle}`)
  const first = defaultVariant(product)
  const price = first?.pricePaise
  const images = product.images
    .filter((i) => !i.contentType?.startsWith('video/'))
    .slice(0, 4)
    .map((i) => ({ url: shareImageUrl(i), alt: i.alt || product.title }))
  return {
    title,
    description,
    // The Markdown copy for AI agents (`/products/<handle>.md`, `lib/shopify-json/paths.ts`).
    alternates: { canonical: url, types: { 'text/markdown': `${url}.md` } },
    // No `type` here: Next only knows `website`, and a product page is `og:type=product`
    // (drawn in the page below, which React puts in the head).
    openGraph: { url, title, description, images },
    twitter: { card: images.length ? 'summary_large_image' : 'summary', title, description },
    // Shopify's product price tags, which link previews, price sites and AI agents read; the
    // `og:` twins for readers that only know those.
    ...(price != null
      ? {
          other: {
            'product:price:amount': paiseToAmount(price),
            'product:price:currency': found.currency,
            'og:price:amount': paiseToAmount(price),
            'og:price:currency': found.currency,
            'product:availability': first?.purchasable ? 'in stock' : 'out of stock',
          },
        }
      : {}),
  }
}

export default async function ProductPage({ params, searchParams }: Params) {
  const { storeId, handle } = await params
  const { view, review, write } = await searchParams
  const found = await loadProduct(storeId, handle)
  if (!found) notFound()
  const { product } = found
  // None of these reads needs another's result and each opens its own short transaction (only on
  // a cache miss), so they run together.
  const [reviews, extras, upiDiscount, emiApp, bis, policies, offerPolicies] = await Promise.all([
    // Reviews app: the widget's data, and the real rating for the stars under the title.
    productReviews(storeId, product, {
      requestToken: typeof review === 'string' ? review : null,
      // A review QR card's link (`?write=1`) opens the form straight away.
      openForm: write === '1',
      storeName: found.storeName,
    }),
    storeRead(storeId, `product-extras|${product.id}`, (tx) =>
      loadProductPageExtras(tx, product.id, product.vendor),
    ),
    storeRead(storeId, 'upi-discount', (tx) => storeUpiDiscount(tx, storeId)),
    // Snapmint's plans and Razorpay's card EMI banks are read outside the transaction
    // (network calls, kept for hours).
    storeRead(storeId, 'emi-offers', (tx) => storeEmiOffers(tx, storeId))
      .then((o) => emiForRequest(storeId, o))
      .then(withEmiPlans),
    storeRead(storeId, `back-in-stock|${product.id}`, (tx) =>
      backInStockContext(tx, storeId, product.id),
    ),
    storeRead(storeId, 'policy-panels', (tx) => policyPanels(tx)),
    // Returns and India shipping for the structured data's merchant-listing fields.
    storeRead(storeId, 'offer-policies', (tx) => productOfferPolicies(tx, storeId)),
  ])
  // The stars are the product's real figure: the Reviews app's, else the rating imported
  // from Shopify's review app; never a typed one.
  const rated =
    reviews && reviews.summary.count > 0
      ? reviews.summary
      : extras.rating
        ? { rating: extras.rating.value, count: extras.rating.count }
        : null
  const shown = {
    ...product,
    fields: productFieldsRichtext(extras.fields),
    collection: extras.collection,
  }
  // Before the EMI & offers app is installed, the older built-in hint still shows.
  const legacyEmi = emiApp.installed
    ? false
    : await storeRead(storeId, 'legacy-emi', (tx) => storeOffersEmi(tx, storeId))
  // EMI and UPI are Indian ways to pay: a shopper in a market abroad sees neither the
  // "EMI from ₹…" line nor a "… with UPI" price (the cart says the same, `paymentsAbroad`).
  const abroad = isAbroad((await headers()).get(MARKET_HEADERS.country) ?? 'IN')
  // The app's "Product page" switch (Where shoppers see it); on by default.
  const emiConfig = emiConfigWhere(emiApp.config, 'productPage')
  const UnderPrice = abroad ? undefined : emiConfig ? EmiOffers : legacyEmi ? EmiHint : undefined
  // The app's Offers card beside the EMI cards (each offer kind on its own switch); India only.
  const emiDeals =
    emiConfig && !abroad
      ? await productEmiDeals(storeId, product.id, emiApp.deals, upiDiscount)
      : null
  // The EMI card under the price shows where the theme's "EMI offers" embed puts it (Customize →
  // App embeds; installing the app alone shows nothing). A preview always draws it and the
  // canvas hides it while the embed is off (`data-emi-price`), so the switch acts at once.
  const shownTheme = await requestThemeSettings(storeId)
  // "Recently viewed" is remembered only when the theme draws that row (`recently-viewed-shown.ts`).
  const keepViews = await recentlyViewedShown(storeId, shownTheme.preview)
  const emiUnderPrice = shownTheme.preview || emiPlacement(shownTheme.theme).underPrice
  // The theme's separate "₹X with UPI" box folds into the Offers tab's Payment offers when the
  // app lists the store's UPI discount there (Figma "EMI look v2", 9 Dec 2026).
  const upiInOffers = emiUnderPrice && Boolean(emiDeals?.upi)
  const variant = defaultVariant(product)
  const isPreorder = variantOnPreorder(product, variant)
  // Cart drawer & upsells app: quantity breaks and frequently bought together.
  const ownOffers = await productCartOffers(storeId, product.id)
  // Quantity breaks app: its deal's tier cards go above the buy buttons, and win over the Cart
  // app's older quantity bars on the same product.
  const breaks = await productBreaks(storeId, product)
  const breaksLook = breaks && breaksPlacement(shownTheme.theme)
  const breakActions = { add: addBreakAction, buyNow: buyBreakNowAction }
  const cartOffers = ownOffers && {
    ...ownOffers,
    data: breaks ? { ...ownOffers.data, breaks: null } : ownOffers.data,
  }
  const offers = cartOffers ? (
    <ProductOffers
      data={cartOffers.data}
      look={cartOffers.look}
      theme={cartOffers.theme}
      onAdd={addOfferAction}
    />
  ) : null
  const schema = productGraph(
    {
      ...product,
      description: found.ldDescription ?? found.description,
      collection: extras.collection,
      images: product.images.filter((i) => !i.contentType?.startsWith('video/')),
      rating: rated ? { value: rated.rating, count: rated.count } : null,
      reviews:
        reviews?.widget.reviews.slice(0, 5).map((r) => ({
          author: r.name,
          rating: r.rating,
          title: r.title,
          body: r.body,
        })) ?? [],
      policies: offerPolicies,
    },
    await requestOrigin(),
    found.currency,
    found.storeName,
  )
  // What surrounds the buy box on the page: the EMI sheet's data, and the visit for "Recently
  // viewed". The Zero Drift section and the Blocks one are both drawn inside it.
  const inPage = (section: ReactNode) => (
    <>
      {emiConfig ? (
        <EmiOffersProvider config={emiConfig} title={product.title} deals={emiDeals}>
          {section}
        </EmiOffersProvider>
      ) : (
        section
      )}
      <RecordView handle={product.handle} keep={keepViews} />
    </>
  )
  // The tier cards above the buy buttons, unless the merchant placed the app's own block.
  let aboveBuy: ReactNode =
    breaks && breaksLook ? (
      <QuantityBreakCards {...breaks} look={breaksLook} actions={breakActions} />
    ) : null
  const page = await renderTemplate(storeId, 'product', {
    onSections: (types) => {
      if (types.has(QUANTITY_BREAKS_BLOCK)) aboveBuy = null
    },
    suffix: product.templateSuffix,
    sources: { productId: product.id },
    product,
    // Buy it now: the Blocks theme's Buy buttons check out only this item, as ProductView does.
    productActions: { addToCart: addLineAction, buyNow: buyNowAction },
    productPage: {
      fields: shown.fields,
      collection: extras.collection,
      policyPanels: policies,
      upiDiscount: abroad || upiInOffers ? null : upiDiscount,
      UnderPrice: emiUnderPrice ? UnderPrice : undefined,
      get aboveBuy() {
        return aboveBuy
      },
      belowBuy: cartOffers?.autoPlace ? offers : null,
      notify: bis.installed
        ? {
            Form: NotifyMeForm,
            whatsappEnabled: bis.whatsappEnabled,
            buttonText: bis.buttonText,
            widget: bis.widget,
          }
        : undefined,
      wrap: inPage,
    },
    view,
    appBlockContext: {
      notifyMe:
        bis.installed && variant
          ? {
              variantId: variant.id,
              available: variant.available,
              isPreorder,
              whatsappEnabled: bis.whatsappEnabled,
              buttonText: bis.widget?.buttonText ?? bis.buttonText,
              action: notifyMeAction,
            }
          : undefined,
      preorderCountdown: {
        enabled: Boolean(product.preorder?.enabled),
        launchAt: product.launchAt ?? null,
      },
      deliveryChecker: { estimate: estimateDeliveryAction },
      // The stars the Blocks theme's Product rating shows (the same figure as the buy box).
      rating: rated,
      emiOffers: abroad ? null : emiOfferFor(emiConfig, variant?.pricePaise ?? 0),
      reviews: reviews?.widget,
      // Loyalty points app's "Points on product" block counts from the default variant's price.
      loyalty: { pricePaise: variant?.pricePaise ?? null },
      cartOffers: cartOffers ? { ...cartOffers, onAdd: addOfferAction } : null,
      quantityBreaks: breaks && { ...breaks, actions: breakActions },
    },
    renderers: {
      MainProduct: (s) => {
        const settings = mainProductSettings(s)
        const view = (
          <ProductView
            // Only what the buy box draws reaches the page's RSC payload.
            product={productForView(shown, settings)}
            onAddToCart={addLineAction}
            // Buy it now and "Buy with this plan" check out only this item (owner, 8 Dec 2026).
            onBuyNow={buyNowAction}
            settings={{
              // Body copy sanitised here, so the browser never loads the sanitiser.
              ...mainProductRichtext(settings),
              showEmiHint: emiUnderPrice,
              ...(abroad || upiInOffers ? { showPaymentSignals: false } : {}),
              ratingValue: rated?.rating ?? 0,
              ratingCount: rated?.count ?? 0,
            }}
            upiDiscount={upiDiscount}
            policyPanels={policies}
            // EMI as the embed says (`emiUnderPrice`); delivery as `showDeliveryEstimate` says.
            UnderPrice={UnderPrice}
            aboveBuy={aboveBuy}
            belowBuy={
              <>
                <DeliveryEstimateWidget />
                {cartOffers?.autoPlace ? offers : null}
              </>
            }
            NotifyMe={bis.installed ? NotifyMeForm : undefined}
            notifyMeProps={
              bis.installed
                ? {
                    whatsappEnabled: bis.whatsappEnabled,
                    buttonText: bis.buttonText,
                    widget: bis.widget,
                    productTitle: product.title,
                  }
                : undefined
            }
          />
        )
        return inPage(view)
      },
      RelatedProducts: (s) => (
        <RelatedProducts
          storeId={storeId}
          product={product}
          heading={headingOf(s.heading)}
          limit={limitOf(s.limit)}
        />
      ),
      RecentlyViewed: (s) => (
        <RecentlyViewed
          storeId={storeId}
          exclude={product.handle}
          heading={headingOf(s.heading)}
          limit={limitOf(s.limit)}
        />
      ),
    },
  })
  return (
    <>
      <meta property="og:type" content="product" />
      <JsonLd data={schema} />
      {/* Pixels app: ViewContent, sent only after a yes to marketing. */}
      <PixelTrack
        event={{
          name: 'ViewContent',
          productId: product.id,
          variantId: variant?.id,
          valuePaise: variant?.pricePaise ?? undefined,
        }}
      />
      {page}
      {/* An imported theme's Judge.me review widget (an app block) draws our Reviews app here. */}
      {/* An imported theme's buy button gets the pre-order note its Shopify app printed. */}
      {product.preorder?.note ? <LiquidPreorderNote notes={liquidPreorderNotes(product)} /> : null}
      {breaks ? (
        <LiquidQuantityBreaks
          {...breaks}
          look={aboveBuy ? breaksLook : null}
          actions={breakActions}
        />
      ) : null}
      {offers ? (
        <LiquidProductOffers autoPlace={cartOffers?.autoPlace === true}>
          {offers}
        </LiquidProductOffers>
      ) : null}
      {reviews ? (
        <LiquidAppBlock slot="reviews">
          <ReviewsWidget context={reviews.widget} />
        </LiquidAppBlock>
      ) : null}
    </>
  )
}
