import 'server-only'
import { loadProductPageExtras, parseAppsSettings } from '@commerce/core'
import { isAbroad } from '@commerce/core/checkout-address'
import { parsePreorderStoreSettings } from '@commerce/core/preorder'
import { store } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { headers } from 'next/headers'
import { productCartOffers } from '../../cart-offers'
import { getProductByHandle, type ProductDetail } from '../../catalog'
import { MARKET_HEADERS } from '../../markets'
import { storeOffersEmi, storeUpiDiscount } from '../../payments'
import { productBreaks } from '../../quantity-breaks'
import { policyPanels } from '../../related'
import { storeRead } from '../../store-cache'
import { plainSettings, rich } from './settings'
import type { PlainMainProductInput, PlainSettings } from './types'

/**
 * SOURCE OF TRUTH KEYWORDS: plain MainProduct data, product page skip reasons
 * WHAT:  The product page's buy box data as the React page loads it
 *        (`products/[handle]/page.tsx`), shaped for the plain writer (`html.ts`), or the reason
 *        the box cannot be drawn plain yet (`main-product:<what>`), which hands the page back to
 *        React. Not drawn plain yet: pre-orders and launch countdowns, videos and the stacked
 *        gallery, the description, share, WhatsApp, assurance and PIN check blocks, and the
 *        Reviews, EMI, Back in stock, Cart drawer offers and Quantity breaks deals.
 * WHY:   The Rust storefront answers the same question with the same reasons
 *        (`main_product/load.rs`), so the two only differ where whole.py shows it.
 * WHERE: `plain-html/render.ts`.
 */

export type MainProductLoad =
  | {
      input: PlainMainProductInput
      product: ProductDetail
      rating: { value: number; count: number } | null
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
  ['reviews', 'main-product:reviews'],
  ['emi-pay-later', 'main-product:emi'],
  ['back-in-stock', 'main-product:notify'],
  ['cart-upsell', 'main-product:cart-offers'],
]

/** The buy box's data for `/products/<handle>` and the section's saved props. */
export async function loadMainProduct(
  storeId: string,
  handle: string,
  props: Record<string, unknown>,
): Promise<MainProductLoad> {
  const h = await headers()
  // EMI and UPI hide abroad, and prices convert: a market's page is React's for now.
  const currency = h.get(MARKET_HEADERS.currency)
  if ((currency && currency !== 'INR') || isAbroad(h.get(MARKET_HEADERS.country) ?? 'IN')) {
    return { skip: 'main-product:market' }
  }
  const base = await storeRead(storeId, `plain-product|${handle}`, async (tx) => {
    const [s] = await tx
      .select({ preorder: store.preorder, apps: store.apps, moneyFormat: store.moneyFormat })
      .from(store)
      .where(eq(store.id, storeId))
    const product = await getProductByHandle(
      tx,
      handle,
      parsePreorderStoreSettings(s?.preorder).note,
    )
    if (!product) return null
    const extras = await loadProductPageExtras(tx, product.id, product.vendor)
    return {
      product,
      extras,
      installed: parseAppsSettings(s?.apps).installed,
      moneyFormat: s?.moneyFormat ?? null,
    }
  })
  if (!base) return { skip: 'not-found' }
  const { product, extras, installed } = base
  // Only the exact handle: an old link's ASCII slug finds the product on the React page.
  if (product.handle !== handle) return { skip: 'main-product:handle' }
  for (const [app, reason] of APPS_NOT_YET) if (installed.includes(app)) return { skip: reason }
  if (product.preorder) return { skip: 'main-product:preorder' }
  if (product.launchAt && Date.parse(product.launchAt) > Date.now())
    return { skip: 'main-product:launch' }
  if (product.images.some((i) => i.contentType?.startsWith('video/')))
    return { skip: 'main-product:video' }
  const rating = extras.rating
  const settings = plainSettings(props, rating)
  const why = unsupported(settings)
  if (why) return { skip: why }
  const [upiDiscount, legacyEmi, panels, breaks, offers] = await Promise.all([
    storeRead(storeId, 'upi-discount', (tx) => storeUpiDiscount(tx, storeId)),
    storeRead(storeId, 'legacy-emi', (tx) => storeOffersEmi(tx, storeId)),
    storeRead(storeId, 'policy-panels', (tx) => policyPanels(tx)),
    productBreaks(storeId, product),
    productCartOffers(storeId, product.id),
  ])
  if (legacyEmi && settings.showEmiHint) return { skip: 'main-product:emi-hint' }
  if (breaks) return { skip: 'main-product:breaks' }
  if (offers) return { skip: 'main-product:cart-offers' }
  const fields = Object.fromEntries(
    Object.entries(extras.fields).map(([k, f]) => [k, { text: f.text, html: rich(f.html) }]),
  )
  return {
    product,
    rating,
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
        })),
        fields,
      },
      settings,
      upiDiscount: upiDiscount ? { type: upiDiscount.type, value: upiDiscount.value } : null,
      moneyFormat: base.moneyFormat,
      policyPanels: panels,
    },
  }
}
