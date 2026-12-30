import 'server-only'
import { seoProse, seoSnippet } from '@commerce/core/catalog'
import { productOfferPolicies } from '@commerce/core/offer-policies'
import { EMI_EMBED } from '@commerce/core/theme'
import { formatMoney, isCurrency } from '@commerce/money'
import { parseRichText, richTextToPlainText } from '@commerce/richtext'
import { getProductSeo } from '../../catalog'
import {
  jsonLd,
  marketCanonical,
  metaDescription,
  paiseToAmount,
  productDescription,
  productGraph,
} from '../../seo'
import { productTitle } from '../../seo-merchant'
import { shareImageUrl } from '../../share-image'
import { storeRead } from '../../store-cache'
import { BREAKS_CSS } from './breaks'
import { MAIN_PRODUCT_CSS } from './css'
import { DELIVERY_CSS } from './delivery'
import { EMI_CSS } from './emi'
import type { MainProductLoad } from './load'

/**
 * The plain product page around the buy box: its head (title, description, share pictures,
 * Shopify's price tags, the Markdown copy) and structured data as the React route's
 * `generateMetadata` and `productGraph` write them, and the box's own few style rules.
 */

/** App embeds that draw inside the buy box on a product page (it draws them, or hands back). */
export const MAIN_PRODUCT_EMBEDS: ReadonlySet<string> = new Set([
  'quantity-breaks/Offer',
  EMI_EMBED,
])

export const mainProductCss = () => MAIN_PRODUCT_CSS

const esc = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

type Loaded = Extract<MainProductLoad, { input: unknown }>

export async function productSeo(
  storeId: string,
  origin: string,
  storeName: string,
  loaded: Loaded,
) {
  const { product, rating } = loaded
  const [seo, policies, currency] = await Promise.all([
    storeRead(storeId, `plain-product-seo|${product.id}`, (tx) => getProductSeo(tx, product.id)),
    storeRead(storeId, 'offer-policies', (tx) => productOfferPolicies(tx, storeId)),
    Promise.resolve('INR'),
  ])
  const first = product.variants.find((v) => v.purchasable) ?? product.variants[0]
  const text = richTextToPlainText(parseRichText(product.description))
  const pricePaise = first?.pricePaise
  const description = productDescription({
    seoDescription: seo?.seoDescription,
    prose: seoProse(text),
    title: product.title,
    vendor: product.vendor,
    storeName,
    price: pricePaise != null && isCurrency(currency) ? formatMoney(pricePaise, currency) : null,
  })
  const ldDescription = metaDescription(seo?.seoDescription || seoSnippet(text))
  const canonical = await marketCanonical(`/products/${product.handle}`)
  const pictures = product.images.filter((i) => !i.contentType?.startsWith('video/'))
  const images = pictures
    .slice(0, 4)
    .map((i) => ({ url: shareImageUrl(i), alt: i.alt || product.title }))
  const price = first?.pricePaise
  const tag = (name: string, content: string) =>
    `<meta name="${esc(name)}" content="${esc(content)}">`
  const extraHead = [
    // The Quantity breaks cards' and the EMI widget's rules only where the box draws them.
    `<style>${MAIN_PRODUCT_CSS}${loaded.breaks ? BREAKS_CSS : ''}${loaded.emi ? EMI_CSS : ''}${loaded.input.settings.showDeliveryEstimate ? DELIVERY_CSS : ''}</style>`,
    `<link rel="alternate" type="text/markdown" href="${esc(`${origin}${canonical}.md`)}">`,
    ...(price != null
      ? [
          tag('product:price:amount', paiseToAmount(price)),
          tag('product:price:currency', currency),
          tag('og:price:amount', paiseToAmount(price)),
          tag('og:price:currency', currency),
          tag('product:availability', first?.purchasable ? 'in stock' : 'out of stock'),
        ]
      : []),
  ].join('')
  const graph = productGraph(
    {
      ...product,
      description: ldDescription ?? description,
      collection: loaded.input.product.collection,
      images: pictures,
      rating,
      reviews: loaded.reviews,
      policies,
    },
    origin,
    currency,
    storeName,
  )
  return {
    title: `${productTitle({
      seoTitle: seo?.seoTitle,
      title: product.title,
      vendor: product.vendor,
      collection: loaded.input.product.collection?.title,
      storeName,
    })} | ${storeName}`,
    description,
    canonical,
    ogUrl: canonical,
    ogType: 'product',
    jsonLd: graph,
    images,
    extraHead,
  }
}

export { jsonLd }
